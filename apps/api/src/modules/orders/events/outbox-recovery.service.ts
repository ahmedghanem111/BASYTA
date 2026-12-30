import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { OrderType, OutboxStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  acquireAggregateAdvisoryLock,
  getMonotonicLegacyCreatedAt,
  getUnresolvedSequenceState,
} from './outbox-sequence-guard.util';

@Injectable()
export class OutboxRecoveryService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Authorized Replay: resets a FAILED outbox event back to PENDING while preserving
   * its eventId and sequence, and writes an AuditLog in the same transaction.
   */
  async replayFailedEvent(adminUserId: string, eventId: string, requestId?: string) {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{ id: string; status: string; aggregate_type: string; aggregate_id: string; sequence: number | null }>
      >`
        SELECT "id"::text, "status"::text, "aggregate_type", "aggregate_id"::text, "sequence"
        FROM "outbox_events"
        WHERE "id" = ${eventId}::uuid
        FOR UPDATE
      `;
      const row = rows[0];
      if (!row) {
        throw new NotFoundException({ code: 'OUTBOX_EVENT_NOT_FOUND', message: 'Outbox event not found' });
      }
      if (row.status !== OutboxStatus.FAILED) {
        throw new ConflictException({
          code: 'OUTBOX_EVENT_NOT_FAILED',
          message: `Only FAILED outbox events can be replayed (current: ${row.status})`,
        });
      }

      const updated = await tx.outboxEvent.update({
        where: { id: eventId },
        data: {
          status: OutboxStatus.PENDING,
          attempts: 0,
          nextAttemptAt: new Date(),
          lastError: null,
          lockedUntil: null,
          lockedBy: null,
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: adminUserId,
          actorRole: 'ADMIN',
          action: 'OUTBOX_EVENT_REPLAYED',
          targetType: 'OutboxEvent',
          targetId: eventId,
          beforeJson: { status: OutboxStatus.FAILED, sequence: row.sequence },
          afterJson: { status: OutboxStatus.PENDING, sequence: row.sequence },
          requestId,
        },
      });

      return updated;
    });
  }

  /**
   * Audited Abandonment: explicitly marks a FAILED event ABANDONED with a mandatory reason
   * and AuditLog record so later events for the aggregate can proceed without silent skipping.
   */
  async abandonFailedEvent(adminUserId: string, eventId: string, reason: string, requestId?: string) {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{ id: string; status: string; aggregate_type: string; aggregate_id: string; sequence: number | null }>
      >`
        SELECT "id"::text, "status"::text, "aggregate_type", "aggregate_id"::text, "sequence"
        FROM "outbox_events"
        WHERE "id" = ${eventId}::uuid
        FOR UPDATE
      `;
      const row = rows[0];
      if (!row) {
        throw new NotFoundException({ code: 'OUTBOX_EVENT_NOT_FOUND', message: 'Outbox event not found' });
      }
      if (row.status !== OutboxStatus.FAILED) {
        throw new ConflictException({
          code: 'OUTBOX_EVENT_NOT_FAILED',
          message: `Only FAILED outbox events can be abandoned (current: ${row.status})`,
        });
      }

      const updated = await tx.outboxEvent.update({
        where: { id: eventId },
        data: {
          status: OutboxStatus.ABANDONED,
          lastError: `ABANDONED: ${reason.trim()}`,
          lockedUntil: null,
          lockedBy: null,
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: adminUserId,
          actorRole: 'ADMIN',
          action: 'OUTBOX_EVENT_ABANDONED',
          targetType: 'OutboxEvent',
          targetId: eventId,
          beforeJson: { status: OutboxStatus.FAILED, sequence: row.sequence },
          afterJson: {
            status: OutboxStatus.ABANDONED,
            sequence: row.sequence,
            reason: reason.trim(),
            reconcileVia: 'REST_SNAPSHOT',
          },
          requestId,
        },
      });

      // Enqueue a consumer-safe reconciliation signal inside the same transaction so
      // connected clients are notified even when the abandoned event was the final event.
      // Preserve sequence-regime compatibility: if legacy NULL-sequence events remain
      // unresolved on this aggregate, emit without incrementing event_seq (sequence: null).
      if (row.aggregate_type === OrderType.RIDE || row.aggregate_type === OrderType.DELIVERY) {
        await acquireAggregateAdvisoryLock(tx, row.aggregate_type, row.aggregate_id);
        const state = await getUnresolvedSequenceState(tx, row.aggregate_type, row.aggregate_id);

        let nextSequence: number | null = null;
        if (state.nullCount === 0) {
          const seqRows =
            row.aggregate_type === OrderType.RIDE
              ? await tx.$queryRaw<Array<{ event_seq: number }>>`
                  UPDATE "ride_orders"
                  SET "event_seq" = "event_seq" + 1
                  WHERE "id" = ${row.aggregate_id}::uuid
                  RETURNING "event_seq"
                `
              : await tx.$queryRaw<Array<{ event_seq: number }>>`
                  UPDATE "delivery_orders"
                  SET "event_seq" = "event_seq" + 1
                  WHERE "id" = ${row.aggregate_id}::uuid
                  RETURNING "event_seq"
                `;
          nextSequence = seqRows[0]?.event_seq ?? null;
        }

        if (state.nullCount > 0 || nextSequence !== null) {
          const legacyCreatedAt =
            nextSequence === null
              ? await getMonotonicLegacyCreatedAt(tx, row.aggregate_type, row.aggregate_id)
              : undefined;
          await tx.outboxEvent.create({
            data: {
              eventType: 'OrderReconciliationRequired',
              aggregateType: row.aggregate_type,
              aggregateId: row.aggregate_id,
              sequence: nextSequence,
              ...(legacyCreatedAt ? { createdAt: legacyCreatedAt } : {}),
              payload: {
                type: 'OrderReconciliationRequired',
                orderType: row.aggregate_type,
                orderId: row.aggregate_id,
                abandonedEventId: eventId,
                abandonedSequence: row.sequence ?? null,
                reason: reason.trim(),
              } as Prisma.InputJsonValue,
            },
          });
        }
      }

      return updated;
    });
  }

  /**
   * Operational Diagnostics: detects aggregates containing both NULL-sequence
   * and sequenced unresolved outbox events (MIXED_SEQUENCE_STATE) without
   * exposing sensitive payload data.
   */
  async getMixedAggregateDiagnostics() {
    const rows = await this.prisma.$queryRaw<
      Array<{
        aggregate_type: string;
        aggregate_id: string;
        null_sequence_count: number;
        sequenced_count: number;
        affected_event_ids: string[];
      }>
    >`
      SELECT
        "aggregate_type",
        "aggregate_id"::text,
        COUNT(*) FILTER (WHERE "sequence" IS NULL)::int AS null_sequence_count,
        COUNT(*) FILTER (WHERE "sequence" IS NOT NULL)::int AS sequenced_count,
        ARRAY_AGG("id"::text ORDER BY "created_at" ASC, "id" ASC) AS affected_event_ids
      FROM "outbox_events"
      WHERE "status" IN ('PENDING'::"OutboxStatus", 'PROCESSING'::"OutboxStatus", 'FAILED'::"OutboxStatus")
      GROUP BY "aggregate_type", "aggregate_id"
      HAVING COUNT(*) FILTER (WHERE "sequence" IS NULL) > 0
         AND COUNT(*) FILTER (WHERE "sequence" IS NOT NULL) > 0
      ORDER BY MIN("created_at") ASC
    `;

    return rows.map((r) => ({
      aggregateType: r.aggregate_type,
      aggregateId: r.aggregate_id,
      nullSequenceCount: r.null_sequence_count,
      sequencedCount: r.sequenced_count,
      affectedEventIds: r.affected_event_ids,
      reason: 'MIXED_SEQUENCE_STATE' as const,
    }));
  }
}
