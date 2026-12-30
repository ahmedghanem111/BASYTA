import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  CancellationFeeIntentStatus,
  CaptainOfferStatus,
  DeliveryPayer,
  DeliveryStatus,
  OrderType,
  OutboxStatus,
  Prisma,
  RideStatus,
  VehicleType,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import { assertOutboxSequenceCompatible } from './events/outbox-sequence-guard.util';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CUSTOMER_DUE_LIMIT_CHECKER,
  CustomerDueLimitChecker,
} from '../financial/financial-due-limit.contract';
import {
  assertDeliveryTransition,
  assertRideTransition,
  canCustomerCancel,
  doesCancelIncurFee,
  isDeliveryTerminal,
  isRideTerminal,
} from './domain/order-state-machine';
import { OrderDomainEvent } from './events/order-events.publisher';

const OFFER_TIMEOUT_SECONDS = 90;

interface LockedOrderRow {
  id: string;
  customer_id: string;
  captain_id: string | null;
  status: string;
}

interface LockedCaptainRow {
  user_id: string;
  approval_status: string;
  availability: string;
  user_status: string;
}

@Injectable()
export class OrdersRepository {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(CUSTOMER_DUE_LIMIT_CHECKER)
    private readonly dueLimitChecker: CustomerDueLimitChecker,
  ) {}

  private async enqueueOutboxEvent(
    tx: Prisma.TransactionClient,
    aggregateType: OrderType,
    aggregateId: string,
    event: OrderDomainEvent,
  ): Promise<void> {
    // Acquire per-aggregate advisory lock and validate sequence-state compatibility
    // BEFORE incrementing event_seq or inserting into outbox_events.
    await assertOutboxSequenceCompatible(tx, aggregateType, aggregateId, true);

    const seqTable = aggregateType === OrderType.RIDE ? 'ride_orders' : 'delivery_orders';
    const seqRows = await tx.$queryRawUnsafe<Array<{ event_seq: number }>>(
      `UPDATE "${seqTable}" SET "event_seq" = "event_seq" + 1 WHERE "id" = $1::uuid RETURNING "event_seq"`,
      aggregateId,
    );
    const sequence = seqRows[0]?.event_seq ?? null;

    await tx.outboxEvent.create({
      data: {
        eventType: event.type,
        aggregateType,
        aggregateId,
        sequence,
        payload: event as unknown as Prisma.InputJsonValue,
        status: OutboxStatus.PENDING,
      },
    });
  }

  async findIdempotencyRecord(scope: string, actorUserId: string, idempotencyKey: string) {
    return this.prisma.idempotencyRecord.findUnique({
      where: {
        scope_actorUserId_idempotencyKey: { scope, actorUserId, idempotencyKey },
      },
    });
  }

  async createRideOrderWithOffers(params: {
    customerId: string;
    routeId: string;
    originZoneId: string;
    originPointId?: string;
    destinationPointId: string;
    pickupLat: number;
    pickupLng: number;
    vehicleType?: VehicleType;
    notes?: string;
    fareAmount: string;
    currency: string;
    eligibleCaptainIds: string[];
    idempotencyKey?: string;
  }) {
    const orderNumber = `RD-${Date.now()}-${randomUUID().slice(0, 6).toUpperCase()}`;
    const offerExpiresAt = new Date(Date.now() + OFFER_TIMEOUT_SECONDS * 1000);

    return this.prisma.$transaction(async (tx) => {
      await this.dueLimitChecker.assertCustomerWithinDueLimit(params.customerId, tx);

      if (params.idempotencyKey) {
        const existingIdem = await tx.idempotencyRecord.findUnique({
          where: {
            scope_actorUserId_idempotencyKey: {
              scope: 'CREATE_RIDE',
              actorUserId: params.customerId,
              idempotencyKey: params.idempotencyKey,
            },
          },
        });
        if (existingIdem) {
          return { idempotent: true as const, responseBody: existingIdem.responseBody };
        }
      }

      const inserted = await tx.$queryRaw<Array<{ id: string }>>`
        INSERT INTO "ride_orders" (
          "order_number", "customer_id", "route_id", "origin_zone_id", "origin_point_id",
          "destination_point_id", "pickup_lat", "pickup_lng", "pickup_location",
          "vehicle_type", "notes", "status", "fare_amount", "currency", "pricing_snapshot_at", "updated_at"
        )
        VALUES (
          ${orderNumber},
          ${params.customerId}::uuid,
          ${params.routeId}::uuid,
          ${params.originZoneId}::uuid,
          ${params.originPointId ?? null}::uuid,
          ${params.destinationPointId}::uuid,
          ${params.pickupLat},
          ${params.pickupLng},
          ST_SetSRID(ST_MakePoint(${params.pickupLng}, ${params.pickupLat}), 4326),
          ${params.vehicleType ?? null}::"VehicleType",
          ${params.notes ?? null},
          'SEARCHING_FOR_CAPTAIN'::"RideStatus",
          ${params.fareAmount}::decimal(12,2),
          ${params.currency},
          NOW(),
          NOW()
        )
        RETURNING "id"::text
      `;
      const orderId = inserted[0]!.id;

      await tx.orderStatusHistory.createMany({
        data: [
          {
            orderType: OrderType.RIDE,
            rideOrderId: orderId,
            fromStatus: null,
            toStatus: RideStatus.REQUESTED,
            actorUserId: params.customerId,
            actorRole: 'CUSTOMER',
          },
          {
            orderType: OrderType.RIDE,
            rideOrderId: orderId,
            fromStatus: RideStatus.REQUESTED,
            toStatus: RideStatus.SEARCHING_FOR_CAPTAIN,
            actorRole: 'SYSTEM',
          },
        ],
      });

      const createdOffers: Array<{ id: string; captainId: string }> = [];
      for (const captainId of params.eligibleCaptainIds) {
        const offer = await tx.captainOffer.create({
          data: {
            captainId,
            orderType: OrderType.RIDE,
            rideOrderId: orderId,
            status: CaptainOfferStatus.PENDING,
            expiresAt: offerExpiresAt,
          },
          select: { id: true, captainId: true },
        });
        createdOffers.push(offer);
      }

      const order = await tx.rideOrder.findUniqueOrThrow({
        where: { id: orderId },
        include: { destinationPoint: { select: { id: true, nameAr: true, nameEn: true } } },
      });

      if (params.idempotencyKey) {
        await tx.idempotencyRecord.create({
          data: {
            scope: 'CREATE_RIDE',
            actorUserId: params.customerId,
            idempotencyKey: params.idempotencyKey,
            responseStatus: 201,
            responseBody: {
              ...order,
              fareAmount: order.fareAmount.toString(),
            } as unknown as Prisma.InputJsonValue,
          },
        });
      }

      await this.enqueueOutboxEvent(tx, OrderType.RIDE, orderId, {
        type: 'OrderCreated',
        orderType: OrderType.RIDE,
        orderId,
        customerId: params.customerId,
      });
      for (const offer of createdOffers) {
        await this.enqueueOutboxEvent(tx, OrderType.RIDE, orderId, {
          type: 'OrderOfferedToCaptain',
          orderType: OrderType.RIDE,
          orderId,
          captainId: offer.captainId,
          offerId: offer.id,
        });
      }

      return { idempotent: false as const, order, createdOffers };
    });
  }

  async createDeliveryOrderWithOffers(params: {
    customerId: string;
    routeId: string;
    originZoneId: string;
    originPointId?: string;
    destinationPointId: string;
    pickupLat: number;
    pickupLng: number;
    vehicleType: VehicleType;
    deliveryDescription: string;
    senderName: string;
    senderPhone: string;
    receiverName: string;
    receiverPhone: string;
    payer: DeliveryPayer;
    instructions?: string;
    fareAmount: string;
    currency: string;
    eligibleCaptainIds: string[];
    idempotencyKey?: string;
  }) {
    const orderNumber = `DL-${Date.now()}-${randomUUID().slice(0, 6).toUpperCase()}`;
    const offerExpiresAt = new Date(Date.now() + OFFER_TIMEOUT_SECONDS * 1000);

    return this.prisma.$transaction(async (tx) => {
      await this.dueLimitChecker.assertCustomerWithinDueLimit(params.customerId, tx);

      if (params.idempotencyKey) {
        const existingIdem = await tx.idempotencyRecord.findUnique({
          where: {
            scope_actorUserId_idempotencyKey: {
              scope: 'CREATE_DELIVERY',
              actorUserId: params.customerId,
              idempotencyKey: params.idempotencyKey,
            },
          },
        });
        if (existingIdem) {
          return { idempotent: true as const, responseBody: existingIdem.responseBody };
        }
      }

      const inserted = await tx.$queryRaw<Array<{ id: string }>>`
        INSERT INTO "delivery_orders" (
          "order_number", "customer_id", "route_id", "origin_zone_id", "origin_point_id",
          "destination_point_id", "pickup_lat", "pickup_lng", "pickup_location",
          "vehicle_type", "delivery_description", "sender_name", "sender_phone",
          "receiver_name", "receiver_phone", "payer", "instructions",
          "status", "fare_amount", "currency", "pricing_snapshot_at", "updated_at"
        )
        VALUES (
          ${orderNumber},
          ${params.customerId}::uuid,
          ${params.routeId}::uuid,
          ${params.originZoneId}::uuid,
          ${params.originPointId ?? null}::uuid,
          ${params.destinationPointId}::uuid,
          ${params.pickupLat},
          ${params.pickupLng},
          ST_SetSRID(ST_MakePoint(${params.pickupLng}, ${params.pickupLat}), 4326),
          ${params.vehicleType}::"VehicleType",
          ${params.deliveryDescription},
          ${params.senderName},
          ${params.senderPhone},
          ${params.receiverName},
          ${params.receiverPhone},
          ${params.payer}::"DeliveryPayer",
          ${params.instructions ?? null},
          'SEARCHING_FOR_CAPTAIN'::"DeliveryStatus",
          ${params.fareAmount}::decimal(12,2),
          ${params.currency},
          NOW(),
          NOW()
        )
        RETURNING "id"::text
      `;
      const orderId = inserted[0]!.id;

      await tx.orderStatusHistory.createMany({
        data: [
          {
            orderType: OrderType.DELIVERY,
            deliveryOrderId: orderId,
            fromStatus: null,
            toStatus: DeliveryStatus.REQUESTED,
            actorUserId: params.customerId,
            actorRole: 'CUSTOMER',
          },
          {
            orderType: OrderType.DELIVERY,
            deliveryOrderId: orderId,
            fromStatus: DeliveryStatus.REQUESTED,
            toStatus: DeliveryStatus.SEARCHING_FOR_CAPTAIN,
            actorRole: 'SYSTEM',
          },
        ],
      });

      const createdOffers: Array<{ id: string; captainId: string }> = [];
      for (const captainId of params.eligibleCaptainIds) {
        const offer = await tx.captainOffer.create({
          data: {
            captainId,
            orderType: OrderType.DELIVERY,
            deliveryOrderId: orderId,
            status: CaptainOfferStatus.PENDING,
            expiresAt: offerExpiresAt,
          },
          select: { id: true, captainId: true },
        });
        createdOffers.push(offer);
      }

      const order = await tx.deliveryOrder.findUniqueOrThrow({
        where: { id: orderId },
        include: { destinationPoint: { select: { id: true, nameAr: true, nameEn: true } } },
      });

      if (params.idempotencyKey) {
        await tx.idempotencyRecord.create({
          data: {
            scope: 'CREATE_DELIVERY',
            actorUserId: params.customerId,
            idempotencyKey: params.idempotencyKey,
            responseStatus: 201,
            responseBody: {
              ...order,
              fareAmount: order.fareAmount.toString(),
            } as unknown as Prisma.InputJsonValue,
          },
        });
      }

      await this.enqueueOutboxEvent(tx, OrderType.DELIVERY, orderId, {
        type: 'OrderCreated',
        orderType: OrderType.DELIVERY,
        orderId,
        customerId: params.customerId,
      });
      for (const offer of createdOffers) {
        await this.enqueueOutboxEvent(tx, OrderType.DELIVERY, orderId, {
          type: 'OrderOfferedToCaptain',
          orderType: OrderType.DELIVERY,
          orderId,
          captainId: offer.captainId,
          offerId: offer.id,
        });
      }

      return { idempotent: false as const, order, createdOffers };
    });
  }

  /**
   * Atomic, concurrency-safe & idempotent Captain Offer Acceptance (ADR-012 + Phase 09.1 Hardening).
   * Locks CaptainProfile first to revalidate eligibility atomically, then locks Order.
   */
  async acceptOfferAtomically(captainId: string, orderType: OrderType, orderId: string) {
    return this.prisma.$transaction(async (tx) => {
      // 1. Lock CaptainProfile & revalidate eligibility inside the same transaction
      const capRows = await tx.$queryRaw<LockedCaptainRow[]>`
        SELECT
          cp."user_id"::text AS "user_id",
          cp."approval_status"::text AS "approval_status",
          cp."availability"::text AS "availability",
          u."status"::text AS "user_status"
        FROM "captain_profiles" cp
        INNER JOIN "users" u ON u."id" = cp."user_id"
        WHERE cp."user_id" = ${captainId}::uuid
        FOR UPDATE OF cp
      `;
      const captain = capRows[0];
      if (!captain || captain.user_status !== 'ACTIVE' || captain.approval_status !== 'APPROVED') {
        throw new ForbiddenException({
          code: 'CAPTAIN_NOT_APPROVED',
          messageKey: 'common.errorGeneric',
        });
      }
      if (captain.availability !== 'AVAILABLE') {
        throw new ConflictException({
          code: 'CAPTAIN_UNAVAILABLE',
          messageKey: 'common.errorGeneric',
        });
      }

      // 1b. Atomic Captain Financial Eligibility Revalidation (Phase 10 §5.6)
      const walletRows = await tx.$queryRaw<Array<{ platform_debt: Prisma.Decimal; financial_restricted: boolean }>>`
        SELECT "platform_debt", "financial_restricted"
        FROM "captain_wallet_projections"
        WHERE "captain_id" = ${captainId}::uuid
        FOR UPDATE
      `;
      const thresholdSetting = await tx.platformSetting.findUnique({
        where: { key: 'captain_debt_threshold' },
      });
      const thresholdVal = thresholdSetting?.valueJson as { amount?: number | null; configured?: boolean } | null;
      const isFinanciallyRestricted =
        walletRows[0]?.financial_restricted === true ||
        (thresholdVal?.configured === true &&
          typeof thresholdVal.amount === 'number' &&
          walletRows[0] !== undefined &&
          Number(walletRows[0].platform_debt) > thresholdVal.amount);
      if (isFinanciallyRestricted) {
        throw new ForbiddenException({
          code: 'CAPTAIN_FINANCIAL_RESTRICTION',
          messageKey: 'errors.captainFinancialRestriction',
        });
      }

      const table = orderType === OrderType.RIDE ? 'ride_orders' : 'delivery_orders';
      const rows = await tx.$queryRawUnsafe<LockedOrderRow[]>(
        `SELECT "id"::text, "customer_id"::text, "captain_id"::text, "status"::text FROM "${table}" WHERE "id" = $1::uuid FOR UPDATE`,
        orderId,
      );
      const locked = rows[0];
      if (!locked) {
        throw new NotFoundException({ code: 'ORDER_NOT_FOUND', messageKey: 'common.errorGeneric' });
      }

      // Idempotent same-captain retry check
      if (locked.captain_id === captainId) {
        const active = await tx.captainActiveAssignment.findUnique({ where: { captainId } });
        if (active && active.orderType === orderType && active.orderId === orderId) {
          return { idempotent: true, orderId, orderType, status: locked.status };
        }
      }

      if (locked.status !== 'SEARCHING_FOR_CAPTAIN' || locked.captain_id !== null) {
        throw new ConflictException({ code: 'ORDER_ALREADY_TAKEN', messageKey: 'common.errorGeneric' });
      }

      const offer = await tx.captainOffer.findFirst({
        where:
          orderType === OrderType.RIDE
            ? { captainId, rideOrderId: orderId }
            : { captainId, deliveryOrderId: orderId },
      });

      if (!offer) {
        throw new ForbiddenException({ code: 'OFFER_NOT_FOUND', messageKey: 'common.errorGeneric' });
      }
      if (offer.status !== CaptainOfferStatus.PENDING) {
        throw new ConflictException({ code: 'OFFER_NOT_PENDING', messageKey: 'common.errorGeneric' });
      }
      if (offer.expiresAt.getTime() <= Date.now()) {
        await tx.captainOffer.update({
          where: { id: offer.id },
          data: { status: CaptainOfferStatus.EXPIRED, respondedAt: new Date() },
        });
        throw new ConflictException({ code: 'OFFER_EXPIRED', messageKey: 'common.errorGeneric' });
      }

      // Enforce single active assignment across RideOrder + DeliveryOrder at DB level
      try {
        await tx.captainActiveAssignment.create({
          data: { captainId, orderType, orderId },
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new ConflictException({ code: 'CAPTAIN_BUSY', messageKey: 'common.errorGeneric' });
        }
        throw error;
      }

      if (orderType === OrderType.RIDE) {
        await tx.rideOrder.update({
          where: { id: orderId },
          data: { status: RideStatus.ACCEPTED, captainId, acceptedAt: new Date() },
        });
      } else {
        await tx.deliveryOrder.update({
          where: { id: orderId },
          data: { status: DeliveryStatus.ACCEPTED, captainId, acceptedAt: new Date() },
        });
      }

      await tx.captainOffer.update({
        where: { id: offer.id },
        data: { status: CaptainOfferStatus.ACCEPTED, respondedAt: new Date() },
      });

      await tx.captainOffer.updateMany({
        where: {
          ...(orderType === OrderType.RIDE ? { rideOrderId: orderId } : { deliveryOrderId: orderId }),
          id: { not: offer.id },
          status: CaptainOfferStatus.PENDING,
        },
        data: { status: CaptainOfferStatus.CANCELLED, respondedAt: new Date() },
      });

      await tx.orderStatusHistory.create({
        data: {
          orderType,
          ...(orderType === OrderType.RIDE ? { rideOrderId: orderId } : { deliveryOrderId: orderId }),
          fromStatus: 'SEARCHING_FOR_CAPTAIN',
          toStatus: 'ACCEPTED',
          actorUserId: captainId,
          actorRole: 'CAPTAIN',
        },
      });

      await this.enqueueOutboxEvent(tx, orderType, orderId, {
        type: 'CaptainAcceptedOrder',
        orderType,
        orderId,
        captainId,
      });

      return { idempotent: false, orderId, orderType, status: 'ACCEPTED' };
    });
  }

  async declineOffer(captainId: string, orderType: OrderType, orderId: string) {
    return this.prisma.$transaction(async (tx) => {
      const offer = await tx.captainOffer.findFirst({
        where:
          orderType === OrderType.RIDE
            ? { captainId, rideOrderId: orderId }
            : { captainId, deliveryOrderId: orderId },
      });

      if (!offer) {
        throw new NotFoundException({ code: 'OFFER_NOT_FOUND', messageKey: 'common.errorGeneric' });
      }
      if (offer.status !== CaptainOfferStatus.PENDING) {
        throw new ConflictException({ code: 'OFFER_NOT_PENDING', messageKey: 'common.errorGeneric' });
      }

      const declined = await tx.captainOffer.update({
        where: { id: offer.id },
        data: { status: CaptainOfferStatus.DECLINED, respondedAt: new Date() },
      });

      await this.enqueueOutboxEvent(tx, orderType, orderId, {
        type: 'CaptainDeclinedOrder',
        orderType,
        orderId,
        captainId,
      });

      return declined;
    });
  }

  async transitionRideStatusAtomically(captainId: string, orderId: string, toStatus: RideStatus) {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<LockedOrderRow[]>`
        SELECT "id"::text, "customer_id"::text, "captain_id"::text, "status"::text
        FROM "ride_orders"
        WHERE "id" = ${orderId}::uuid
        FOR UPDATE
      `;
      const locked = rows[0];
      if (!locked) {
        throw new NotFoundException({ code: 'ORDER_NOT_FOUND', messageKey: 'common.errorGeneric' });
      }
      if (locked.captain_id !== captainId) {
        throw new ForbiddenException({ code: 'NOT_ASSIGNED_CAPTAIN', messageKey: 'common.errorGeneric' });
      }

      const fromStatus = locked.status as RideStatus;
      assertRideTransition(fromStatus, toStatus);

      const now = new Date();
      const updated = await tx.rideOrder.update({
        where: { id: orderId },
        data: {
          status: toStatus,
          ...(toStatus === RideStatus.CAPTAIN_ARRIVING ? { arrivingAt: now } : {}),
          ...(toStatus === RideStatus.IN_PROGRESS ? { startedAt: now } : {}),
          ...(toStatus === RideStatus.COMPLETED ? { completedAt: now } : {}),
        },
      });

      if (isRideTerminal(toStatus)) {
        await tx.captainActiveAssignment.deleteMany({
          where: { captainId, orderType: OrderType.RIDE, orderId },
        });
      }

      await tx.orderStatusHistory.create({
        data: {
          orderType: OrderType.RIDE,
          rideOrderId: orderId,
          fromStatus,
          toStatus,
          actorUserId: captainId,
          actorRole: 'CAPTAIN',
        },
      });

      await this.enqueueOutboxEvent(tx, OrderType.RIDE, orderId, {
        type: 'OrderStatusChanged',
        orderType: OrderType.RIDE,
        orderId,
        fromStatus,
        toStatus,
      });

      return { fromStatus, order: updated };
    });
  }

  async transitionDeliveryStatusAtomically(
    captainId: string,
    orderId: string,
    toStatus: DeliveryStatus,
    podPhotoStorageKey?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<LockedOrderRow[]>`
        SELECT "id"::text, "customer_id"::text, "captain_id"::text, "status"::text
        FROM "delivery_orders"
        WHERE "id" = ${orderId}::uuid
        FOR UPDATE
      `;
      const locked = rows[0];
      if (!locked) {
        throw new NotFoundException({ code: 'ORDER_NOT_FOUND', messageKey: 'common.errorGeneric' });
      }
      if (locked.captain_id !== captainId) {
        throw new ForbiddenException({ code: 'NOT_ASSIGNED_CAPTAIN', messageKey: 'common.errorGeneric' });
      }

      const fromStatus = locked.status as DeliveryStatus;
      assertDeliveryTransition(fromStatus, toStatus);

      const now = new Date();
      const updated = await tx.deliveryOrder.update({
        where: { id: orderId },
        data: {
          status: toStatus,
          ...(toStatus === DeliveryStatus.CAPTAIN_GOING_TO_PICKUP ? { goingToPickupAt: now } : {}),
          ...(toStatus === DeliveryStatus.PACKAGE_PICKED_UP ? { pickedUpAt: now } : {}),
          ...(toStatus === DeliveryStatus.IN_DELIVERY ? { inDeliveryAt: now } : {}),
          ...(toStatus === DeliveryStatus.DELIVERED
            ? { deliveredAt: now, ...(podPhotoStorageKey ? { podPhotoStorageKey } : {}) }
            : {}),
        },
      });

      if (isDeliveryTerminal(toStatus)) {
        await tx.captainActiveAssignment.deleteMany({
          where: { captainId, orderType: OrderType.DELIVERY, orderId },
        });
      }

      await tx.orderStatusHistory.create({
        data: {
          orderType: OrderType.DELIVERY,
          deliveryOrderId: orderId,
          fromStatus,
          toStatus,
          actorUserId: captainId,
          actorRole: 'CAPTAIN',
        },
      });

      await this.enqueueOutboxEvent(tx, OrderType.DELIVERY, orderId, {
        type: 'OrderStatusChanged',
        orderType: OrderType.DELIVERY,
        orderId,
        fromStatus,
        toStatus,
      });

      if (toStatus === DeliveryStatus.DELIVERED) {
        await this.enqueueOutboxEvent(tx, OrderType.DELIVERY, orderId, {
          type: 'DeliveryCompleted',
          orderId,
          captainId,
          customerId: updated.customerId,
        });
      }

      return { fromStatus, order: updated };
    });
  }

  async getConfigurableCancellationFee(): Promise<string> {
    const setting = await this.prisma.platformSetting.findUnique({
      where: { key: 'cancellation_fee' },
    });
    const val = setting?.valueJson as { amount?: number } | null;
    const amount = typeof val?.amount === 'number' ? val.amount : 10;
    return amount.toFixed(2);
  }

  async cancelOrderAtomically(params: {
    orderType: OrderType;
    orderId: string;
    actorUserId: string;
    actorRole: 'CUSTOMER' | 'ADMIN';
    reason: string;
    idempotencyKey: string;
  }) {
    const configuredFee = await this.getConfigurableCancellationFee();

    return this.prisma.$transaction(async (tx) => {
      const table = params.orderType === OrderType.RIDE ? 'ride_orders' : 'delivery_orders';
      const rows = await tx.$queryRawUnsafe<LockedOrderRow[]>(
        `SELECT "id"::text, "customer_id"::text, "captain_id"::text, "status"::text FROM "${table}" WHERE "id" = $1::uuid FOR UPDATE`,
        params.orderId,
      );
      const locked = rows[0];
      if (!locked) {
        throw new NotFoundException({ code: 'ORDER_NOT_FOUND', messageKey: 'common.errorGeneric' });
      }

      if (params.actorRole === 'CUSTOMER' && locked.customer_id !== params.actorUserId) {
        throw new ForbiddenException({ code: 'NOT_ORDER_OWNER', messageKey: 'common.errorGeneric' });
      }

      // Idempotent replay if already cancelled with same idempotencyKey
      const existingCancel = await tx.cancellation.findFirst({
        where:
          params.orderType === OrderType.RIDE
            ? { rideOrderId: params.orderId }
            : { deliveryOrderId: params.orderId },
      });
      if (existingCancel) {
        if (existingCancel.idempotencyKey === params.idempotencyKey) {
          return { idempotent: true, cancellation: existingCancel, fromStatus: existingCancel.statusAtCancel };
        }
        throw new ConflictException({ code: 'ORDER_ALREADY_CANCELLED', messageKey: 'common.errorGeneric' });
      }

      const terminal =
        params.orderType === OrderType.RIDE
          ? isRideTerminal(locked.status as RideStatus)
          : isDeliveryTerminal(locked.status as DeliveryStatus);
      if (terminal) {
        throw new UnprocessableEntityException({
          code: 'ORDER_ALREADY_TERMINAL',
          messageKey: 'common.errorGeneric',
        });
      }

      if (params.actorRole === 'CUSTOMER' && !canCustomerCancel(params.orderType, locked.status)) {
        throw new UnprocessableEntityException({
          code: 'CANCELLATION_NOT_ALLOWED_AT_STAGE',
          messageKey: 'common.errorGeneric',
        });
      }

      const incursFee =
        params.actorRole === 'CUSTOMER' && doesCancelIncurFee(params.orderType, locked.status);
      const feeAmount = incursFee ? configuredFee : '0.00';
      const feeIntentStatus = incursFee
        ? CancellationFeeIntentStatus.PENDING_FINANCIAL_POSTING
        : CancellationFeeIntentStatus.NONE;

      const cancellation = await tx.cancellation.create({
        data: {
          orderType: params.orderType,
          ...(params.orderType === OrderType.RIDE
            ? { rideOrderId: params.orderId }
            : { deliveryOrderId: params.orderId }),
          cancelledByUserId: params.actorUserId,
          cancelledByRole: params.actorRole,
          statusAtCancel: locked.status,
          reason: params.reason,
          feeAmount: new Prisma.Decimal(feeAmount),
          feeIntentStatus,
          idempotencyKey: params.idempotencyKey,
        },
      });

      if (params.orderType === OrderType.RIDE) {
        await tx.rideOrder.update({
          where: { id: params.orderId },
          data: { status: RideStatus.CANCELLED, cancelledAt: new Date() },
        });
      } else {
        await tx.deliveryOrder.update({
          where: { id: params.orderId },
          data: { status: DeliveryStatus.CANCELLED, cancelledAt: new Date() },
        });
      }

      if (locked.captain_id) {
        await tx.captainActiveAssignment.deleteMany({
          where: {
            captainId: locked.captain_id,
            orderType: params.orderType,
            orderId: params.orderId,
          },
        });
      }

      await tx.captainOffer.updateMany({
        where: {
          ...(params.orderType === OrderType.RIDE
            ? { rideOrderId: params.orderId }
            : { deliveryOrderId: params.orderId }),
          status: CaptainOfferStatus.PENDING,
        },
        data: { status: CaptainOfferStatus.CANCELLED, respondedAt: new Date() },
      });

      await tx.orderStatusHistory.create({
        data: {
          orderType: params.orderType,
          ...(params.orderType === OrderType.RIDE
            ? { rideOrderId: params.orderId }
            : { deliveryOrderId: params.orderId }),
          fromStatus: locked.status,
          toStatus: 'CANCELLED',
          actorUserId: params.actorUserId,
          actorRole: params.actorRole,
          reason: params.reason,
        },
      });

      await this.enqueueOutboxEvent(tx, params.orderType, params.orderId, {
        type: 'OrderCancelled',
        orderType: params.orderType,
        orderId: params.orderId,
        cancelledByRole: params.actorRole,
        feeAmount: cancellation.feeAmount.toString(),
      });

      return { idempotent: false, cancellation, fromStatus: locked.status };
    });
  }

  async findRideById(id: string) {
    return this.prisma.rideOrder.findUnique({
      where: { id },
      include: {
        destinationPoint: { select: { id: true, nameAr: true, nameEn: true } },
        statusHistory: { orderBy: { createdAt: 'asc' } },
        cancellation: true,
      },
    });
  }

  async findDeliveryById(id: string) {
    return this.prisma.deliveryOrder.findUnique({
      where: { id },
      include: {
        destinationPoint: { select: { id: true, nameAr: true, nameEn: true } },
        statusHistory: { orderBy: { createdAt: 'asc' } },
        cancellation: true,
      },
    });
  }

  async listCustomerOrders(customerId: string) {
    const [rides, deliveries] = await Promise.all([
      this.prisma.rideOrder.findMany({
        where: { customerId },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.deliveryOrder.findMany({
        where: { customerId },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    return { rides, deliveries };
  }

  async listCaptainPendingOffers(captainId: string) {
    return this.prisma.captainOffer.findMany({
      where: {
        captainId,
        status: CaptainOfferStatus.PENDING,
        expiresAt: { gt: new Date() },
      },
      include: {
        rideOrder: {
          select: {
            id: true,
            orderNumber: true,
            fareAmount: true,
            currency: true,
            pickupLat: true,
            pickupLng: true,
            destinationPointId: true,
          },
        },
        deliveryOrder: {
          select: {
            id: true,
            orderNumber: true,
            fareAmount: true,
            currency: true,
            payer: true,
            deliveryDescription: true,
            pickupLat: true,
            pickupLng: true,
            destinationPointId: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getCaptainActiveAssignment(captainId: string) {
    return this.prisma.captainActiveAssignment.findUnique({
      where: { captainId },
    });
  }

  async findAbandonedOutboxEvents(orderType: OrderType, orderId: string) {
    return this.prisma.outboxEvent.findMany({
      where: {
        aggregateType: orderType,
        aggregateId: orderId,
        status: OutboxStatus.ABANDONED,
      },
      select: {
        id: true,
        sequence: true,
        lastError: true,
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async adminSearchOrders(params: {
    orderType?: OrderType;
    status?: string;
    page: number;
    limit: number;
  }) {
    const skip = (params.page - 1) * params.limit;
    const rides =
      !params.orderType || params.orderType === OrderType.RIDE
        ? await this.prisma.rideOrder.findMany({
            where: params.status ? { status: params.status as RideStatus } : {},
            orderBy: { createdAt: 'desc' },
            skip,
            take: params.limit,
          })
        : [];
    const deliveries =
      !params.orderType || params.orderType === OrderType.DELIVERY
        ? await this.prisma.deliveryOrder.findMany({
            where: params.status ? { status: params.status as DeliveryStatus } : {},
            orderBy: { createdAt: 'desc' },
            skip,
            take: params.limit,
          })
        : [];
    return { rides, deliveries, page: params.page, limit: params.limit };
  }
}
