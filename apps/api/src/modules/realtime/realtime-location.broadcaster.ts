import { randomUUID } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import {
  REALTIME_EVENT_VERSION,
  RealtimeEventEnvelope,
  ServiceType,
  validateRealtimeEventEnvelope,
} from '@basyta/shared-types';
import { OrderType, Prisma, UserRole, UserStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ConnectionRegistryService } from './connection-registry.service';
import {
  acquireAdminLocationPermissionSharedLock,
  DEFAULT_COORDINATION_LOCK_TIMEOUT_MS,
} from './permission-coordination.util';
import { RealtimeGateway } from './realtime.gateway';
import { ADMIN_LOCATIONS_ROOM, formatLocationOrderRoom } from './realtime.types';
import { MONITORING_LOCATIONS_READ_PERMISSION } from './room-authorizer.service';

export interface LiveLocationBroadcastInput {
  orderType: OrderType;
  orderId: string;
  trackingSessionId: string;
  locationSequence: bigint;
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  speedMps: number | null;
  headingDegrees: number | null;
  capturedAt: Date;
  receivedAt: Date;
  recoveredFromStale: boolean;
}

export interface StaleLocationBroadcastInput {
  orderType: OrderType;
  orderId: string;
  staleSince: Date;
  lastCapturedAt: Date;
  lastReceivedAt: Date;
}

@Injectable()
export class RealtimeLocationBroadcaster {
  private readonly logger = new Logger(RealtimeLocationBroadcaster.name);
  private lockTimeoutMs = DEFAULT_COORDINATION_LOCK_TIMEOUT_MS;
  private beforeEmitHookForTesting: (() => Promise<void>) | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: RealtimeGateway,
    private readonly registry: ConnectionRegistryService,
  ) {}

  setLockTimeoutForTesting(timeoutMs: number): void {
    this.lockTimeoutMs = timeoutMs;
  }

  setBeforeEmitHookForTesting(hook: (() => Promise<void>) | null): void {
    this.beforeEmitHookForTesting = hook;
  }

  /**
   * Post-commit ephemeral Socket.IO broadcast for accepted live/recovered location updates.
   * Never invoked inside an uncommitted transaction or for rejected/duplicate/old-buffered points.
   */
  async broadcastLocationUpdated(input: LiveLocationBroadcastInput): Promise<boolean> {
    if (!this.gateway.server) {
      return false;
    }

    const seqNum = Number(input.locationSequence);
    if (!Number.isSafeInteger(seqNum) || seqNum < 1) {
      return false;
    }

    const eventName = input.recoveredFromStale
      ? ('captain.location_recovered' as const)
      : ('captain.location_updated' as const);

    const envelope: RealtimeEventEnvelope = {
      eventId: randomUUID(),
      eventName,
      version: REALTIME_EVENT_VERSION,
      occurredAt: input.receivedAt.toISOString(),
      sequence: seqNum,
      payload: {
        orderType: input.orderType === OrderType.DELIVERY ? ServiceType.DELIVERY : ServiceType.RIDE,
        orderId: input.orderId,
        trackingSessionId: input.trackingSessionId,
        locationSequence: seqNum,
        latitude: input.latitude,
        longitude: input.longitude,
        accuracyMeters: input.accuracyMeters,
        speedMps: input.speedMps,
        headingDegrees: input.headingDegrees,
        capturedAt: input.capturedAt.toISOString(),
        receivedAt: input.receivedAt.toISOString(),
        freshnessStatus: 'FRESH',
      },
    };

    return this.validateAndEmit(input.orderType, input.orderId, envelope);
  }

  /**
   * Post-commit ephemeral Socket.IO broadcast for FRESH -> STALE transitions.
   */
  async broadcastLocationStale(input: StaleLocationBroadcastInput): Promise<boolean> {
    if (!this.gateway.server) {
      return false;
    }

    const envelope: RealtimeEventEnvelope = {
      eventId: randomUUID(),
      eventName: 'captain.location_stale',
      version: REALTIME_EVENT_VERSION,
      occurredAt: input.staleSince.toISOString(),
      payload: {
        orderType: input.orderType === OrderType.DELIVERY ? ServiceType.DELIVERY : ServiceType.RIDE,
        orderId: input.orderId,
        freshnessStatus: 'STALE',
        staleSince: input.staleSince.toISOString(),
        lastCapturedAt: input.lastCapturedAt.toISOString(),
        lastReceivedAt: input.lastReceivedAt.toISOString(),
      },
    };

    return this.validateAndEmit(input.orderType, input.orderId, envelope);
  }

  private async validateAndEmit(
    orderType: OrderType,
    orderId: string,
    envelope: RealtimeEventEnvelope,
  ): Promise<boolean> {
    const validation = validateRealtimeEventEnvelope(envelope);
    if (!validation.valid) {
      this.logger.error(
        JSON.stringify({
          event: 'realtime_location_event_validation_failed',
          eventName: envelope.eventName,
          code: validation.code,
        }),
      );
      return false;
    }

    try {
      await this.prisma.$transaction(
        async (tx) => {
          await acquireAdminLocationPermissionSharedLock(tx, this.lockTimeoutMs);
          await this.evictRevokedAdminLocationSubscribers(tx);

          if (this.beforeEmitHookForTesting) {
            await this.beforeEmitHookForTesting();
          }

          // Synchronous emission inside the SHARED-locked critical section (no async gap)
          const orderLocationRoom = formatLocationOrderRoom(orderType, orderId);
          this.gateway.server.to(orderLocationRoom).emit(envelope.eventName, envelope);
          this.gateway.server.to(ADMIN_LOCATIONS_ROOM).emit(envelope.eventName, envelope);
        },
        { timeout: 10_000 },
      );
      return true;
    } catch (err) {
      this.logger.error(
        JSON.stringify({
          event: 'realtime_location_coordination_failed',
          eventName: envelope.eventName,
          orderType,
          orderId,
          error: err instanceof Error ? err.message : 'Unknown',
        }),
      );
      return false;
    }
  }

  private async evictRevokedAdminLocationSubscribers(db: Prisma.TransactionClient): Promise<void> {
    const adminUserIds = this.registry.getAllAdminLocationSubscriberUserIds();
    if (adminUserIds.length === 0) {
      return;
    }

    const users = await db.user.findMany({
      where: { id: { in: adminUserIds } },
      select: {
        id: true,
        role: true,
        status: true,
        adminRole: {
          select: {
            permissions: {
              select: { permission: { select: { code: true } } },
            },
          },
        },
      },
    });

    const userMap = new Map(users.map((u) => [u.id, u]));
    for (const userId of adminUserIds) {
      const user = userMap.get(userId);
      const hasLocationPerm =
        user !== undefined &&
        user.status === UserStatus.ACTIVE &&
        user.role === UserRole.ADMIN &&
        Boolean(
          user.adminRole?.permissions.some(
            (rp) => rp.permission.code === MONITORING_LOCATIONS_READ_PERMISSION,
          ),
        );
      if (!hasLocationPerm) {
        await this.registry.revokeLocationSubscriptionsForUser(userId, 'FORBIDDEN_LOCATION_PERMISSION');
      }
    }
  }
}
