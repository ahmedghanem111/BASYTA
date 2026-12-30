import { Injectable, Logger } from '@nestjs/common';
import {
  REALTIME_EVENT_VERSION,
  RealtimeEventEnvelope,
  ServiceType,
  validateRealtimeEventEnvelope,
} from '@basyta/shared-types';
import { OrderType, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeGateway } from './realtime.gateway';
import { ADMIN_MONITORING_ROOM, formatOrderRoom, formatUserRoom } from './realtime.types';

export const REALTIME_OUTBOX_CONSUMER = 'REALTIME_SOCKET';

export interface OutboxDomainEventLike {
  eventId?: string;
  sequence?: number;
  type: string;
  orderType?: OrderType;
  orderId: string;
  captainId?: string;
  offerId?: string;
  fromStatus?: string | null;
  toStatus?: string;
  cancelledByRole?: string;
  abandonedEventId?: string;
  abandonedSequence?: number | null;
  reason?: string;
}

@Injectable()
export class RealtimeOutboxPublisher {
  private readonly logger = new Logger(RealtimeOutboxPublisher.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: RealtimeGateway,
  ) {}

  async publishFromOutbox(event: OutboxDomainEventLike): Promise<{ published: boolean; duplicate: boolean }> {
    if (!event.eventId) {
      return { published: false, duplicate: false };
    }

    // 1. Read-only durable deduplication check BEFORE emission (never suppresses unemitted events)
    const existing = await this.prisma.outboxConsumerProcessing.findUnique({
      where: {
        eventId_consumerName: {
          eventId: event.eventId,
          consumerName: REALTIME_OUTBOX_CONSUMER,
        },
      },
    });
    if (existing) {
      return { published: false, duplicate: true };
    }

    // 2. Map & validate envelope before attempting emission
    const mapped = this.mapToEnvelope(event);
    if (!mapped) {
      return { published: false, duplicate: false };
    }

    const validation = validateRealtimeEventEnvelope(mapped.envelope);
    if (!validation.valid) {
      this.logger.error(
        JSON.stringify({
          event: 'realtime_event_validation_failed',
          eventId: event.eventId,
          code: validation.code,
        }),
      );
      throw new Error(`Invalid realtime event envelope: ${validation.code}`);
    }

    // 3. Require initialized Socket.IO server; missing gateway.server is a transient failure for Outbox retry
    if (!this.gateway.server) {
      throw new Error('Realtime gateway server is not initialized');
    }

    // 4. Emit to authorized rooms FIRST (at-least-once; client deduplicates by eventId)
    for (const room of mapped.rooms) {
      this.gateway.server.to(room).emit(mapped.envelope.eventName, mapped.envelope);
    }

    if (
      event.orderType &&
      (mapped.envelope.eventName === 'order.completed' ||
        mapped.envelope.eventName === 'order.cancelled' ||
        (mapped.envelope.eventName === 'order.status_changed' &&
          (event.toStatus === 'COMPLETED' ||
            event.toStatus === 'DELIVERED' ||
            event.toStatus === 'CANCELLED' ||
            event.toStatus === 'EXPIRED')))
    ) {
      this.gateway.evictOrderLocationRoom(event.orderType, event.orderId);
    }

    // 5. Record REALTIME_SOCKET completion ONLY AFTER emission succeeds
    try {
      await this.prisma.outboxConsumerProcessing.create({
        data: {
          eventId: event.eventId,
          consumerName: REALTIME_OUTBOX_CONSUMER,
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        return { published: true, duplicate: true };
      }
      throw err;
    }

    return { published: true, duplicate: false };
  }

  private mapToEnvelope(
    event: OutboxDomainEventLike,
  ): { envelope: RealtimeEventEnvelope; rooms: string[] } | null {
    const nowIso = new Date().toISOString();
    const svcType =
      event.orderType === OrderType.DELIVERY ? ServiceType.DELIVERY : ServiceType.RIDE;

    if (event.type === 'OrderStatusChanged' && event.orderType && event.toStatus) {
      if (event.toStatus === 'COMPLETED') {
        return {
          envelope: {
            eventId: event.eventId!,
            eventName: 'order.completed',
            version: REALTIME_EVENT_VERSION,
            occurredAt: nowIso,
            sequence: event.sequence,
            payload: {
              orderType: svcType,
              orderId: event.orderId,
              completedAt: nowIso,
            },
          },
          rooms: [formatOrderRoom(event.orderType, event.orderId), ADMIN_MONITORING_ROOM],
        };
      }

      return {
        envelope: {
          eventId: event.eventId!,
          eventName: 'order.status_changed',
          version: REALTIME_EVENT_VERSION,
          occurredAt: nowIso,
          sequence: event.sequence,
          payload: {
            orderType: svcType,
            orderId: event.orderId,
            fromStatus: event.fromStatus ?? null,
            toStatus: event.toStatus,
          },
        },
        rooms: [formatOrderRoom(event.orderType, event.orderId), ADMIN_MONITORING_ROOM],
      };
    }

    if (event.type === 'OrderOfferedToCaptain' && event.orderType && event.captainId && event.offerId) {
      return {
        envelope: {
          eventId: event.eventId!,
          eventName: 'captain.offer_received',
          version: REALTIME_EVENT_VERSION,
          occurredAt: nowIso,
          sequence: event.sequence,
          payload: {
            orderType: svcType,
            orderId: event.orderId,
            offerId: event.offerId,
            captainId: event.captainId,
          },
        },
        rooms: [formatUserRoom(event.captainId)],
      };
    }

    if (event.type === 'OrderCancelled' && event.orderType) {
      return {
        envelope: {
          eventId: event.eventId!,
          eventName: 'order.cancelled',
          version: REALTIME_EVENT_VERSION,
          occurredAt: nowIso,
          sequence: event.sequence,
          payload: {
            orderType: svcType,
            orderId: event.orderId,
            cancelledByRole: event.cancelledByRole ?? 'SYSTEM',
          },
        },
        rooms: [formatOrderRoom(event.orderType, event.orderId), ADMIN_MONITORING_ROOM],
      };
    }

    if (event.type === 'DeliveryCompleted') {
      return {
        envelope: {
          eventId: event.eventId!,
          eventName: 'order.completed',
          version: REALTIME_EVENT_VERSION,
          occurredAt: nowIso,
          sequence: event.sequence,
          payload: {
            orderType: ServiceType.DELIVERY,
            orderId: event.orderId,
            completedAt: nowIso,
          },
        },
        rooms: [formatOrderRoom(OrderType.DELIVERY, event.orderId), ADMIN_MONITORING_ROOM],
      };
    }

    if (event.type === 'OrderReconciliationRequired' && event.orderType && event.abandonedEventId && event.reason) {
      return {
        envelope: {
          eventId: event.eventId!,
          eventName: 'order.reconciliation_required',
          version: REALTIME_EVENT_VERSION,
          occurredAt: nowIso,
          sequence: event.sequence,
          payload: {
            orderType: svcType,
            orderId: event.orderId,
            abandonedEventId: event.abandonedEventId,
            abandonedSequence: event.abandonedSequence ?? null,
            reason: event.reason,
          },
        },
        rooms: [formatOrderRoom(event.orderType, event.orderId), ADMIN_MONITORING_ROOM],
      };
    }

    return null;
  }
}
