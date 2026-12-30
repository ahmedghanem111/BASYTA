import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DeliveryStatus, OrderType, RideStatus } from '@prisma/client';
import { randomUUID } from 'crypto';
import { AuditService } from '../audit/audit.service';
import { STORAGE_PROVIDER, StorageProvider } from '../captains/providers/storage.provider';
import { PricingService } from '../pricing/pricing.service';
import { DISPATCH_STRATEGY, DispatchStrategyInterface } from './dispatch/dispatch-strategy';
import { canCustomerCancel, doesCancelIncurFee } from './domain/order-state-machine';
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
import { OrdersRepository } from './orders.repository';
import { DeliveryProofOtpService } from './services/delivery-proof-otp.service';

@Injectable()
export class OrdersService {
  constructor(
    private readonly ordersRepo: OrdersRepository,
    private readonly pricingService: PricingService,
    private readonly podOtpService: DeliveryProofOtpService,
    private readonly auditService: AuditService,
    @Inject(DISPATCH_STRATEGY) private readonly dispatchStrategy: DispatchStrategyInterface,
    @Inject(STORAGE_PROVIDER) private readonly storageProvider: StorageProvider,
  ) {}

  async createRideOrder(customerId: string, dto: CreateRideOrderDto, idempotencyKey?: string) {
    if (idempotencyKey) {
      const existing = await this.ordersRepo.findIdempotencyRecord('CREATE_RIDE', customerId, idempotencyKey);
      if (existing) {
        return existing.responseBody;
      }
    }

    const pricing = await this.pricingService.validateRoutePricing({
      pickupLat: dto.pickupLat,
      pickupLng: dto.pickupLng,
      destinationPointId: dto.destinationPointId,
      serviceType: OrderType.RIDE,
    });

    const eligible = await this.dispatchStrategy.selectEligibleCaptains({
      vehicleType: dto.vehicleType,
    });

    const result = await this.ordersRepo.createRideOrderWithOffers({
      customerId,
      routeId: pricing.routeId,
      originZoneId: pricing.originZone.id,
      destinationPointId: dto.destinationPointId,
      pickupLat: dto.pickupLat,
      pickupLng: dto.pickupLng,
      vehicleType: dto.vehicleType,
      notes: dto.notes,
      fareAmount: pricing.fareAmount,
      currency: pricing.currency,
      eligibleCaptainIds: eligible.map((e) => e.captainId),
      idempotencyKey,
    });

    if (result.idempotent) {
      return result.responseBody;
    }

    return { ...result.order, fareAmount: result.order.fareAmount.toString() };
  }

  async createDeliveryOrder(
    customerId: string,
    dto: CreateDeliveryOrderDto,
    idempotencyKey?: string,
  ) {
    if (idempotencyKey) {
      const existing = await this.ordersRepo.findIdempotencyRecord(
        'CREATE_DELIVERY',
        customerId,
        idempotencyKey,
      );
      if (existing) {
        return existing.responseBody;
      }
    }

    const pricing = await this.pricingService.validateRoutePricing({
      pickupLat: dto.pickupLat,
      pickupLng: dto.pickupLng,
      destinationPointId: dto.destinationPointId,
      serviceType: OrderType.DELIVERY,
    });

    const eligible = await this.dispatchStrategy.selectEligibleCaptains({
      vehicleType: dto.vehicleType,
    });

    const result = await this.ordersRepo.createDeliveryOrderWithOffers({
      customerId,
      routeId: pricing.routeId,
      originZoneId: pricing.originZone.id,
      destinationPointId: dto.destinationPointId,
      pickupLat: dto.pickupLat,
      pickupLng: dto.pickupLng,
      vehicleType: dto.vehicleType,
      deliveryDescription: dto.deliveryDescription,
      senderName: dto.senderName,
      senderPhone: dto.senderPhone,
      receiverName: dto.receiverName,
      receiverPhone: dto.receiverPhone,
      payer: dto.payer,
      instructions: dto.instructions,
      fareAmount: pricing.fareAmount,
      currency: pricing.currency,
      eligibleCaptainIds: eligible.map((e) => e.captainId),
      idempotencyKey,
    });

    if (result.idempotent) {
      return result.responseBody;
    }

    return { ...result.order, fareAmount: result.order.fareAmount.toString() };
  }

  async getMyOrders(customerId: string) {
    return this.ordersRepo.listCustomerOrders(customerId);
  }

  async getOrderForCustomer(customerId: string, orderType: OrderType, orderId: string) {
    const order =
      orderType === OrderType.RIDE
        ? await this.ordersRepo.findRideById(orderId)
        : await this.ordersRepo.findDeliveryById(orderId);
    if (!order) {
      throw new NotFoundException({ code: 'ORDER_NOT_FOUND', messageKey: 'common.errorGeneric' });
    }
    if (order.customerId !== customerId) {
      throw new ForbiddenException({ code: 'NOT_ORDER_OWNER', messageKey: 'common.errorGeneric' });
    }
    const abandoned = await this.ordersRepo.findAbandonedOutboxEvents(orderType, orderId);
    return {
      ...order,
      fareAmount: order.fareAmount.toString(),
      reconciliation: {
        required: abandoned.length > 0,
        abandonedCount: abandoned.length,
        abandonedEvents: abandoned.map((a) => ({
          eventId: a.id,
          sequence: a.sequence,
          reason: (a.lastError ?? '').replace(/^ABANDONED:\s*/, ''),
        })),
      },
    };
  }

  async getCancellationPreview(customerId: string, orderType: OrderType, orderId: string) {
    const order = await this.getOrderForCustomer(customerId, orderType, orderId);
    const allowed = canCustomerCancel(orderType, order.status);
    const incursFee = allowed && doesCancelIncurFee(orderType, order.status);
    const feeAmount = incursFee ? await this.ordersRepo.getConfigurableCancellationFee() : '0.00';

    return {
      orderId,
      orderType,
      currentStatus: order.status,
      canCancel: allowed,
      isFree: !incursFee,
      feeAmount,
      currency: order.currency,
    };
  }

  async cancelByCustomer(
    customerId: string,
    orderType: OrderType,
    orderId: string,
    dto: CancelOrderDto,
    idempotencyKey?: string,
  ) {
    const key = idempotencyKey ?? `cancel_${orderType}_${orderId}_${customerId}_${randomUUID()}`;
    const result = await this.ordersRepo.cancelOrderAtomically({
      orderType,
      orderId,
      actorUserId: customerId,
      actorRole: 'CUSTOMER',
      reason: dto.reason,
      idempotencyKey: key,
    });

    return result.cancellation;
  }

  // --- Captain Operations ---

  listCaptainOffers(captainId: string) {
    return this.ordersRepo.listCaptainPendingOffers(captainId);
  }

  getCaptainActiveAssignment(captainId: string) {
    return this.ordersRepo.getCaptainActiveAssignment(captainId);
  }

  async acceptOffer(captainId: string, orderType: OrderType, orderId: string) {
    return this.ordersRepo.acceptOfferAtomically(captainId, orderType, orderId);
  }

  async declineOffer(captainId: string, orderType: OrderType, orderId: string) {
    return this.ordersRepo.declineOffer(captainId, orderType, orderId);
  }

  async updateRideStatus(captainId: string, orderId: string, dto: UpdateRideStatusDto) {
    const target = dto.status as unknown as RideStatus;
    const { order } = await this.ordersRepo.transitionRideStatusAtomically(
      captainId,
      orderId,
      target,
    );
    return { ...order, fareAmount: order.fareAmount.toString() };
  }

  async updateDeliveryStatus(captainId: string, orderId: string, dto: UpdateDeliveryStatusDto) {
    const target = dto.status as unknown as DeliveryStatus;
    const { order } = await this.ordersRepo.transitionDeliveryStatusAtomically(
      captainId,
      orderId,
      target,
    );

    if (target === DeliveryStatus.PACKAGE_PICKED_UP) {
      await this.podOtpService.issuePodOtp(orderId, order.receiverPhone, false);
    }

    return { ...order, fareAmount: order.fareAmount.toString() };
  }

  async resendPodOtp(captainId: string, orderId: string) {
    const order = await this.ordersRepo.findDeliveryById(orderId);
    if (!order) {
      throw new NotFoundException({ code: 'ORDER_NOT_FOUND', messageKey: 'common.errorGeneric' });
    }
    if (order.captainId !== captainId) {
      throw new ForbiddenException({ code: 'NOT_ASSIGNED_CAPTAIN', messageKey: 'common.errorGeneric' });
    }
    if (
      order.status !== DeliveryStatus.PACKAGE_PICKED_UP &&
      order.status !== DeliveryStatus.IN_DELIVERY
    ) {
      throw new BadRequestException({ code: 'POD_OTP_NOT_READY', messageKey: 'common.errorGeneric' });
    }
    await this.podOtpService.issuePodOtp(orderId, order.receiverPhone, true);
    return { sent: true };
  }

  async requestPodPhotoUploadUrl(captainId: string, orderId: string, dto: RequestPodPhotoUploadDto) {
    const order = await this.ordersRepo.findDeliveryById(orderId);
    if (!order || order.captainId !== captainId) {
      throw new ForbiddenException({ code: 'NOT_ASSIGNED_CAPTAIN', messageKey: 'common.errorGeneric' });
    }
    return this.storageProvider.createSignedUploadUrl({
      ownerId: captainId,
      folder: `delivery-proofs/${orderId}`,
      filename: dto.filename,
      contentType: dto.contentType,
    });
  }

  async completeDeliveryWithProof(captainId: string, orderId: string, dto: CompleteDeliveryDto) {
    const order = await this.ordersRepo.findDeliveryById(orderId);
    if (!order) {
      throw new NotFoundException({ code: 'ORDER_NOT_FOUND', messageKey: 'common.errorGeneric' });
    }
    if (order.captainId !== captainId) {
      throw new ForbiddenException({ code: 'NOT_ASSIGNED_CAPTAIN', messageKey: 'common.errorGeneric' });
    }
    if (order.status !== DeliveryStatus.IN_DELIVERY) {
      throw new BadRequestException({ code: 'INVALID_STATE_TRANSITION', messageKey: 'common.errorGeneric' });
    }

    if (
      dto.podPhotoStorageKey &&
      !dto.podPhotoStorageKey.startsWith(`private/delivery-proofs/${orderId}/${captainId}/`)
    ) {
      throw new ForbiddenException({
        code: 'INVALID_DOCUMENT_OWNERSHIP',
        messageKey: 'common.errorGeneric',
      });
    }

    // Strict backend OTP verification before transitioning to DELIVERED
    await this.podOtpService.verifyAndConsumePodOtp(orderId, dto.podOtp);

    const { order: completed } = await this.ordersRepo.transitionDeliveryStatusAtomically(
      captainId,
      orderId,
      DeliveryStatus.DELIVERED,
      dto.podPhotoStorageKey,
    );

    return { ...completed, fareAmount: completed.fareAmount.toString() };
  }

  // --- Admin Operations ---

  adminSearchOrders(query: AdminSearchOrdersQueryDto) {
    return this.ordersRepo.adminSearchOrders(query);
  }

  async adminGetOrderDetails(orderType: OrderType, orderId: string) {
    const order =
      orderType === OrderType.RIDE
        ? await this.ordersRepo.findRideById(orderId)
        : await this.ordersRepo.findDeliveryById(orderId);
    if (!order) {
      throw new NotFoundException({ code: 'ORDER_NOT_FOUND', messageKey: 'common.errorGeneric' });
    }
    return { ...order, fareAmount: order.fareAmount.toString() };
  }

  async adminCancelOrder(
    adminUserId: string,
    orderType: OrderType,
    orderId: string,
    dto: CancelOrderDto,
    idempotencyKey?: string,
    requestId?: string,
  ) {
    const key = idempotencyKey ?? `admin_cancel_${orderType}_${orderId}_${randomUUID()}`;
    const result = await this.ordersRepo.cancelOrderAtomically({
      orderType,
      orderId,
      actorUserId: adminUserId,
      actorRole: 'ADMIN',
      reason: dto.reason,
      idempotencyKey: key,
    });

    if (!result.idempotent) {
      await this.auditService.log({
        actorUserId: adminUserId,
        actorRole: 'ADMIN',
        action: 'ADMIN_ORDER_CANCELLED',
        targetType: orderType === OrderType.RIDE ? 'RideOrder' : 'DeliveryOrder',
        targetId: orderId,
        beforeJson: { status: result.fromStatus },
        afterJson: { status: 'CANCELLED', reason: dto.reason },
        requestId,
      });
    }

    return result.cancellation;
  }
}
