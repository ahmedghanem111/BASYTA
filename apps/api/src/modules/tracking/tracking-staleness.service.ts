import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { LocationFreshnessStatus, OrderType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeLocationBroadcaster } from '../realtime/realtime-location.broadcaster';
import { TrackingConfigService } from './tracking-config.service';

export interface StalenessSweepResult {
  transitionedCount: number;
  evaluatedAt: string;
  staleThresholdSeconds: number;
}

const STALENESS_SWEEP_INTERVAL_MS = 10_000;
const STALENESS_DEFAULT_BATCH_SIZE = 500;

@Injectable()
export class TrackingStalenessService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TrackingStalenessService.name);
  private timer: NodeJS.Timeout | null = null;
  private sweepInFlight = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: TrackingConfigService,
    @Optional() private readonly locationBroadcaster?: RealtimeLocationBroadcaster,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV !== 'test') {
      this.timer = setInterval(() => {
        if (this.sweepInFlight) {
          return;
        }
        this.sweepInFlight = true;
        void this.evaluateStaleness()
          .catch((err) => {
            this.logger.error(`Staleness sweep failed: ${err instanceof Error ? err.message : 'Unknown'}`);
          })
          .finally(() => {
            this.sweepInFlight = false;
          });
      }, STALENESS_SWEEP_INTERVAL_MS);
    }
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * Transitions bounded batches of FRESH captain_current_locations rows to STALE
   * when (now - received_at) > configured staleThresholdSeconds.
   * Uses FOR UPDATE SKIP LOCKED so multiple API instances never contend or double-update.
   * Boundary rule: strictly greater than threshold (`received_at < now - threshold`).
   * Does NOT modify captain_profiles.availability or user sessions.
   */
  async evaluateStaleness(
    now: Date = new Date(),
    batchSize: number = STALENESS_DEFAULT_BATCH_SIZE,
  ): Promise<StalenessSweepResult> {
    const safeBatchSize = Math.max(1, Math.min(1000, Math.floor(batchSize)));
    const { staleThresholdSeconds } = await this.configService.getConfig();
    const updatedRows = await this.prisma.$queryRaw<
      Array<{
        order_type: string;
        order_id: string;
        captured_at: Date;
        received_at: Date;
        stale_since: Date;
      }>
    >`
      WITH stale_candidates AS (
        SELECT "captain_id"
        FROM "captain_current_locations"
        WHERE "freshness_status" = 'FRESH'::"LocationFreshnessStatus"
          AND "received_at" < ${now}::timestamptz - (${staleThresholdSeconds}::int * INTERVAL '1 second')
        ORDER BY "received_at" ASC
        LIMIT ${safeBatchSize}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE "captain_current_locations" c
      SET
        "freshness_status" = 'STALE'::"LocationFreshnessStatus",
        "stale_since" = ${now}::timestamptz,
        "updated_at" = ${now}::timestamptz
      FROM stale_candidates s
      WHERE c."captain_id" = s."captain_id"
        AND c."freshness_status" = 'FRESH'::"LocationFreshnessStatus"
        AND c."received_at" < ${now}::timestamptz - (${staleThresholdSeconds}::int * INTERVAL '1 second')
      RETURNING
        c."order_type"::text,
        c."order_id"::text,
        c."captured_at",
        c."received_at",
        c."stale_since"
    `;

    const transitionedCount = updatedRows.length;
    if (transitionedCount > 0 && this.locationBroadcaster) {
      for (const row of updatedRows) {
        await this.locationBroadcaster.broadcastLocationStale({
          orderType: row.order_type as OrderType,
          orderId: row.order_id,
          staleSince: row.stale_since,
          lastCapturedAt: row.captured_at,
          lastReceivedAt: row.received_at,
        });
      }
    }
    if (transitionedCount > 0) {
      this.logger.log(
        JSON.stringify({
          event: 'location_staleness_sweep',
          transitionedCount,
          staleThresholdSeconds,
        }),
      );
    }

    return {
      transitionedCount,
      evaluatedAt: now.toISOString(),
      staleThresholdSeconds,
    };
  }

  /**
   * Deterministic boundary evaluation: strictly greater than threshold -> STALE;
   * exactly at boundary (`elapsedMs === thresholdMs`) remains FRESH.
   */
  computeEffectiveFreshness(
    row: { freshnessStatus: LocationFreshnessStatus; receivedAt: Date; staleSince: Date | null },
    staleThresholdSeconds: number,
    now: Date = new Date(),
  ): { freshness: LocationFreshnessStatus; staleSince: string | null } {
    if (row.freshnessStatus === LocationFreshnessStatus.UNAVAILABLE) {
      return {
        freshness: LocationFreshnessStatus.UNAVAILABLE,
        staleSince: row.staleSince ? row.staleSince.toISOString() : null,
      };
    }

    const elapsedMs = now.getTime() - row.receivedAt.getTime();
    const thresholdMs = staleThresholdSeconds * 1000;
    if (elapsedMs > thresholdMs || row.freshnessStatus === LocationFreshnessStatus.STALE) {
      const effectiveStaleSince =
        row.staleSince ?? new Date(row.receivedAt.getTime() + thresholdMs);
      return {
        freshness: LocationFreshnessStatus.STALE,
        staleSince: effectiveStaleSince.toISOString(),
      };
    }

    return {
      freshness: LocationFreshnessStatus.FRESH,
      staleSince: null,
    };
  }
}
