import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Patch,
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
  AdminSearchOrdersQueryDto,
  CancelOrderDto,
  CompleteDeliveryDto,
  CreateDeliveryOrderDto,
  CreateRideOrderDto,
  RequestPodPhotoUploadDto,
  UpdateDeliveryStatusDto,
  UpdateRideStatusDto,
} from './dto/orders.dto';
import { OrdersService } from './orders.service';

@ApiTags('Customer Orders')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.CUSTOMER)
@Controller('orders')
export class CustomerOrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Post('rides')
  @ApiOperation({ summary: 'Create a new Ride order with Backend fixed-price snapshot' })
  createRide(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: CreateRideOrderDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.ordersService.createRideOrder(principal.userId, dto, idempotencyKey);
  }

  @Post('deliveries')
  @ApiOperation({ summary: 'Create a new Delivery order with Backend fixed-price snapshot' })
  createDelivery(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: CreateDeliveryOrderDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.ordersService.createDeliveryOrder(principal.userId, dto, idempotencyKey);
  }

  @Get('my')
  @ApiOperation({ summary: 'List authenticated customer Ride and Delivery orders' })
  getMyOrders(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.ordersService.getMyOrders(principal.userId);
  }

  @Get(':type/:id')
  @ApiOperation({ summary: 'Get customer order details (ownership enforced)' })
  getOrderDetails(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('type', new ParseEnumPipe(OrderType)) type: OrderType,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.ordersService.getOrderForCustomer(principal.userId, type, id);
  }

  @Get(':type/:id/cancellation-preview')
  @ApiOperation({ summary: 'Preview cancellation eligibility and fee before confirming' })
  getCancellationPreview(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('type', new ParseEnumPipe(OrderType)) type: OrderType,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.ordersService.getCancellationPreview(principal.userId, type, id);
  }

  @Post(':type/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel order idempotently per approved stage policy' })
  cancelOrder(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('type', new ParseEnumPipe(OrderType)) type: OrderType,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelOrderDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.ordersService.cancelByCustomer(principal.userId, type, id, dto, idempotencyKey);
  }
}

@ApiTags('Captain Orders & Dispatch')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.CAPTAIN)
@Controller('captain/orders')
export class CaptainOrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Get('offers')
  @ApiOperation({ summary: 'List pending non-expired dispatch offers for Captain' })
  listOffers(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.ordersService.listCaptainOffers(principal.userId);
  }

  @Get('active-assignment')
  @ApiOperation({ summary: 'Get Captain current active assignment if any' })
  getActiveAssignment(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.ordersService.getCaptainActiveAssignment(principal.userId);
  }

  @Post('offers/:type/:id/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Atomically and idempotently accept a dispatch offer (90s TTL)' })
  acceptOffer(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('type', new ParseEnumPipe(OrderType)) type: OrderType,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.ordersService.acceptOffer(principal.userId, type, id);
  }

  @Post('offers/:type/:id/decline')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Decline a pending dispatch offer' })
  declineOffer(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('type', new ParseEnumPipe(OrderType)) type: OrderType,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.ordersService.declineOffer(principal.userId, type, id);
  }

  @Patch('rides/:id/status')
  @ApiOperation({ summary: 'Transition assigned Ride order status' })
  updateRideStatus(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRideStatusDto,
  ) {
    return this.ordersService.updateRideStatus(principal.userId, id, dto);
  }

  @Patch('deliveries/:id/status')
  @ApiOperation({ summary: 'Transition assigned Delivery order status' })
  updateDeliveryStatus(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDeliveryStatusDto,
  ) {
    return this.ordersService.updateDeliveryStatus(principal.userId, id, dto);
  }

  @Post('deliveries/:id/pod-otp/resend')
  @HttpCode(HttpStatus.OK)
  @UseGuards(RateLimitGuard)
  @RateLimit({ max: 5, windowMs: 60_000, keyPrefix: 'pod_otp_resend' })
  @ApiOperation({ summary: 'Resend 4-digit Receiver POD OTP with cooldown, cap, and rate limit' })
  resendPodOtp(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.ordersService.resendPodOtp(principal.userId, id);
  }

  @Post('deliveries/:id/pod-photo/upload-url')
  @ApiOperation({ summary: 'Request signed upload URL for optional Delivery proof photo' })
  requestPodPhotoUpload(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RequestPodPhotoUploadDto,
  ) {
    return this.ordersService.requestPodPhotoUploadUrl(principal.userId, id, dto);
  }

  @Post('deliveries/:id/complete')
  @HttpCode(HttpStatus.OK)
  @UseGuards(RateLimitGuard)
  @RateLimit({ max: 10, windowMs: 60_000, keyPrefix: 'pod_otp_complete' })
  @ApiOperation({ summary: 'Complete delivery after Backend verification of 4-digit Receiver OTP' })
  completeDelivery(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CompleteDeliveryDto,
  ) {
    return this.ordersService.completeDeliveryWithProof(principal.userId, id, dto);
  }
}

@ApiTags('Admin Orders')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(UserRole.ADMIN)
@Controller('admin/orders')
export class AdminOrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Get()
  @Permissions('orders:read')
  @ApiOperation({ summary: 'Search Ride and Delivery orders (Admin)' })
  searchOrders(@Query() query: AdminSearchOrdersQueryDto) {
    return this.ordersService.adminSearchOrders(query);
  }

  @Get(':type/:id')
  @Permissions('orders:read')
  @ApiOperation({ summary: 'View full order details, status history, and cancellation record' })
  getOrderDetails(
    @Param('type', new ParseEnumPipe(OrderType)) type: OrderType,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.ordersService.adminGetOrderDetails(type, id);
  }

  @Post(':type/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @Permissions('orders:manage')
  @ApiOperation({ summary: 'Administrative exceptional cancellation with AuditLog' })
  adminCancelOrder(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('type', new ParseEnumPipe(OrderType)) type: OrderType,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelOrderDto,
    @Req() req: RequestWithCorrelation,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.ordersService.adminCancelOrder(
      principal.userId,
      type,
      id,
      dto,
      idempotencyKey,
      req.correlationId,
    );
  }
}
