import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import {
  AuthenticatedPrincipal,
  CurrentUser,
  Permissions,
  RateLimit,
  Roles,
} from '../../common/decorators/auth.decorators';
import { JwtAuthGuard, PermissionsGuard, RolesGuard } from '../../common/guards/auth.guards';
import { RateLimitGuard } from '../../common/guards/rate-limit.guard';
import { RequestWithCorrelation } from '../../common/middleware/correlation-id.middleware';
import { AdminFinancialService } from './admin-financial.service';
import {
  AdminPaymentsFilterDto,
  CollectCancellationFeeDto,
  ConfirmPaymentDto,
  FinancialPaginationDto,
  RecordCashHandoverDto,
  RejectPaymentDto,
  ReverseTransactionDto,
  UpdateFinancialSettingDto,
} from './dto/financial.dto';
import { CaptainPaymentsService } from './payments/captain-payments.service';
import { FinancialPostingService } from './posting/financial-posting.service';

@ApiTags('Admin Financial')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(UserRole.ADMIN)
@Controller('admin')
export class AdminFinancialController {
  constructor(
    private readonly adminFinancial: AdminFinancialService,
    private readonly paymentsService: CaptainPaymentsService,
    private readonly postingService: FinancialPostingService,
  ) {}

  @Get('financial/overview')
  @Permissions('financial:overview:read')
  @ApiOperation({ summary: 'Get platform financial overview metrics' })
  getOverview() {
    return this.adminFinancial.getOverview();
  }

  @Get('financial/accounts')
  @Permissions('financial:accounts:read')
  @ApiOperation({ summary: 'List chart of accounts' })
  listAccounts() {
    return this.adminFinancial.listChartOfAccounts();
  }

  @Get('financial/ledger')
  @Permissions('financial:ledger:read')
  @ApiOperation({ summary: 'List double-entry financial transactions and journal lines' })
  listLedger(@Query() query: FinancialPaginationDto) {
    return this.adminFinancial.listLedger(query.page, query.limit);
  }

  @Get('financial/captain-accounts')
  @Permissions('financial:captain_accounts:read')
  @ApiOperation({ summary: 'List captain financial accounts and wallet projections' })
  listCaptainAccounts(@Query() query: FinancialPaginationDto) {
    return this.adminFinancial.listCaptainAccounts(query.page, query.limit);
  }

  @Get('financial/customer-debts')
  @Permissions('financial:customer_debts:read')
  @ApiOperation({ summary: 'List customers with outstanding due balances' })
  listCustomerDebts(@Query() query: FinancialPaginationDto) {
    return this.adminFinancial.listCustomerDebts(query.page, query.limit);
  }

  @Get('financial/cancellation-fees')
  @Permissions('financial:overview:read')
  @ApiOperation({ summary: 'List assessed and collected cancellation fee records' })
  listCancellationFees(@Query() query: FinancialPaginationDto) {
    return this.adminFinancial.listCancellationFees(query.page, query.limit);
  }

  @Post('financial/cancellation-fees/:id/collect')
  @Permissions('financial:payments:confirm')
  @UseGuards(RateLimitGuard)
  @RateLimit({ max: 20, windowMs: 60_000, keyPrefix: 'adm_fee_collect' })
  @ApiOperation({ summary: 'Record collection of an assessed customer cancellation fee' })
  collectCancellationFee(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CollectCancellationFeeDto,
    @Req() req: RequestWithCorrelation,
  ) {
    return this.postingService.collectCancellationFee({
      recordId: id,
      actorUserId: principal.userId,
      method: dto.method,
      idempotencyKey: dto.idempotencyKey,
      requestId: req.correlationId,
    });
  }

  @Get('financial/reports')
  @Permissions('financial:reports:read')
  @ApiOperation({ summary: 'Get ride vs delivery financial summary reports' })
  getReports() {
    return this.adminFinancial.getReports();
  }

  @Get('financial/settings')
  @Permissions('financial:settings:read')
  @ApiOperation({ summary: 'List financial configuration settings' })
  listSettings() {
    return this.adminFinancial.listFinancialSettings();
  }

  @Patch('financial/settings/:key')
  @Permissions('financial:settings:update')
  @UseGuards(RateLimitGuard)
  @RateLimit({ max: 15, windowMs: 60_000, keyPrefix: 'adm_fin_setting' })
  @ApiOperation({ summary: 'Update a financial setting with audit log' })
  updateSetting(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('key') key: string,
    @Body() dto: UpdateFinancialSettingDto,
    @Req() req: RequestWithCorrelation,
  ) {
    return this.adminFinancial.updateFinancialSetting(principal.userId, key, dto, req.correlationId);
  }

  @Get('financial/audit-logs')
  @Permissions('financial:ledger:read')
  @ApiOperation({ summary: 'List financial audit history' })
  listAuditLogs(@Query() query: FinancialPaginationDto) {
    return this.adminFinancial.listFinancialAuditLogs(query.page, query.limit);
  }

  @Post('financial/reversals')
  @Permissions('financial:reversals:create')
  @UseGuards(RateLimitGuard)
  @RateLimit({ max: 10, windowMs: 60_000, keyPrefix: 'adm_fin_reversal' })
  @ApiOperation({ summary: 'Reverse a posted financial transaction atomically with mandatory reason' })
  reverseTransaction(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: ReverseTransactionDto,
    @Req() req: RequestWithCorrelation,
  ) {
    return this.postingService.reverseTransactionWithProjections({
      transactionId: dto.transactionId,
      actorUserId: principal.userId,
      reason: dto.reason,
      idempotencyKey: dto.idempotencyKey,
      requestId: req.correlationId,
    });
  }

  @Get('payments')
  @Permissions('financial:payments:read')
  @ApiOperation({ summary: 'List all captain payments' })
  listAllPayments(@Query() query: AdminPaymentsFilterDto) {
    return this.paymentsService.listAllPayments(query.status, query.page, query.limit);
  }

  @Post('payments/cash-handover')
  @Permissions('financial:payments:confirm')
  @UseGuards(RateLimitGuard)
  @RateLimit({ max: 20, windowMs: 60_000, keyPrefix: 'adm_cash_handover' })
  @ApiOperation({ summary: 'Record and confirm an administrative cash handover from a captain' })
  recordCashHandover(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: RecordCashHandoverDto,
    @Req() req: RequestWithCorrelation,
  ) {
    return this.paymentsService.recordAndConfirmCashHandover(principal.userId, dto, req.correlationId);
  }

  @Post('payments/:id/confirm')
  @Permissions('financial:payments:confirm')
  @UseGuards(RateLimitGuard)
  @RateLimit({ max: 20, windowMs: 60_000, keyPrefix: 'adm_pay_confirm' })
  @ApiOperation({ summary: 'Confirm a pending captain bank/e-wallet payment and allocate FIFO' })
  confirmPayment(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConfirmPaymentDto,
    @Req() req: RequestWithCorrelation,
  ) {
    return this.paymentsService.confirmPayment(principal.userId, id, dto.idempotencyKey, req.correlationId);
  }

  @Post('payments/:id/reject')
  @Permissions('financial:payments:confirm')
  @UseGuards(RateLimitGuard)
  @RateLimit({ max: 20, windowMs: 60_000, keyPrefix: 'adm_pay_reject' })
  @ApiOperation({ summary: 'Reject a pending captain payment with mandatory reason' })
  rejectPayment(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectPaymentDto,
    @Req() req: RequestWithCorrelation,
  ) {
    return this.paymentsService.rejectPayment(principal.userId, id, dto.reason, req.correlationId);
  }
}
