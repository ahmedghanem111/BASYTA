import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { IsString, MinLength } from 'class-validator';
import {
  AuthenticatedPrincipal,
  CurrentUser,
  Permissions,
  RateLimit,
  Roles,
} from '../../../common/decorators/auth.decorators';
import { JwtAuthGuard, PermissionsGuard, RolesGuard } from '../../../common/guards/auth.guards';
import { RateLimitGuard } from '../../../common/guards/rate-limit.guard';
import { RequestWithCorrelation } from '../../../common/middleware/correlation-id.middleware';
import { OutboxRecoveryService } from './outbox-recovery.service';

export class AbandonOutboxEventDto {
  @ApiProperty({ minLength: 5 })
  @IsString()
  @MinLength(5)
  reason!: string;
}

@ApiTags('Admin Outbox Recovery')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard, RateLimitGuard)
@Roles(UserRole.ADMIN)
@Controller('admin/outbox')
export class OutboxRecoveryController {
  constructor(private readonly recoveryService: OutboxRecoveryService) {}

  @Get('diagnostics/mixed-aggregates')
  @Permissions('orders:manage')
  @RateLimit({ max: 30, windowMs: 60_000, keyPrefix: 'adm_outbox_diag' })
  @ApiOperation({ summary: 'List aggregates blocked due to MIXED_SEQUENCE_STATE (no sensitive payload exposed)' })
  getMixedAggregateDiagnostics() {
    return this.recoveryService.getMixedAggregateDiagnostics();
  }

  @Post(':id/replay')
  @Permissions('orders:manage')
  @RateLimit({ max: 20, windowMs: 60_000, keyPrefix: 'adm_outbox_replay' })
  @ApiOperation({ summary: 'Authorized replay of a FAILED outbox event (preserves eventId & sequence)' })
  replay(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithCorrelation,
  ) {
    return this.recoveryService.replayFailedEvent(principal.userId, id, req.correlationId);
  }

  @Post(':id/abandon')
  @Permissions('orders:manage')
  @RateLimit({ max: 10, windowMs: 60_000, keyPrefix: 'adm_outbox_abandon' })
  @ApiOperation({ summary: 'Audited abandonment of a FAILED outbox event with mandatory reason' })
  abandon(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AbandonOutboxEventDto,
    @Req() req: RequestWithCorrelation,
  ) {
    return this.recoveryService.abandonFailedEvent(principal.userId, id, dto.reason, req.correlationId);
  }
}
