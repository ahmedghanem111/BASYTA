import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

export interface TrackingConfig {
  staleThresholdSeconds: number;
  maxAccuracyMeters: number;
  maxBufferedAgeSeconds: number;
}

export const MAX_LOCATION_BUFFERED_AGE_SECONDS = 1800;

export const TRACKING_DEFAULTS: TrackingConfig = {
  staleThresholdSeconds: 45,
  maxAccuracyMeters: 75,
  maxBufferedAgeSeconds: MAX_LOCATION_BUFFERED_AGE_SECONDS,
};

function parseBoundedInt(raw: unknown, fallback: number, min: number, max: number): { value: number; invalid: boolean } {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < min || n > max) {
    return { value: fallback, invalid: true };
  }
  return { value: n, invalid: false };
}

@Injectable()
export class TrackingConfigService {
  private readonly logger = new Logger(TrackingConfigService.name);

  constructor(private readonly prisma: PrismaService) {}

  async getConfig(): Promise<TrackingConfig> {
    const rows = await this.prisma.platformSetting.findMany({
      where: {
        key: {
          in: [
            'location_stale_threshold_seconds',
            'location_max_accuracy_meters',
            'location_max_buffered_age_seconds',
          ],
        },
      },
    });
    const map = new Map(rows.map((r) => [r.key, r.valueJson]));

    const stale = parseBoundedInt(
      map.get('location_stale_threshold_seconds'),
      TRACKING_DEFAULTS.staleThresholdSeconds,
      10,
      3600,
    );
    const acc = parseBoundedInt(
      map.get('location_max_accuracy_meters'),
      TRACKING_DEFAULTS.maxAccuracyMeters,
      5,
      500,
    );
    const age = parseBoundedInt(
      map.get('location_max_buffered_age_seconds'),
      TRACKING_DEFAULTS.maxBufferedAgeSeconds,
      60,
      MAX_LOCATION_BUFFERED_AGE_SECONDS,
    );

    if (stale.invalid || acc.invalid || age.invalid) {
      this.logger.warn(
        JSON.stringify({
          event: 'tracking_config_fallback_applied',
          staleFallback: stale.invalid,
          accuracyFallback: acc.invalid,
          bufferedAgeFallback: age.invalid,
        }),
      );
    }

    return {
      staleThresholdSeconds: stale.value,
      maxAccuracyMeters: acc.value,
      maxBufferedAgeSeconds: age.value,
    };
  }
}
