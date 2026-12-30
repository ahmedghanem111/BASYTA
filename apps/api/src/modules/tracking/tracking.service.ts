import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  CaptainApprovalStatus,
  CaptainAvailability,
  DeliveryStatus,
  LocationFreshnessStatus,
  OrderType,
  RideStatus,
  UserRole,
  UserStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  BatchLocationUploadDto,
  MAX_LOCATION_BATCH_POINTS,
  RejectedPointReason,
  TrackingPaginationQueryDto,
} from './dto/tracking.dto';
import {
  classifyMovementFix,
  createInitialMovementState,
  MovementClassifierState,
  MovementState,
} from './movement-classifier.util';
import { RealtimeLocationBroadcaster } from '../realtime/realtime-location.broadcaster';
import { TrackingConfigService } from './tracking-config.service';
import { TrackingStalenessService } from './tracking-staleness.service';

const ACTIVE_RIDE_STATUSES = new Set<string>([
  RideStatus.ACCEPTED,
  RideStatus.CAPTAIN_ARRIVING,
  RideStatus.IN_PROGRESS,
]);

const ACTIVE_DELIVERY_STATUSES = new Set<string>([
  DeliveryStatus.ACCEPTED,
  DeliveryStatus.CAPTAIN_GOING_TO_PICKUP,
  DeliveryStatus.PACKAGE_PICKED_UP,
  DeliveryStatus.IN_DELIVERY,
]);

const TERMINAL_ORDER_STATUSES = new Set<string>(['COMPLETED', 'DELIVERED', 'CANCELLED', 'EXPIRED']);
const FUTURE_CLOCK_SKEW_MS = 30_000;

interface ValidatedPoint {
  locationSequence: bigint;
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  speedMps: number | null;
  headingDegrees: number | null;
  isBuffered: boolean;
  capturedAt: Date;
}

@Injectable()
export class TrackingIngestionService {
  private readonly logger = new Logger(TrackingIngestionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: TrackingConfigService,
    private readonly stalenessService: TrackingStalenessService,
    @Optional() private readonly locationBroadcaster?: RealtimeLocationBroadcaster,
  ) {}

  async ingestBatch(captainId: string, dto: BatchLocationUploadDto) {
    if (!Array.isArray(dto.points) || dto.points.length === 0 || dto.points.length > MAX_LOCATION_BATCH_POINTS) {
      throw new BadRequestException({
        code: 'BATCH_LIMIT_EXCEEDED',
        message: `Batch must contain between 1 and ${MAX_LOCATION_BATCH_POINTS} points`,
      });
    }

    const config = await this.configService.getConfig();
    const receivedAt = new Date();

    // 1. Validate points independently BEFORE idempotency lookup or DB insertion
    const validPoints: ValidatedPoint[] = [];
    const rejectedReasons: RejectedPointReason[] = [];

    for (const raw of dto.points) {
      const parsed = this.validatePoint(raw, receivedAt, config.maxAccuracyMeters, config.maxBufferedAgeSeconds);
      if ('code' in parsed) {
        rejectedReasons.push(parsed);
      } else {
        validPoints.push(parsed);
      }
    }

    validPoints.sort((a, b) => (a.locationSequence < b.locationSequence ? -1 : a.locationSequence > b.locationSequence ? 1 : 0));

    // 2. Transactional authorization, canonical lock order, idempotent insert, and projection update
    const txResult = await this.prisma.$transaction(async (tx) => {
      // Lock Order Step 1: Parent order row FOR SHARE first
      const orderTable = dto.orderType === OrderType.RIDE ? 'ride_orders' : 'delivery_orders';
      const orderRows = await tx.$queryRawUnsafe<Array<{ id: string; status: string; captain_id: string | null }>>(
        `SELECT "id"::text, "status"::text, "captain_id"::text FROM "${orderTable}" WHERE "id" = $1::uuid FOR SHARE`,
        dto.orderId,
      );
      const order = orderRows[0];
      if (!order) {
        throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found' });
      }
      if (TERMINAL_ORDER_STATUSES.has(order.status)) {
        throw new ConflictException({ code: 'ORDER_NOT_ACTIVE', message: 'Order is already in terminal state' });
      }
      const isTrackable =
        dto.orderType === OrderType.RIDE
          ? ACTIVE_RIDE_STATUSES.has(order.status)
          : ACTIVE_DELIVERY_STATUSES.has(order.status);
      if (!isTrackable) {
        throw new ForbiddenException({ code: 'NO_ACTIVE_ASSIGNMENT', message: 'Order is not in active tracking state' });
      }

      // Lock Order Step 2: Captain profile & CaptainActiveAssignment check
      const captain = await tx.captainProfile.findUnique({
        where: { userId: captainId },
        include: { user: { select: { status: true } } },
      });
      if (
        !captain ||
        captain.user.status !== UserStatus.ACTIVE ||
        captain.approvalStatus !== CaptainApprovalStatus.APPROVED ||
        captain.availability === CaptainAvailability.UNAVAILABLE
      ) {
        throw new ForbiddenException({ code: 'CAPTAIN_NOT_ELIGIBLE', message: 'Captain is not active and approved' });
      }

      const assignmentRows = await tx.$queryRaw<Array<{ order_type: string; order_id: string }>>`
        SELECT "order_type"::text, "order_id"::text
        FROM "captain_active_assignments"
        WHERE "captain_id" = ${captainId}::uuid
        FOR UPDATE
      `;
      const assignment = assignmentRows[0];
      if (!assignment || assignment.order_type !== dto.orderType || assignment.order_id !== dto.orderId) {
        throw new ForbiddenException({ code: 'NO_ACTIVE_ASSIGNMENT', message: 'Captain is not assigned to this order' });
      }

      // Verify trackingSessionId is not bound to a different captain or order
      const conflictingSession = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"::text
        FROM "location_updates"
        WHERE "tracking_session_id" = ${dto.trackingSessionId}::uuid
          AND (
            "captain_id" <> ${captainId}::uuid
            OR "order_type" <> ${dto.orderType}::"OrderType"
            OR "order_id" <> ${dto.orderId}::uuid
          )
        LIMIT 1
      `;
      if (conflictingSession.length > 0) {
        throw new ForbiddenException({ code: 'WRONG_TRACKING_SESSION', message: 'Tracking session belongs to another context' });
      }

      let acceptedCount = 0;
      let duplicateCount = 0;
      let latestAcceptedSequence: bigint | null = null;
      let projectionCandidate: ValidatedPoint | null = null;

      const existingCurrent = await tx.captainCurrentLocation.findUnique({
        where: { captainId },
      });
      const sameOrderProjection =
        existingCurrent !== null &&
        existingCurrent.orderType === dto.orderType &&
        existingCurrent.orderId === dto.orderId;

      let movementState: MovementClassifierState = sameOrderProjection
        ? {
            classification: existingCurrent.movementState === 'STATIONARY' ? 'STATIONARY' : 'MOVING',
            intervalSeconds: existingCurrent.movementState === 'STATIONARY' ? 30 : 10,
            stateEnteredAt: existingCurrent.movementStateEnteredAt ?? existingCurrent.capturedAt,
            lastValidPoint: {
              latitude: Number(existingCurrent.latitude),
              longitude: Number(existingCurrent.longitude),
              accuracyMeters: existingCurrent.accuracyMeters,
              speedMps: existingCurrent.speedMps,
              capturedAt: existingCurrent.capturedAt,
            },
            consecutiveStationaryFixes: existingCurrent.consecutiveStationaryFixes,
          }
        : createInitialMovementState();

      for (const p of validPoints) {
        const inserted = await tx.$queryRaw<Array<{ id: string }>>`
          INSERT INTO "location_updates" (
            "captain_id", "order_type", "order_id", "tracking_session_id", "location_sequence",
            "latitude", "longitude", "geom", "accuracy_meters", "speed_mps", "heading_degrees",
            "is_buffered", "captured_at", "received_at"
          )
          VALUES (
            ${captainId}::uuid,
            ${dto.orderType}::"OrderType",
            ${dto.orderId}::uuid,
            ${dto.trackingSessionId}::uuid,
            ${p.locationSequence},
            ${p.latitude},
            ${p.longitude},
            ST_SetSRID(ST_MakePoint(${p.longitude}, ${p.latitude}), 4326),
            ${p.accuracyMeters},
            ${p.speedMps},
            ${p.headingDegrees},
            ${p.isBuffered},
            ${p.capturedAt}::timestamptz,
            ${receivedAt}::timestamptz
          )
          ON CONFLICT ("captain_id", "order_type", "order_id", "tracking_session_id", "location_sequence")
          DO NOTHING
          RETURNING "id"::text
        `;

        if (inserted.length === 0) {
          duplicateCount += 1;
          continue;
        }

        acceptedCount += 1;
        latestAcceptedSequence = p.locationSequence;
        movementState = classifyMovementFix(
          movementState,
          {
            latitude: p.latitude,
            longitude: p.longitude,
            accuracyMeters: p.accuracyMeters,
            speedMps: p.speedMps,
            capturedAt: p.capturedAt,
          },
          config.maxAccuracyMeters,
        ).state;

        const ageMs = receivedAt.getTime() - p.capturedAt.getTime();
        const isLiveEligible = ageMs <= config.staleThresholdSeconds * 1000;
        if (isLiveEligible) {
          if (
            !projectionCandidate ||
            p.capturedAt > projectionCandidate.capturedAt ||
            (p.capturedAt.getTime() === projectionCandidate.capturedAt.getTime() &&
              p.locationSequence > projectionCandidate.locationSequence)
          ) {
            projectionCandidate = p;
          }
        }
      }

      let projectionUpdated = false;
      if (projectionCandidate) {
        const upserted = await tx.$queryRaw<Array<{ captain_id: string }>>`
          INSERT INTO "captain_current_locations" (
            "captain_id", "order_type", "order_id", "tracking_session_id", "location_sequence",
            "latitude", "longitude", "geom", "accuracy_meters", "speed_mps", "heading_degrees",
            "freshness_status", "movement_state", "movement_state_entered_at", "consecutive_stationary_fixes",
            "captured_at", "received_at", "stale_since", "updated_at"
          )
          VALUES (
            ${captainId}::uuid,
            ${dto.orderType}::"OrderType",
            ${dto.orderId}::uuid,
            ${dto.trackingSessionId}::uuid,
            ${projectionCandidate.locationSequence},
            ${projectionCandidate.latitude},
            ${projectionCandidate.longitude},
            ST_SetSRID(ST_MakePoint(${projectionCandidate.longitude}, ${projectionCandidate.latitude}), 4326),
            ${projectionCandidate.accuracyMeters},
            ${projectionCandidate.speedMps},
            ${projectionCandidate.headingDegrees},
            'FRESH'::"LocationFreshnessStatus",
            ${movementState.classification},
            ${movementState.stateEnteredAt}::timestamptz,
            ${movementState.consecutiveStationaryFixes},
            ${projectionCandidate.capturedAt}::timestamptz,
            ${receivedAt}::timestamptz,
            NULL,
            ${receivedAt}::timestamptz
          )
          ON CONFLICT ("captain_id") DO UPDATE SET
            "order_type" = EXCLUDED."order_type",
            "order_id" = EXCLUDED."order_id",
            "tracking_session_id" = EXCLUDED."tracking_session_id",
            "location_sequence" = EXCLUDED."location_sequence",
            "latitude" = EXCLUDED."latitude",
            "longitude" = EXCLUDED."longitude",
            "geom" = EXCLUDED."geom",
            "accuracy_meters" = EXCLUDED."accuracy_meters",
            "speed_mps" = EXCLUDED."speed_mps",
            "heading_degrees" = EXCLUDED."heading_degrees",
            "freshness_status" = 'FRESH'::"LocationFreshnessStatus",
            "movement_state" = EXCLUDED."movement_state",
            "movement_state_entered_at" = EXCLUDED."movement_state_entered_at",
            "consecutive_stationary_fixes" = EXCLUDED."consecutive_stationary_fixes",
            "captured_at" = EXCLUDED."captured_at",
            "received_at" = EXCLUDED."received_at",
            "stale_since" = NULL,
            "updated_at" = EXCLUDED."updated_at"
          WHERE "captain_current_locations"."order_id" <> EXCLUDED."order_id"
             OR (
               "captain_current_locations"."order_id" = EXCLUDED."order_id"
               AND "captain_current_locations"."tracking_session_id" = EXCLUDED."tracking_session_id"
               AND EXCLUDED."location_sequence" > "captain_current_locations"."location_sequence"
               AND EXCLUDED."captured_at" >= "captain_current_locations"."captured_at"
             )
             OR (
               "captain_current_locations"."order_id" = EXCLUDED."order_id"
               AND "captain_current_locations"."tracking_session_id" <> EXCLUDED."tracking_session_id"
               AND EXCLUDED."captured_at" > "captain_current_locations"."captured_at"
             )
          RETURNING "captain_id"::text
        `;
        projectionUpdated = upserted.length > 0;
      } else if (
        sameOrderProjection &&
        acceptedCount > 0 &&
        (existingCurrent.movementState !== movementState.classification ||
          existingCurrent.consecutiveStationaryFixes !== movementState.consecutiveStationaryFixes ||
          existingCurrent.movementStateEnteredAt?.getTime() !== movementState.stateEnteredAt?.getTime())
      ) {
        await tx.captainCurrentLocation.update({
          where: { captainId },
          data: {
            movementState: movementState.classification,
            movementStateEnteredAt: movementState.stateEnteredAt,
            consecutiveStationaryFixes: movementState.consecutiveStationaryFixes,
          },
        });
      }

      const recoveredFromStale =
        sameOrderProjection &&
        (existingCurrent.freshnessStatus === LocationFreshnessStatus.STALE ||
          existingCurrent.freshnessStatus === LocationFreshnessStatus.UNAVAILABLE);

      return {
        response: {
          acceptedCount,
          duplicateCount,
          rejectedCount: rejectedReasons.length,
          rejectedReasons,
          latestAcceptedSequence: latestAcceptedSequence !== null ? latestAcceptedSequence.toString() : null,
          projectionUpdated,
          movementClassification: movementState.classification as MovementState,
          recommendedIntervalSeconds: movementState.intervalSeconds,
        },
        broadcast:
          projectionUpdated && projectionCandidate
            ? {
                orderType: dto.orderType,
                orderId: dto.orderId,
                trackingSessionId: dto.trackingSessionId,
                locationSequence: projectionCandidate.locationSequence,
                latitude: projectionCandidate.latitude,
                longitude: projectionCandidate.longitude,
                accuracyMeters: projectionCandidate.accuracyMeters,
                speedMps: projectionCandidate.speedMps,
                headingDegrees: projectionCandidate.headingDegrees,
                capturedAt: projectionCandidate.capturedAt,
                receivedAt,
                recoveredFromStale,
              }
            : null,
      };
    });

    // Post-commit ephemeral broadcast (never runs on rollback, rejected, duplicate, or old buffered points)
    if (txResult.broadcast && this.locationBroadcaster) {
      await this.locationBroadcaster.broadcastLocationUpdated(txResult.broadcast);
    }

    // Structured log WITHOUT coordinates or secrets
    this.logger.log(
      JSON.stringify({
        event: 'location_batch_ingested',
        captainId,
        orderType: dto.orderType,
        orderId: dto.orderId,
        acceptedCount: txResult.response.acceptedCount,
        duplicateCount: txResult.response.duplicateCount,
        rejectedCount: txResult.response.rejectedCount,
        projectionUpdated: txResult.response.projectionUpdated,
      }),
    );

    return txResult.response;
  }

  async getOrderLocationSnapshot(
    actorUserId: string,
    actorRole: UserRole,
    actorPermissions: string[],
    orderType: OrderType,
    orderId: string,
    requestId?: string,
  ) {
    const order =
      orderType === OrderType.RIDE
        ? await this.prisma.rideOrder.findUnique({ where: { id: orderId }, select: { id: true, customerId: true, captainId: true, status: true } })
        : await this.prisma.deliveryOrder.findUnique({ where: { id: orderId }, select: { id: true, customerId: true, captainId: true, status: true } });

    if (!order) {
      throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found' });
    }

    if (actorRole === UserRole.CUSTOMER) {
      if (order.customerId !== actorUserId) {
        throw new ForbiddenException({ code: 'NOT_ORDER_OWNER', message: 'Customer does not own this order' });
      }
    } else if (actorRole === UserRole.ADMIN) {
      if (!actorPermissions.includes('monitoring:locations:read')) {
        throw new ForbiddenException({ code: 'FORBIDDEN_LOCATION_PERMISSION', message: 'Missing monitoring:locations:read' });
      }
      await this.prisma.auditLog.create({
        data: {
          actorUserId,
          actorRole: 'ADMIN',
          action: 'ADMIN_ORDER_LOCATION_ACCESSED',
          targetType: orderType === OrderType.RIDE ? 'RideOrder' : 'DeliveryOrder',
          targetId: orderId,
          requestId,
        },
      });
    } else {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Role not authorized for location snapshot' });
    }

    if (TERMINAL_ORDER_STATUSES.has(order.status)) {
      throw new ConflictException({ code: 'ORDER_NOT_IN_TRACKABLE_STATE', message: 'Order is no longer active' });
    }

    const config = await this.configService.getConfig();
    const current = await this.prisma.captainCurrentLocation.findFirst({
      where: { orderType, orderId },
    });

    if (!current) {
      return {
        orderType,
        orderId,
        freshness: LocationFreshnessStatus.UNAVAILABLE,
        staleSince: null,
        location: null,
      };
    }

    const effective = this.stalenessService.computeEffectiveFreshness(current, config.staleThresholdSeconds);
    return {
      orderType,
      orderId,
      freshness: effective.freshness,
      staleSince: effective.staleSince,
      location: {
        latitude: Number(current.latitude),
        longitude: Number(current.longitude),
        accuracyMeters: current.accuracyMeters,
        headingDegrees: current.headingDegrees,
        speedMps: current.speedMps,
        trackingSessionId: current.trackingSessionId,
        locationSequence: current.locationSequence.toString(),
        capturedAt: current.capturedAt.toISOString(),
        receivedAt: current.receivedAt.toISOString(),
      },
    };
  }

  async adminListActiveLocations(adminUserId: string, query: TrackingPaginationQueryDto, requestId?: string) {
    const config = await this.configService.getConfig();
    const page = query.page ?? 1;
    const limit = Math.min(query.limit ?? 20, 100);
    const skip = (page - 1) * limit;

    const [rows, total] = await Promise.all([
      this.prisma.captainCurrentLocation.findMany({
        where: {
          captain: { activeAssignment: { isNot: null } },
        },
        orderBy: { receivedAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.captainCurrentLocation.count({
        where: { captain: { activeAssignment: { isNot: null } } },
      }),
    ]);

    await this.prisma.auditLog.create({
      data: {
        actorUserId: adminUserId,
        actorRole: 'ADMIN',
        action: 'ADMIN_ACTIVE_LOCATIONS_LISTED',
        targetType: 'CaptainCurrentLocation',
        targetId: 'ACTIVE',
        afterJson: { page, limit, returned: rows.length },
        requestId,
      },
    });

    return {
      items: rows.map((r) => {
        const effective = this.stalenessService.computeEffectiveFreshness(r, config.staleThresholdSeconds);
        return {
          captainId: r.captainId,
          orderType: r.orderType,
          orderId: r.orderId,
          freshness: effective.freshness,
          staleSince: effective.staleSince,
          latitude: Number(r.latitude),
          longitude: Number(r.longitude),
          accuracyMeters: r.accuracyMeters,
          capturedAt: r.capturedAt.toISOString(),
          receivedAt: r.receivedAt.toISOString(),
        };
      }),
      total,
      page,
      limit,
    };
  }

  async adminGetOrderLocationHistory(
    adminUserId: string,
    orderType: OrderType,
    orderId: string,
    query: TrackingPaginationQueryDto,
    requestId?: string,
  ) {
    const page = query.page ?? 1;
    const limit = Math.min(query.limit ?? 50, 100);
    const skip = (page - 1) * limit;

    const [rows, total] = await Promise.all([
      this.prisma.locationUpdate.findMany({
        where: { orderType, orderId },
        orderBy: { capturedAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.locationUpdate.count({ where: { orderType, orderId } }),
    ]);

    await this.prisma.auditLog.create({
      data: {
        actorUserId: adminUserId,
        actorRole: 'ADMIN',
        action: 'ADMIN_LOCATION_HISTORY_ACCESSED',
        targetType: orderType === OrderType.RIDE ? 'RideOrder' : 'DeliveryOrder',
        targetId: orderId,
        afterJson: { page, limit, returned: rows.length },
        requestId,
      },
    });

    return {
      orderType,
      orderId,
      items: rows.map((r) => ({
        id: r.id,
        captainId: r.captainId,
        trackingSessionId: r.trackingSessionId,
        locationSequence: r.locationSequence.toString(),
        latitude: Number(r.latitude),
        longitude: Number(r.longitude),
        accuracyMeters: r.accuracyMeters,
        speedMps: r.speedMps,
        headingDegrees: r.headingDegrees,
        isBuffered: r.isBuffered,
        capturedAt: r.capturedAt.toISOString(),
        receivedAt: r.receivedAt.toISOString(),
      })),
      total,
      page,
      limit,
    };
  }

  private validatePoint(
    raw: Record<string, unknown>,
    receivedAt: Date,
    maxAccuracyMeters: number,
    maxBufferedAgeSeconds: number,
  ): ValidatedPoint | RejectedPointReason {
    let seqBig: bigint;
    const rawSeq = raw.locationSequence;
    try {
      if (typeof rawSeq === 'number') {
        if (!Number.isInteger(rawSeq) || rawSeq < 1) throw new Error('bad seq');
        seqBig = BigInt(rawSeq);
      } else if (typeof rawSeq === 'string' && /^\d+$/.test(rawSeq)) {
        seqBig = BigInt(rawSeq);
        if (seqBig < 1n) throw new Error('bad seq');
      } else {
        throw new Error('bad seq');
      }
    } catch {
      return { locationSequence: rawSeq !== undefined ? String(rawSeq) : null, code: 'INVALID_SEQUENCE' };
    }

    const seqStr = seqBig.toString();
    if (typeof raw.capturedAt !== 'string' || Number.isNaN(Date.parse(raw.capturedAt))) {
      return { locationSequence: seqStr, code: 'INVALID_TIMESTAMP' };
    }
    const capturedAt = new Date(raw.capturedAt);

    // Independent age & skew validation BEFORE idempotency lookup
    if (receivedAt.getTime() - capturedAt.getTime() > maxBufferedAgeSeconds * 1000) {
      return { locationSequence: seqStr, code: 'POINT_TOO_OLD' };
    }
    if (capturedAt.getTime() - receivedAt.getTime() > FUTURE_CLOCK_SKEW_MS) {
      return { locationSequence: seqStr, code: 'FUTURE_TIMESTAMP' };
    }

    const lat = raw.latitude;
    const lng = raw.longitude;
    if (
      typeof lat !== 'number' ||
      typeof lng !== 'number' ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180 ||
      (lat === 0 && lng === 0)
    ) {
      return { locationSequence: seqStr, code: 'INVALID_COORDINATES' };
    }

    const acc = raw.accuracyMeters;
    if (typeof acc !== 'number' || !Number.isFinite(acc) || acc <= 0 || acc > maxAccuracyMeters) {
      return { locationSequence: seqStr, code: 'ACCURACY_EXCEEDED' };
    }

    const speed = raw.speedMps;
    if (speed !== undefined && speed !== null && (typeof speed !== 'number' || !Number.isFinite(speed) || speed < 0)) {
      return { locationSequence: seqStr, code: 'INVALID_TELEMETRY' };
    }

    const heading = raw.headingDegrees;
    if (
      heading !== undefined &&
      heading !== null &&
      (typeof heading !== 'number' || !Number.isFinite(heading) || heading < 0 || heading >= 360)
    ) {
      return { locationSequence: seqStr, code: 'INVALID_TELEMETRY' };
    }

    return {
      locationSequence: seqBig,
      latitude: lat,
      longitude: lng,
      accuracyMeters: acc,
      speedMps: typeof speed === 'number' ? speed : null,
      headingDegrees: typeof heading === 'number' ? heading : null,
      isBuffered: raw.isBuffered === true,
      capturedAt,
    };
  }
}
