import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

export interface UnresolvedSequenceState {
  nullCount: number;
  seqCount: number;
}

/**
 * Acquires the transaction-scoped per-aggregate PostgreSQL advisory lock shared
 * by all outbox insertion paths and OutboxWorkerService.claimDueEvents.
 */
export async function acquireAggregateAdvisoryLock(
  tx: Prisma.TransactionClient,
  aggregateType: string,
  aggregateId: string,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${aggregateType}), hashtext(${aggregateId}))`;
}

/**
 * Inspects unresolved (PENDING, PROCESSING, FAILED) outbox events for the given aggregate.
 */
export async function getUnresolvedSequenceState(
  tx: Prisma.TransactionClient,
  aggregateType: string,
  aggregateId: string,
): Promise<UnresolvedSequenceState> {
  const rows = await tx.$queryRaw<Array<{ null_count: number; seq_count: number }>>`
    SELECT
      COUNT(*) FILTER (WHERE "sequence" IS NULL)::int AS null_count,
      COUNT(*) FILTER (WHERE "sequence" IS NOT NULL)::int AS seq_count
    FROM "outbox_events"
    WHERE "aggregate_type" = ${aggregateType}
      AND "aggregate_id" = ${aggregateId}::uuid
      AND "status" IN ('PENDING'::"OutboxStatus", 'PROCESSING'::"OutboxStatus", 'FAILED'::"OutboxStatus")
  `;
  return {
    nullCount: rows[0]?.null_count ?? 0,
    seqCount: rows[0]?.seq_count ?? 0,
  };
}

/**
 * Acquires the per-aggregate advisory lock and rejects any outbox insertion whose
 * sequence nullness would create a mixed unresolved aggregate.
 */
export async function assertOutboxSequenceCompatible(
  tx: Prisma.TransactionClient,
  aggregateType: string,
  aggregateId: string,
  incomingHasSequence: boolean,
): Promise<UnresolvedSequenceState> {
  await acquireAggregateAdvisoryLock(tx, aggregateType, aggregateId);
  const state = await getUnresolvedSequenceState(tx, aggregateType, aggregateId);

  if (incomingHasSequence && state.nullCount > 0) {
    throw new ConflictException({
      code: 'OUTBOX_MIXED_SEQUENCE_STATE_REJECTED',
      message: 'Cannot insert sequenced outbox event while legacy NULL-sequence events are unresolved',
    });
  }

  if (!incomingHasSequence && state.seqCount > 0) {
    throw new ConflictException({
      code: 'OUTBOX_MIXED_SEQUENCE_STATE_REJECTED',
      message: 'Cannot insert NULL-sequence outbox event while sequenced events are unresolved',
    });
  }

  return state;
}

/**
 * Computes a strictly monotonic created_at timestamp for a new legacy (sequence = NULL)
 * outbox event while the per-aggregate advisory lock is held.
 * Prevents stale transaction_timestamp()/NOW(), equal timestamps, clock skew, or random UUID
 * tie-breakers from allowing a newly inserted legacy event to overtake an existing unresolved one.
 */
export async function getMonotonicLegacyCreatedAt(
  tx: Prisma.TransactionClient,
  aggregateType: string,
  aggregateId: string,
): Promise<Date> {
  const rows = await tx.$queryRaw<Array<{ next_created_at: Date }>>`
    SELECT GREATEST(
      clock_timestamp(),
      COALESCE(MAX("created_at") + interval '1 millisecond', clock_timestamp())
    ) AS next_created_at
    FROM "outbox_events"
    WHERE "aggregate_type" = ${aggregateType}
      AND "aggregate_id" = ${aggregateId}::uuid
      AND "sequence" IS NULL
      AND "status" IN ('PENDING'::"OutboxStatus", 'PROCESSING'::"OutboxStatus", 'FAILED'::"OutboxStatus")
  `;
  return rows[0]!.next_created_at;
}
