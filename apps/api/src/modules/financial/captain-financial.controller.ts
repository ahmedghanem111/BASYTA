import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import {
  AuthenticatedPrincipal,
  CurrentUser,
  RateLimit,
  Roles,
} from '../../common/decorators/auth.decorators';
import { JwtAuthGuard, RolesGuard } from '../../common/guards/auth.guards';
import { RateLimitGuard } from '../../common/guards/rate-limit.guard';
import { FinancialPaginationDto, SubmitCaptainPaymentDto } from './dto/financial.dto';
import { CaptainPaymentsService } from './payments/captain-payments.service';
import { CaptainWalletService } from './wallet/captain-wallet.service';

@ApiTags('Captain Financial')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.CAPTAIN)
@Controller('captain')
export class CaptainFinancialController {
  constructor(
    private readonly walletService: CaptainWalletService,
    private readonly paymentsService: CaptainPaymentsService,
  ) {}

  @Get('wallet')
  @ApiOperation({ summary: 'Get Captain wallet breakdown (earnings, direct cash, held by platform, debt, net)' })
  getWallet(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.walletService.getCaptainWallet(principal.userId);
  }

  @Get('wallet/transactions')
  @ApiOperation({ summary: 'Get Captain financial journal history' })
  getTransactions(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query() query: FinancialPaginationDto,
  ) {
    return this.walletService.getCaptainTransactions(principal.userId, query.page, query.limit);
  }

  @Get('payments')
  @ApiOperation({ summary: 'List Captain payment submissions and confirmations' })
  listPayments(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query() query: FinancialPaginationDto,
  ) {
    return this.paymentsService.listCaptainPayments(principal.userId, query.page, query.limit);
  }

  @Post('payments')
  @UseGuards(RateLimitGuard)
  @RateLimit({ max: 10, windowMs: 60_000, keyPrefix: 'cap_pay_submit' })
  @ApiOperation({ summary: 'Submit a bank transfer, e-wallet transfer, or cash handover payment record' })
  submitPayment(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: SubmitCaptainPaymentDto,
  ) {
    return this.paymentsService.submitPayment(principal.userId, dto);
  }
}
