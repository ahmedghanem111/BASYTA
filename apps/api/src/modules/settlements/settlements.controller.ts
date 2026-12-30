import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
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
import {
  AdminObjectionsFilterDto,
  AdminSettlementsFilterDto,
  ApproveSettlementDto,
  FinancialPaginationDto,
  ResolveObjectionDto,
  SubmitObjectionDto,
} from '../financial/dto/financial.dto';
import { SettlementsService } from './settlements.service';

@ApiTags('Captain Settlements')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.CAPTAIN)
@Controller('captain')
export class CaptainSettlementsController {
  constructor(private readonly settlementsService: SettlementsService) {}

  @Get('settlements')
  @ApiOperation({ summary: 'List weekly settlement statements for the authenticated captain' })
  listSettlements(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query() query: FinancialPaginationDto,
  ) {
    return this.settlementsService.listCaptainSettlements(principal.userId, query.page, query.limit);
  }

  @Get('settlements/:id')
  @ApiOperation({ summary: 'Get detailed weekly settlement statement including items and objections' })
  getSettlementDetail(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.settlementsService.getCaptainSettlementDetail(principal.userId, id);
  }

  @Post('settlements/:id/objections')
  @UseGuards(RateLimitGuard)
  @RateLimit({ max: 10, windowMs: 60_000, keyPrefix: 'cap_obj_submit' })
  @ApiOperation({ summary: 'Submit an objection on a weekly settlement or specific item' })
  submitObjection(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SubmitObjectionDto,
  ) {
    return this.settlementsService.submitObjection(principal.userId, id, dto);
  }

  @Get('settlement-objections')
  @ApiOperation({ summary: 'List objections submitted by the authenticated captain' })
  listMyObjections(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query() query: FinancialPaginationDto,
  ) {
    return this.settlementsService.listCaptainObjections(principal.userId, query.page, query.limit);
  }
}

@ApiTags('Admin Settlements')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(UserRole.ADMIN)
@Controller('admin/settlements')
export class AdminSettlementsController {
  constructor(private readonly settlementsService: SettlementsService) {}

  @Get()
  @Permissions('financial:settlements:read')
  @ApiOperation({ summary: 'List all captain weekly settlement periods' })
  listAll(@Query() query: AdminSettlementsFilterDto) {
    return this.settlementsService.listAllSettlements(query.status, query.page, query.limit);
  }

  @Post('generate')
  @Permissions('financial:settlements:review')
  @UseGuards(RateLimitGuard)
  @RateLimit({ max: 5, windowMs: 60_000, keyPrefix: 'adm_settle_gen' })
  @ApiOperation({ summary: 'Trigger weekly settlement generation for the latest Africa/Cairo Thursday 23:59 period' })
  generate() {
    return this.settlementsService.generateWeeklySettlements();
  }

  @Get('objections')
  @Permissions('financial:objections:read')
  @ApiOperation({ summary: 'List all settlement objections' })
  listObjections(@Query() query: AdminObjectionsFilterDto) {
    return this.settlementsService.listAllObjections(query.status, query.page, query.limit);
  }

  @Post('objections/:id/resolve')
  @Permissions('financial:objections:resolve')
  @UseGuards(RateLimitGuard)
  @RateLimit({ max: 20, windowMs: 60_000, keyPrefix: 'adm_obj_resolve' })
  @ApiOperation({ summary: 'Accept or reject a settlement objection with optional adjustment entry' })
  resolveObjection(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResolveObjectionDto,
    @Req() req: RequestWithCorrelation,
  ) {
    return this.settlementsService.resolveObjection(principal.userId, id, dto, req.correlationId);
  }

  @Post(':id/approve')
  @Permissions('financial:settlements:approve')
  @UseGuards(RateLimitGuard)
  @RateLimit({ max: 20, windowMs: 60_000, keyPrefix: 'adm_settle_approve' })
  @ApiOperation({ summary: 'Explicitly approve a settlement period (blocked if open objections exist)' })
  approve(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApproveSettlementDto,
    @Req() req: RequestWithCorrelation,
  ) {
    return this.settlementsService.approveSettlement(principal.userId, id, dto.approvalNotes, req.correlationId);
  }

  @Post(':id/close')
  @Permissions('financial:settlements:approve')
  @UseGuards(RateLimitGuard)
  @RateLimit({ max: 20, windowMs: 60_000, keyPrefix: 'adm_settle_close' })
  @ApiOperation({ summary: 'Close an approved settlement period' })
  close(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithCorrelation,
  ) {
    return this.settlementsService.closeSettlement(principal.userId, id, req.correlationId);
  }
}
