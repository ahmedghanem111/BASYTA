import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

export const DEFAULT_RETENTION_DAYS = 90;
export const MAX_RETENTION_BATCH_SIZE = 10_000;
export const DEFAULT_LOCK_TIMEOUT_MS = 2000;
export const DEFAULT_MAX_LOCK_RETRIES = 3;

export interface RetentionRunOptions {
  retentionDays?: number;
  batchSize?: number;
  lockTimeoutMs?: number;
  maxRetries?: number;
  maxBatchesPerRun?: number;
}

export interface RetentionRunResult {
  deletedCount: number;
  batches: number;
  retries: number;
  durationMs: number;
}

function isTransientLockError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  // PostgreSQL SQLSTATE 55P03 (lock_not_available / lock timeout) or 40P01 (deadlock_detected)
  return (
    msg.includes('55P03') ||
    msg.includes('40P01') ||
    msg.toLowerCase().includes('lock timeout') ||
    msg.toLowerCase().includes('deadlock detected')
  );
}

/**
 * Safe 90-day GPS retention maintenance service for location_updates.
 *
 * Scheduling note: No external scheduler/Redis is introduced in Phase 11.3.1.
 * Production off-peak execution will invoke `purgeExpiredLocationUpdates()` from
 * an authorized daily maintenance cron/trigger.
 */
@Injectable()
export class LocationRetentionService {
  private readonly logger = new Logger(LocationRetentionService.name);

  constructor(private readonly prisma: PrismaService) {}

  async purgeExpiredLocationUpdates(options: RetentionRunOptions = {}): Promise<RetentionRunResult> {
    const startedAt = Date.now();
    const retentionDays = Math.max(1, Math.floor(options.retentionDays ?? DEFAULT_RETENTION_DAYS));
    const batchSize = Math.min(
      MAX_RETENTION_BATCH_SIZE,
      Math.max(1, Math.floor(options.batchSize ?? MAX_RETENTION_BATCH_SIZE)),
    );
    const lockTimeoutMs = Math.max(100, Math.floor(options.lockTimeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS));
    const maxRetries = Math.max(0, Math.floor(options.maxRetries ?? DEFAULT_MAX_LOCK_RETRIES));
    const maxBatchesPerRun = Math.max(1, Math.floor(options.maxBatchesPerRun ?? 1000));

    let deletedCount = 0;
    let batches = 0;
    let retries = 0;

    for (let i = 0; i < maxBatchesPerRun; i++) {
      const batchDeleted = await this.deleteBatchWithRetry(
        retentionDays,
        batchSize,
        lockTimeoutMs,
        maxRetries,
        () => {
          retries += 1;
        },
      );
      batches += 1;
      deletedCount += batchDeleted;
      if (batchDeleted < batchSize) {
        break;
      }
    }

    const durationMs = Date.now() - startedAt;
    this.logger.log(
      JSON.stringify({
        event: 'location_updates_retention_completed',
        retentionDays,
        batchSize,
        deletedCount,
        batches,
        retries,
        durationMs,
      }),
    );

    return { deletedCount, batches, retries, durationMs };
  }

  private async deleteBatchWithRetry(
    retentionDays: number,
    batchSize: number,
    lockTimeoutMs: number,
    maxRetries: number,
    onRetry: () => void,
  ): Promise<number> {
    let attempt = 0;
    while (true) {
      try {
        return await this.deleteSingleBatch(retentionDays, batchSize, lockTimeoutMs);
      } catch (err) {
        if (isTransientLockError(err) && attempt < maxRetries) {
          attempt += 1;
          onRetry();
          await new Promise((r) => setTimeout(r, 25 * attempt));
          continue;
        }
        throw err;
      }
    }
  }

  private async deleteSingleBatch(
    retentionDays: number,
    batchSize: number,
    lockTimeoutMs: number,
  ): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '${lockTimeoutMs}ms'`);
      const affected = await tx.$executeRaw`
        WITH expired AS (
          SELECT "ctid"
          FROM "location_updates"
          WHERE "received_at" < CURRENT_TIMESTAMP - (${retentionDays}::int * INTERVAL '1 day')
          ORDER BY "received_at" ASC
          LIMIT ${batchSize}
        )
        DELETE FROM "location_updates" lu
        USING expired
        WHERE lu."ctid" = expired."ctid"
      `;
      return Number(affected);
    });
  }
}
