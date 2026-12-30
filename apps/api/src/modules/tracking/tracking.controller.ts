import {
  Body,
  CanActivate,
  Controller,
  ExecutionContext,
  Get,
  HttpCode,
  HttpStatus,
  Injectable,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  PayloadTooLargeException,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrderType, UserRole } from '@prisma/client';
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
  BatchLocationUploadDto,
  MAX_LOCATION_BATCH_BYTES,
  TrackingPaginationQueryDto,
} from './dto/tracking.dto';
import { TrackingIngestionService } from './tracking.service';

@Injectable()
export class LocationPayloadLimitGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<{ headers?: Record<string, string | undefined>; body?: unknown }>();
    const contentLength = Number(req.headers?.['content-length'] ?? '0');
    if (Number.isFinite(contentLength) && contentLength > MAX_LOCATION_BATCH_BYTES) {
      throw new PayloadTooLargeException({
        code: 'PAYLOAD_TOO_LARGE',
        message: `Payload exceeds maximum ${MAX_LOCATION_BATCH_BYTES} bytes`,
      });
    }
    if (req.body !== undefined) {
      const byteSize = Buffer.byteLength(JSON.stringify(req.body), 'utf8');
      if (byteSize > MAX_LOCATION_BATCH_BYTES) {
        throw new PayloadTooLargeException({
          code: 'PAYLOAD_TOO_LARGE',
          message: `Payload exceeds maximum ${MAX_LOCATION_BATCH_BYTES} bytes`,
        });
      }
    }
    return true;
  }
}

@ApiTags('Tracking')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard, RateLimitGuard)
@Controller('tracking')
export class TrackingController {
  constructor(private readonly trackingService: TrackingIngestionService) {}

  @Post('locations/batch')
  @Roles(UserRole.CAPTAIN)
  @UseGuards(LocationPayloadLimitGuard)
  @RateLimit({ max: 30, windowMs: 60_000, keyPrefix: 'trk_batch' })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Ingest captain GPS location batch (max 50 points, 64 KB)' })
  ingestBatch(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: BatchLocationUploadDto,
  ) {
    return this.trackingService.ingestBatch(principal.userId, dto);
  }

  @Get('orders/:orderType/:orderId/location')
  @Roles(UserRole.CUSTOMER, UserRole.ADMIN)
  @RateLimit({ max: 60, windowMs: 60_000, keyPrefix: 'trk_snap' })
  @ApiOperation({ summary: 'Get active order captain location snapshot' })
  getOrderLocation(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('orderType', new ParseEnumPipe(OrderType)) orderType: OrderType,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Req() req: RequestWithCorrelation,
  ) {
    return this.trackingService.getOrderLocationSnapshot(
      principal.userId,
      principal.role,
      principal.permissions ?? [],
      orderType,
      orderId,
      req.correlationId,
    );
  }
}

@ApiTags('Admin Tracking')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard, RateLimitGuard)
@Roles(UserRole.ADMIN)
@Controller('admin/tracking')
export class AdminTrackingController {
  constructor(private readonly trackingService: TrackingIngestionService) {}

  @Get('active-locations')
  @Permissions('monitoring:locations:read')
  @RateLimit({ max: 60, windowMs: 60_000, keyPrefix: 'adm_trk_active' })
  @ApiOperation({ summary: 'List active order captain locations (requires monitoring:locations:read)' })
  listActiveLocations(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query() query: TrackingPaginationQueryDto,
    @Req() req: RequestWithCorrelation,
  ) {
    return this.trackingService.adminListActiveLocations(principal.userId, query, req.correlationId);
  }

  @Get('orders/:orderType/:orderId/history')
  @Permissions('monitoring:locations:read')
  @RateLimit({ max: 30, windowMs: 60_000, keyPrefix: 'adm_trk_hist' })
  @ApiOperation({ summary: 'Single-order audited GPS history (requires monitoring:locations:read)' })
  getOrderHistory(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('orderType', new ParseEnumPipe(OrderType)) orderType: OrderType,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Query() query: TrackingPaginationQueryDto,
    @Req() req: RequestWithCorrelation,
  ) {
    return this.trackingService.adminGetOrderLocationHistory(
      principal.userId,
      orderType,
      orderId,
      query,
      req.correlationId,
    );
  }
}
