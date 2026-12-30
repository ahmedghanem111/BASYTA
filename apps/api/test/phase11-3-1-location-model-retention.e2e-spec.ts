process.env.NODE_ENV = 'test';
process.env.API_PORT = '4100';
process.env.DATABASE_URL = 'postgresql://basyta_dev:basyta_local_dev_password_2026@127.0.0.1:5435/basyta_dev?schema=public';
process.env.CORS_ORIGINS = 'http://localhost:5180';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-min-16-chars';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-min-16-chars';
process.env.OTP_HMAC_SECRET_CURRENT = 'test-hmac-secret-minimum-32-characters';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { CaptainApprovalStatus, UserRole, VehicleType } from '@prisma/client';
import { randomUUID } from 'crypto';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { AppModule } = require('../src/app.module') as typeof import('../src/app.module');
import { LocationRetentionService } from '../src/modules/tracking/location-retention.service';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Phase 11.3.1 Location Model, PostGIS Constraints & 90-Day Retention (basyta_dev)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let retentionService: LocationRetentionService;

  let captainId: string;
  const runId = Date.now();
  const captainPhone = `+201055${String(runId).slice(-6)}`;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();

    prisma = app.get(PrismaService);
    retentionService = app.get(LocationRetentionService);

    const user = await prisma.user.create({
      data: {
        phone: captainPhone,
        role: UserRole.CAPTAIN,
      },
    });
    captainId = user.id;
    await prisma.captainProfile.create({
      data: {
        userId: captainId,
        fullName: 'Phase 11.3.1 Captain',
        vehicleType: VehicleType.MOTORCYCLE,
        approvalStatus: CaptainApprovalStatus.APPROVED,
      },
    });
  });

  afterAll(async () => {
    if (captainId) {
      await prisma.locationUpdate.deleteMany({ where: { captainId } });
      await prisma.captainCurrentLocation.deleteMany({ where: { captainId } });
      await prisma.captainProfile.deleteMany({ where: { userId: captainId } });
      await prisma.user.deleteMany({ where: { id: captainId } });
    }
    await app.close();
  });

  it('enforces PostGIS SRID 4326, coordinate bounds, GIST indexes, Option A idempotency, BIGINT sequences, and current projection uniqueness', async () => {
    const order1 = randomUUID();
    const order2 = randomUUID();
    const session1 = randomUUID();
    const session2 = randomUUID();

    // 1. Valid EPSG:4326 point insertion
    await prisma.$executeRaw`
      INSERT INTO "location_updates" (
        "captain_id", "order_type", "order_id", "tracking_session_id", "location_sequence",
        "latitude", "longitude", "geom", "accuracy_meters", "captured_at"
      ) VALUES (
        ${captainId}::uuid, 'RIDE'::"OrderType", ${order1}::uuid, ${session1}::uuid, 1,
        30.6512345, 31.1512345, ST_SetSRID(ST_MakePoint(31.1512345, 30.6512345), 4326), 12.5, CURRENT_TIMESTAMP
      )
    `;

    // 2. Invalid SRID rejection (3857 instead of 4326)
    await expect(
      prisma.$executeRaw`
        INSERT INTO "location_updates" (
          "captain_id", "order_type", "order_id", "tracking_session_id", "location_sequence",
          "latitude", "longitude", "geom", "accuracy_meters", "captured_at"
        ) VALUES (
          ${captainId}::uuid, 'RIDE'::"OrderType", ${order1}::uuid, ${session1}::uuid, 2,
          30.6512345, 31.1512345, ST_SetSRID(ST_MakePoint(31.1512345, 30.6512345), 3857), 12.5, CURRENT_TIMESTAMP
        )
      `,
    ).rejects.toThrow();

    // 3. Invalid coordinate bounds rejection (latitude = 95)
    await expect(
      prisma.$executeRaw`
        INSERT INTO "location_updates" (
          "captain_id", "order_type", "order_id", "tracking_session_id", "location_sequence",
          "latitude", "longitude", "geom", "accuracy_meters", "captured_at"
        ) VALUES (
          ${captainId}::uuid, 'RIDE'::"OrderType", ${order1}::uuid, ${session1}::uuid, 3,
          95.0000000, 31.1512345, ST_SetSRID(ST_MakePoint(31.1512345, 95.0), 4326), 12.5, CURRENT_TIMESTAMP
        )
      `,
    ).rejects.toThrow();

    // 3b. Mismatched latitude/longitude vs geom rejection on location_updates
    await expect(
      prisma.$executeRaw`
        INSERT INTO "location_updates" (
          "captain_id", "order_type", "order_id", "tracking_session_id", "location_sequence",
          "latitude", "longitude", "geom", "accuracy_meters", "captured_at"
        ) VALUES (
          ${captainId}::uuid, 'RIDE'::"OrderType", ${order1}::uuid, ${session1}::uuid, 4,
          30.6512345, 31.1512345, ST_SetSRID(ST_MakePoint(31.2500000, 30.7500000), 4326), 12.5, CURRENT_TIMESTAMP
        )
      `,
    ).rejects.toThrow();

    // 4. GIST index existence check in pg_indexes
    const gistIndexes = await prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT "indexname"
      FROM pg_indexes
      WHERE "tablename" IN ('location_updates', 'captain_current_locations')
        AND "indexdef" ILIKE '%USING gist%'
    `;
    expect(gistIndexes.map((i) => i.indexname).sort()).toEqual([
      'captain_current_locations_geom_gist_idx',
      'location_updates_geom_gist_idx',
    ]);

    // 5. Idempotency uniqueness: duplicate (captain, orderType, orderId, trackingSessionId, locationSequence) rejected
    await expect(
      prisma.$executeRaw`
        INSERT INTO "location_updates" (
          "captain_id", "order_type", "order_id", "tracking_session_id", "location_sequence",
          "latitude", "longitude", "geom", "accuracy_meters", "captured_at"
        ) VALUES (
          ${captainId}::uuid, 'RIDE'::"OrderType", ${order1}::uuid, ${session1}::uuid, 1,
          30.6512345, 31.1512345, ST_SetSRID(ST_MakePoint(31.1512345, 30.6512345), 4326), 10.0, CURRENT_TIMESTAMP
        )
      `,
    ).rejects.toThrow();

    // 6. Different tracking session accepted with same sequence=1
    await prisma.$executeRaw`
      INSERT INTO "location_updates" (
        "captain_id", "order_type", "order_id", "tracking_session_id", "location_sequence",
        "latitude", "longitude", "geom", "accuracy_meters", "captured_at"
      ) VALUES (
        ${captainId}::uuid, 'RIDE'::"OrderType", ${order1}::uuid, ${session2}::uuid, 1,
        30.6520000, 31.1520000, ST_SetSRID(ST_MakePoint(31.1520000, 30.6520000), 4326), 10.0, CURRENT_TIMESTAMP
      )
    `;

    // 7. Different order accepted with same trackingSessionId & sequence=1
    await prisma.$executeRaw`
      INSERT INTO "location_updates" (
        "captain_id", "order_type", "order_id", "tracking_session_id", "location_sequence",
        "latitude", "longitude", "geom", "accuracy_meters", "captured_at"
      ) VALUES (
        ${captainId}::uuid, 'RIDE'::"OrderType", ${order2}::uuid, ${session1}::uuid, 1,
        30.6530000, 31.1530000, ST_SetSRID(ST_MakePoint(31.1530000, 30.6530000), 4326), 10.0, CURRENT_TIMESTAMP
      )
    `;

    // 8. BIGINT sequence correctness beyond JS Number.MAX_SAFE_INTEGER (9007199254740991)
    const bigSeq = BigInt('9007199254740995');
    await prisma.$executeRaw`
      INSERT INTO "location_updates" (
        "captain_id", "order_type", "order_id", "tracking_session_id", "location_sequence",
        "latitude", "longitude", "geom", "accuracy_meters", "captured_at"
      ) VALUES (
        ${captainId}::uuid, 'RIDE'::"OrderType", ${order1}::uuid, ${session1}::uuid, ${bigSeq},
        30.6540000, 31.1540000, ST_SetSRID(ST_MakePoint(31.1540000, 30.6540000), 4326), 10.0, CURRENT_TIMESTAMP
      )
    `;
    const storedBig = await prisma.locationUpdate.findFirstOrThrow({
      where: { captainId, orderId: order1, trackingSessionId: session1, locationSequence: bigSeq },
    });
    expect(storedBig.locationSequence).toBe(bigSeq);

    // 9. captain_current_locations uniqueness & coord-geom consistency
    await expect(
      prisma.$executeRaw`
        INSERT INTO "captain_current_locations" (
          "captain_id", "order_type", "order_id", "tracking_session_id", "location_sequence",
          "latitude", "longitude", "geom", "accuracy_meters", "captured_at", "updated_at"
        ) VALUES (
          ${captainId}::uuid, 'RIDE'::"OrderType", ${order1}::uuid, ${session1}::uuid, ${bigSeq},
          30.6540000, 31.1540000, ST_SetSRID(ST_MakePoint(31.2540000, 30.7540000), 4326), 10.0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
        )
      `,
    ).rejects.toThrow();

    await prisma.$executeRaw`
      INSERT INTO "captain_current_locations" (
        "captain_id", "order_type", "order_id", "tracking_session_id", "location_sequence",
        "latitude", "longitude", "geom", "accuracy_meters", "captured_at", "updated_at"
      ) VALUES (
        ${captainId}::uuid, 'RIDE'::"OrderType", ${order1}::uuid, ${session1}::uuid, ${bigSeq},
        30.6540000, 31.1540000, ST_SetSRID(ST_MakePoint(31.1540000, 30.6540000), 4326), 10.0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
      )
    `;
    await expect(
      prisma.$executeRaw`
        INSERT INTO "captain_current_locations" (
          "captain_id", "order_type", "order_id", "tracking_session_id", "location_sequence",
          "latitude", "longitude", "geom", "accuracy_meters", "captured_at", "updated_at"
        ) VALUES (
          ${captainId}::uuid, 'RIDE'::"OrderType", ${order2}::uuid, ${session2}::uuid, 1,
          30.6550000, 31.1550000, ST_SetSRID(ST_MakePoint(31.1550000, 30.6550000), 4326), 10.0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
        )
      `,
    ).rejects.toThrow();

    await prisma.captainCurrentLocation.deleteMany({ where: { captainId } });
    await prisma.locationUpdate.deleteMany({ where: { captainId } });
  });

  it('enforces 90-day received_at retention, boundary, bounded batches, lock-timeout retry, and preserves historical outbox rows', async () => {
    const orphanedBefore = await prisma.outboxEvent.count({
      where: { sequence: null, status: 'FAILED' },
    });

    const orderId = randomUUID();
    const sessionId = randomUUID();

    // Insert test rows:
    // seq 1,2,3: 91 days old (expired)
    // seq 4: 90 days + 5 seconds old (expired)
    // seq 5: 89 days + 23 hours + 55 minutes old (NOT expired — boundary)
    // seq 6: 120-day-old captured_at, but 1-day-old received_at (NOT expired — retention uses received_at!)
    await prisma.$executeRaw`
      INSERT INTO "location_updates" (
        "captain_id", "order_type", "order_id", "tracking_session_id", "location_sequence",
        "latitude", "longitude", "geom", "accuracy_meters", "captured_at", "received_at"
      ) VALUES
        (${captainId}::uuid, 'DELIVERY'::"OrderType", ${orderId}::uuid, ${sessionId}::uuid, 1, 30.65, 31.15, ST_SetSRID(ST_MakePoint(31.15, 30.65), 4326), 10, CURRENT_TIMESTAMP - INTERVAL '91 days', CURRENT_TIMESTAMP - INTERVAL '91 days'),
        (${captainId}::uuid, 'DELIVERY'::"OrderType", ${orderId}::uuid, ${sessionId}::uuid, 2, 30.65, 31.15, ST_SetSRID(ST_MakePoint(31.15, 30.65), 4326), 10, CURRENT_TIMESTAMP - INTERVAL '91 days', CURRENT_TIMESTAMP - INTERVAL '91 days'),
        (${captainId}::uuid, 'DELIVERY'::"OrderType", ${orderId}::uuid, ${sessionId}::uuid, 3, 30.65, 31.15, ST_SetSRID(ST_MakePoint(31.15, 30.65), 4326), 10, CURRENT_TIMESTAMP - INTERVAL '91 days', CURRENT_TIMESTAMP - INTERVAL '91 days'),
        (${captainId}::uuid, 'DELIVERY'::"OrderType", ${orderId}::uuid, ${sessionId}::uuid, 4, 30.65, 31.15, ST_SetSRID(ST_MakePoint(31.15, 30.65), 4326), 10, CURRENT_TIMESTAMP - INTERVAL '90 days', CURRENT_TIMESTAMP - INTERVAL '90 days 5 seconds'),
        (${captainId}::uuid, 'DELIVERY'::"OrderType", ${orderId}::uuid, ${sessionId}::uuid, 5, 30.65, 31.15, ST_SetSRID(ST_MakePoint(31.15, 30.65), 4326), 10, CURRENT_TIMESTAMP - INTERVAL '89 days', CURRENT_TIMESTAMP - INTERVAL '89 days 23 hours 55 minutes'),
        (${captainId}::uuid, 'DELIVERY'::"OrderType", ${orderId}::uuid, ${sessionId}::uuid, 6, 30.65, 31.15, ST_SetSRID(ST_MakePoint(31.15, 30.65), 4326), 10, CURRENT_TIMESTAMP - INTERVAL '120 days', CURRENT_TIMESTAMP - INTERVAL '1 day')
    `;

    // 10, 11, 12. Bounded deletion (batchSize=2) deletes all 4 expired rows across 3 batches, preserving seq 5 & 6
    const purgeRes = await retentionService.purgeExpiredLocationUpdates({
      retentionDays: 90,
      batchSize: 2,
      lockTimeoutMs: 2000,
    });
    expect(purgeRes.deletedCount).toBe(4);
    expect(purgeRes.batches).toBe(3);

    const remaining = await prisma.locationUpdate.findMany({
      where: { captainId, orderId },
      orderBy: { locationSequence: 'asc' },
    });
    expect(remaining.map((r) => Number(r.locationSequence))).toEqual([5, 6]);

    // 13. Retry after lock timeout: insert an expired row, hold FOR UPDATE lock briefly, verify retry succeeds
    await prisma.$executeRaw`
      INSERT INTO "location_updates" (
        "captain_id", "order_type", "order_id", "tracking_session_id", "location_sequence",
        "latitude", "longitude", "geom", "accuracy_meters", "captured_at", "received_at"
      ) VALUES (
        ${captainId}::uuid, 'DELIVERY'::"OrderType", ${orderId}::uuid, ${sessionId}::uuid, 7,
        30.65, 31.15, ST_SetSRID(ST_MakePoint(31.15, 30.65), 4326), 10,
        CURRENT_TIMESTAMP - INTERVAL '95 days', CURRENT_TIMESTAMP - INTERVAL '95 days'
      )
    `;

    let signalLocked!: () => void;
    const locked = new Promise<void>((r) => {
      signalLocked = r;
    });
    let releaseLock!: () => void;
    const canRelease = new Promise<void>((r) => {
      releaseLock = r;
    });

    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "id" FROM "location_updates"
        WHERE "captain_id" = ${captainId}::uuid AND "location_sequence" = 7
        FOR UPDATE
      `;
      signalLocked();
      await canRelease;
    });

    await locked;
    const purgePromise = retentionService.purgeExpiredLocationUpdates({
      retentionDays: 90,
      batchSize: 10,
      lockTimeoutMs: 120,
      maxRetries: 5,
    });
    // Release lock after 180ms so first 120ms lock_timeout triggers retry, and retry succeeds
    setTimeout(() => releaseLock(), 180);
    const [retryRes] = await Promise.all([purgePromise, holder]);
    expect(retryRes.deletedCount).toBe(1);
    expect(retryRes.retries).toBeGreaterThanOrEqual(1);

    // 14. Existing 12 historical orphaned FAILED outbox rows remain untouched
    const orphanedAfter = await prisma.outboxEvent.count({
      where: { sequence: null, status: 'FAILED' },
    });
    expect(orphanedAfter).toBe(orphanedBefore);

    await prisma.locationUpdate.deleteMany({ where: { captainId } });
  });

  it('deletes > 10,000 expired rows in <= 10,000-row batches, leaves < 90d rows untouched, and is idempotent on rerun', async () => {
    const orderId = randomUUID();
    const sessionId = randomUUID();

    // Insert 10,500 expired rows (95 days old) and 50 non-expired rows (10 days old)
    await prisma.$executeRaw`
      INSERT INTO "location_updates" (
        "captain_id", "order_type", "order_id", "tracking_session_id", "location_sequence",
        "latitude", "longitude", "geom", "accuracy_meters", "captured_at", "received_at"
      )
      SELECT
        ${captainId}::uuid, 'RIDE'::"OrderType", ${orderId}::uuid, ${sessionId}::uuid, gs,
        30.6500000, 31.1500000, ST_SetSRID(ST_MakePoint(31.1500000, 30.6500000), 4326), 10.0,
        CURRENT_TIMESTAMP - INTERVAL '95 days', CURRENT_TIMESTAMP - INTERVAL '95 days'
      FROM generate_series(1, 10500) AS gs
    `;
    await prisma.$executeRaw`
      INSERT INTO "location_updates" (
        "captain_id", "order_type", "order_id", "tracking_session_id", "location_sequence",
        "latitude", "longitude", "geom", "accuracy_meters", "captured_at", "received_at"
      )
      SELECT
        ${captainId}::uuid, 'RIDE'::"OrderType", ${orderId}::uuid, ${sessionId}::uuid, gs,
        30.6500000, 31.1500000, ST_SetSRID(ST_MakePoint(31.1500000, 30.6500000), 4326), 10.0,
        CURRENT_TIMESTAMP - INTERVAL '10 days', CURRENT_TIMESTAMP - INTERVAL '10 days'
      FROM generate_series(10501, 10550) AS gs
    `;

    // Default batchSize = 10,000 -> must take 2 batches (10,000 + 500)
    const res = await retentionService.purgeExpiredLocationUpdates({ retentionDays: 90 });
    expect(res.deletedCount).toBe(10_500);
    expect(res.batches).toBe(2);

    const remainingCount = await prisma.locationUpdate.count({ where: { captainId, orderId } });
    expect(remainingCount).toBe(50);

    // Idempotent rerun deletes 0 rows in 1 batch
    const rerun = await retentionService.purgeExpiredLocationUpdates({ retentionDays: 90 });
    expect(rerun.deletedCount).toBe(0);
    expect(rerun.batches).toBe(1);

    await prisma.locationUpdate.deleteMany({ where: { captainId } });
  }, 20_000);
});
