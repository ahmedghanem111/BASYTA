import { LocationFreshnessStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  MAX_LOCATION_BUFFERED_AGE_SECONDS,
  TRACKING_DEFAULTS,
  TrackingConfigService,
} from './tracking-config.service';
import { TrackingStalenessService } from './tracking-staleness.service';

describe('TrackingConfigService & TrackingStalenessService (Unit)', () => {
  it('fails safely to approved defaults when platform_settings are missing or invalid', async () => {
    const mockPrisma = {
      platformSetting: {
        findMany: jest.fn().mockResolvedValue([
          { key: 'location_stale_threshold_seconds', valueJson: -5 },
          { key: 'location_max_accuracy_meters', valueJson: 'not-a-number' },
        ]),
      },
    } as unknown as PrismaService;

    const cfg = new TrackingConfigService(mockPrisma);
    const res = await cfg.getConfig();
    expect(res).toEqual(TRACKING_DEFAULTS);
  });

  it('evaluates exact-at-boundary freshness deterministically (<= threshold FRESH, > threshold STALE)', () => {
    const mockPrisma = {} as unknown as PrismaService;
    const mockCfg = {} as unknown as TrackingConfigService;
    const svc = new TrackingStalenessService(mockPrisma, mockCfg);

    const receivedAt = new Date('2026-12-23T10:00:00.000Z');
    const atExactBoundary = new Date('2026-12-23T10:00:45.000Z');
    const pastBoundary = new Date('2026-12-23T10:00:45.001Z');

    expect(
      svc.computeEffectiveFreshness(
        { freshnessStatus: LocationFreshnessStatus.FRESH, receivedAt, staleSince: null },
        45,
        atExactBoundary,
      ).freshness,
    ).toBe(LocationFreshnessStatus.FRESH);

    expect(
      svc.computeEffectiveFreshness(
        { freshnessStatus: LocationFreshnessStatus.FRESH, receivedAt, staleSince: null },
        45,
        pastBoundary,
      ).freshness,
    ).toBe(LocationFreshnessStatus.STALE);
  });

  it('never allows location_max_buffered_age_seconds to exceed 1800 seconds (caps 1801 and 86400)', async () => {
    for (const rawValue of [1801, 86400, 0, -10, '1801', null]) {
      const mockPrisma = {
        platformSetting: {
          findMany: jest.fn().mockResolvedValue([
            { key: 'location_max_buffered_age_seconds', valueJson: rawValue },
          ]),
        },
      } as unknown as PrismaService;
      const cfg = new TrackingConfigService(mockPrisma);
      const res = await cfg.getConfig();
      expect(res.maxBufferedAgeSeconds).toBe(MAX_LOCATION_BUFFERED_AGE_SECONDS);
      expect(res.maxBufferedAgeSeconds).toBe(1800);
    }

    // Valid <= 1800 values (e.g. 900 or 1800) are respected
    for (const validValue of [900, 1800]) {
      const mockPrisma = {
        platformSetting: {
          findMany: jest.fn().mockResolvedValue([
            { key: 'location_max_buffered_age_seconds', valueJson: validValue },
          ]),
        },
      } as unknown as PrismaService;
      const cfg = new TrackingConfigService(mockPrisma);
      const res = await cfg.getConfig();
      expect(res.maxBufferedAgeSeconds).toBe(validValue);
    }
  });
});
