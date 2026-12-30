import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OutboxStatus } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  ORDER_EVENTS_PUBLISHER,
  OrderDomainEvent,
  OrderEventsPublisher,
} from './order-events.publisher';

interface ClaimedOutboxRow {
  id: string;
  event_type: string;
  aggregate_type: string;
  aggregate_id: string;
  sequence: number | null;
  payload: unknown;
  attempts: number;
  max_attempts: number;
}

@Injectable()
export class OutboxWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxWorkerService.name);
  private readonly workerId = `outbox-worker-${randomUUID().slice(0, 8)}`;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    @Inject(ORDER_EVENTS_PUBLISHER) private readonly publisher: OrderEventsPublisher,
  ) {}

  onModuleInit(): void {
    const env = this.configService.get<string>('NODE_ENV', 'development');
    if (env !== 'test') {
      this.timer = setInterval(() => {
        void this.processBatch().catch((err) => {
          this.logger.error(`Outbox worker tick failed: ${err instanceof Error ? err.message : 'Unknown'}`);
        });
      }, 2000);
    }
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * Claims due PENDING events or expired-lease PROCESSING events using FOR UPDATE SKIP LOCKED.
   * Multiple concurrent workers will never claim the same event simultaneously.
   */
  async claimDueEvents(
    workerId = this.workerId,
    batchSize = 20,
    leaseMs = 30_000,
  ): Promise<ClaimedOutboxRow[]> {
    const leaseUntil = new Date(Date.now() + leaseMs);

    return this.prisma.$transaction(async (tx) => {
      // Step 1: Discover candidate aggregates, then acquire non-blocking per-aggregate
      // advisory locks for at most `batchSize` aggregates so concurrent workers never over-lock.
      const candidateAggs = await tx.$queryRaw<Array<{ aggregate_type: string; aggregate_id: string }>>`
        SELECT DISTINCT o."aggregate_type", o."aggregate_id"::text
        FROM "outbox_events" o
        WHERE (
          (o."status" = 'PENDING'::"OutboxStatus" AND o."next_attempt_at" <= NOW())
          OR (o."status" = 'PROCESSING'::"OutboxStatus" AND o."locked_until" <= NOW())
        )
        LIMIT ${Math.max(batchSize * 4, 100)}
      `;

      const lockedAggs: Array<{ aggregate_type: string; aggregate_id: string }> = [];
      for (const agg of candidateAggs) {
        if (lockedAggs.length >= batchSize) break;
        const lockRes = await tx.$queryRaw<Array<{ acquired: boolean }>>`
          SELECT pg_try_advisory_xact_lock(hashtext(${agg.aggregate_type}), hashtext(${agg.aggregate_id})) AS acquired
        `;
        if (lockRes[0]?.acquired) {
          lockedAggs.push(agg);
        }
      }

      if (lockedAggs.length === 0) {
        return [];
      }

      const aggTypes = lockedAggs.map((a) => a.aggregate_type);
      const aggIds = lockedAggs.map((a) => a.aggregate_id);

      // Step 2: Fresh READ COMMITTED snapshot AFTER advisory locks are held, guaranteeing
      // no concurrent insertion phantom can bypass the mixed-state guard or HoL check.
      const rows = await tx.$queryRaw<ClaimedOutboxRow[]>`
        WITH locked_aggs AS (
          SELECT * FROM unnest(${aggTypes}::text[], ${aggIds}::uuid[]) AS t(aggregate_type, aggregate_id)
        ),
        candidate AS (
          SELECT o."id"
          FROM "outbox_events" o
          INNER JOIN locked_aggs la
            ON la."aggregate_type" = o."aggregate_type"
           AND la."aggregate_id" = o."aggregate_id"
          WHERE (
            (o."status" = 'PENDING'::"OutboxStatus" AND o."next_attempt_at" <= NOW())
            OR (o."status" = 'PROCESSING'::"OutboxStatus" AND o."locked_until" <= NOW())
          )
          AND NOT EXISTS (
            SELECT 1
            FROM "outbox_events" u1
            WHERE u1."aggregate_type" = o."aggregate_type"
              AND u1."aggregate_id" = o."aggregate_id"
              AND u1."status" IN ('PENDING'::"OutboxStatus", 'PROCESSING'::"OutboxStatus", 'FAILED'::"OutboxStatus")
              AND (
                (o."sequence" IS NULL AND u1."sequence" IS NOT NULL)
                OR (o."sequence" IS NOT NULL AND u1."sequence" IS NULL)
              )
          )
          AND NOT EXISTS (
            SELECT 1
            FROM "outbox_events" prev
            WHERE prev."aggregate_type" = o."aggregate_type"
              AND prev."aggregate_id" = o."aggregate_id"
              AND prev."status" IN ('PENDING'::"OutboxStatus", 'PROCESSING'::"OutboxStatus", 'FAILED'::"OutboxStatus")
              AND (
                (
                  o."sequence" IS NOT NULL
                  AND prev."sequence" IS NOT NULL
                  AND (
                    prev."sequence" < o."sequence"
                    OR (prev."sequence" = o."sequence" AND prev."id" <> o."id")
                  )
                )
                OR (
                  o."sequence" IS NULL
                  AND prev."sequence" IS NULL
                  AND (
                    prev."created_at" < o."created_at"
                    OR (prev."created_at" = o."created_at" AND prev."id" < o."id")
                  )
                )
              )
          )
          ORDER BY o."next_attempt_at" ASC, o."created_at" ASC
          LIMIT ${batchSize}
          FOR UPDATE OF o SKIP LOCKED
        )
        UPDATE "outbox_events" o
        SET
          "status" = 'PROCESSING'::"OutboxStatus",
          "locked_until" = ${leaseUntil},
          "locked_by" = ${workerId}
        FROM candidate
        WHERE o."id" = candidate."id"
        RETURNING
          o."id"::text,
          o."event_type",
          o."aggregate_type",
          o."aggregate_id"::text,
          o."sequence",
          o."payload",
          o."attempts",
          o."max_attempts"
      `;
      return rows;
    });
  }

  /**
   * Processes a batch of claimed outbox events with At-least-once delivery semantics
   * and exponential backoff retries.
   */
  async processBatch(
    workerId = this.workerId,
    batchSize = 20,
    leaseMs = 30_000,
  ): Promise<{ claimed: number; published: number; retried: number; failed: number }> {
    const claimed = await this.claimDueEvents(workerId, batchSize, leaseMs);
    let published = 0;
    let retried = 0;
    let failed = 0;

    for (const row of claimed) {
      const eventPayload = {
        ...(row.payload as Record<string, unknown>),
        eventId: row.id,
        sequence: row.sequence ?? undefined,
      } as OrderDomainEvent;

      try {
        await this.publisher.publish(eventPayload);
        await this.prisma.outboxEvent.update({
          where: { id: row.id },
          data: {
            status: OutboxStatus.PUBLISHED,
            publishedAt: new Date(),
            lockedUntil: null,
            lockedBy: null,
          },
        });
        published += 1;
      } catch (err) {
        const nextAttempts = row.attempts + 1;
        const errorMessage = (err instanceof Error ? err.message : 'Publish failed').slice(0, 500);
        const exhausted = nextAttempts >= row.max_attempts;
        const backoffMs = 1000 * Math.pow(2, Math.max(0, nextAttempts - 1));

        await this.prisma.outboxEvent.update({
          where: { id: row.id },
          data: {
            status: exhausted ? OutboxStatus.FAILED : OutboxStatus.PENDING,
            attempts: nextAttempts,
            nextAttemptAt: new Date(Date.now() + backoffMs),
            lastError: errorMessage,
            lockedUntil: null,
            lockedBy: null,
          },
        });

        if (exhausted) {
          failed += 1;
        } else {
          retried += 1;
        }
      }
    }

    return { claimed: claimed.length, published, retried, failed };
  }
}
