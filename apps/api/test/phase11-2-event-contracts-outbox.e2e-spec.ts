process.env.NODE_ENV = 'test';
process.env.API_PORT = '4100';
process.env.DATABASE_URL = 'postgresql://basyta_dev:basyta_local_dev_password_2026@127.0.0.1:5435/basyta_dev?schema=public';
process.env.CORS_ORIGINS = 'http://localhost:5180';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-min-16-chars';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-min-16-chars';
process.env.OTP_HMAC_SECRET_CURRENT = 'test-hmac-secret-minimum-32-characters';

import { INestApplication, ValidationPipe, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  CaptainApprovalStatus,
  CaptainAvailability,
  OrderType,
  OutboxStatus,
  UserRole,
  VehicleType,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import { io, Socket } from 'socket.io-client';
import request from 'supertest';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { AppModule } = require('../src/app.module') as typeof import('../src/app.module');
import { hashPasswordScrypt } from '../src/common/crypto/crypto.util';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { RateLimitGuard } from '../src/common/guards/rate-limit.guard';
import { MockSmsProvider, SMS_PROVIDER } from '../src/modules/auth/providers/sms.provider';
import {
  acquireAggregateAdvisoryLock,
  assertOutboxSequenceCompatible,
  getMonotonicLegacyCreatedAt,
} from '../src/modules/orders/events/outbox-sequence-guard.util';
import { OutboxWorkerService } from '../src/modules/orders/events/outbox-worker.service';
import { ConnectionRegistryService } from '../src/modules/realtime/connection-registry.service';
import { RealtimeOutboxPublisher } from '../src/modules/realtime/realtime-outbox.publisher';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Phase 11.2 Event Contracts, Per-Order Sequence, HoL Blocking & Recovery (basyta_dev)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let smsProvider: MockSmsProvider;
  let rateLimitGuard: RateLimitGuard;
  let outboxWorker: OutboxWorkerService;
  let realtimePublisher: RealtimeOutboxPublisher;
  let registry: ConnectionRegistryService;
  let baseUrl: string;

  const runId = Date.now().toString().slice(-6);
  const cust1Phone = `+201811${runId}`;
  const cust2Phone = `+201822${runId}`;
  const capPhone = `+201833${runId}`;
  const adminEmail = `p112_adm_${runId}@basyta.test`;
  const supportEmail = `p112_sup_${runId}@basyta.test`;
  const adminPass = 'AdminStrong#Password2026';

  let adminToken = '';
  let supportToken = '';
  let cust1Token = '';
  let cust2Token = '';
  let capToken = '';
  let adminId = '';
  let supportId = '';
  let cust1Id = '';
  let cust2Id = '';
  let capId = '';
  let areaId = '';
  let zoneId = '';
  let destPointId = '';
  let rideRouteId = '';

  async function otpLogin(phone: string, role: 'CUSTOMER' | 'CAPTAIN') {
    rateLimitGuard.resetAll();
    await request(app.getHttpServer()).post('/api/v1/auth/otp/request').send({ phone, role }).expect(200);
    const otp = smsProvider.getLastOtpForTesting(phone)!;
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/otp/verify')
      .send({ phone, otp, role })
      .expect(200);
    return { token: res.body.accessToken as string, userId: res.body.user.id as string };
  }

  function connectSocket(token: string): Promise<Socket> {
    return new Promise((resolve, reject) => {
      const s = io(`${baseUrl}/realtime`, {
        transports: ['websocket'],
        forceNew: true,
        reconnection: false,
        auth: { token },
      });
      s.on('realtime:connected', () => resolve(s));
      s.on('realtime:error', (err) => reject(new Error(JSON.stringify(err))));
      setTimeout(() => reject(new Error('SOCKET_TIMEOUT')), 4000);
    });
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.listen(0);
    const addr = app.getHttpServer().address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;

    prisma = app.get(PrismaService);
    smsProvider = app.get(SMS_PROVIDER);
    rateLimitGuard = app.get(RateLimitGuard);
    outboxWorker = app.get(OutboxWorkerService);
    realtimePublisher = app.get(RealtimeOutboxPublisher);
    registry = app.get(ConnectionRegistryService);

    const passwordHash = await hashPasswordScrypt(adminPass);
    const superRole = await prisma.adminRole.findUniqueOrThrow({ where: { code: 'SUPER_ADMIN' } });
    const supportRole = await prisma.adminRole.findUniqueOrThrow({ where: { code: 'SUPPORT_AGENT' } });

    const [adm, sup] = await Promise.all([
      prisma.user.create({ data: { email: adminEmail, passwordHash, role: UserRole.ADMIN, adminRoleId: superRole.id } }),
      prisma.user.create({ data: { email: supportEmail, passwordHash, role: UserRole.ADMIN, adminRoleId: supportRole.id } }),
    ]);
    adminId = adm.id;
    supportId = sup.id;

    adminToken = (
      await request(app.getHttpServer()).post('/api/v1/auth/admin/login').send({ email: adminEmail, password: adminPass }).expect(200)
    ).body.accessToken;
    supportToken = (
      await request(app.getHttpServer()).post('/api/v1/auth/admin/login').send({ email: supportEmail, password: adminPass }).expect(200)
    ).body.accessToken;

    const c1 = await otpLogin(cust1Phone, 'CUSTOMER');
    cust1Token = c1.token;
    cust1Id = c1.userId;

    const c2 = await otpLogin(cust2Phone, 'CUSTOMER');
    cust2Token = c2.token;
    cust2Id = c2.userId;

    const cap = await otpLogin(capPhone, 'CAPTAIN');
    capToken = cap.token;
    capId = cap.userId;

    await request(app.getHttpServer())
      .post('/api/v1/captains/apply')
      .set('Authorization', `Bearer ${capToken}`)
      .send({ fullName: 'Cap P11.2', vehicleType: VehicleType.MOTORCYCLE })
      .expect(201);
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/captains/${capId}/decision`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ approvalStatus: CaptainApprovalStatus.APPROVED })
      .expect(200);
    await request(app.getHttpServer())
      .patch('/api/v1/captains/me/availability')
      .set('Authorization', `Bearer ${capToken}`)
      .send({ availability: CaptainAvailability.AVAILABLE })
      .expect(200);

    areaId = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/areas')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ nameAr: 'منطقة ١١.٢', nameEn: 'Area 11.2', centerLat: 30.65, centerLng: 31.15 })
        .expect(201)
    ).body.id;
    zoneId = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/zones')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          areaId,
          nameAr: 'نطاق ١١.٢',
          nameEn: 'Zone 11.2',
          priority: 10,
          boundaryGeoJson: {
            type: 'Polygon',
            coordinates: [[[31.10, 30.60], [31.20, 30.60], [31.20, 30.70], [31.10, 30.70], [31.10, 30.60]]],
          },
        })
        .expect(201)
    ).body.id;
    destPointId = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/destinations')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ areaId, zoneId, nameAr: 'نقطة ١١.٢', nameEn: 'Point 11.2', lat: 30.66, lng: 31.16 })
        .expect(201)
    ).body.id;
    rideRouteId = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/routes')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ areaId, originZoneId: zoneId, destinationPointId: destPointId, serviceType: OrderType.RIDE, fareAmount: 45.0 })
        .expect(201)
    ).body.id;

    // Ensure no leftover PENDING/PROCESSING outbox rows from earlier suites block claimDueEvents
    await prisma.outboxEvent.updateMany({
      where: { status: { in: [OutboxStatus.PENDING, OutboxStatus.PROCESSING] } },
      data: { status: OutboxStatus.ABANDONED },
    });
  });

  afterAll(async () => {
    await prisma.outboxEvent.updateMany({
      where: { status: { in: [OutboxStatus.PENDING, OutboxStatus.PROCESSING] } },
      data: { status: OutboxStatus.ABANDONED },
    });
    const userIds = [adminId, supportId, cust1Id, cust2Id, capId].filter(Boolean);
    if (capId) await prisma.captainActiveAssignment.deleteMany({ where: { captainId: capId } });
    if (cust1Id || cust2Id) {
      await prisma.rideOrder.deleteMany({ where: { customerId: { in: [cust1Id, cust2Id].filter(Boolean) } } });
    }
    if (rideRouteId) await prisma.route.deleteMany({ where: { id: rideRouteId } });
    if (destPointId) await prisma.servicePoint.deleteMany({ where: { id: destPointId } });
    if (zoneId) await prisma.serviceZone.deleteMany({ where: { id: zoneId } });
    if (areaId) await prisma.serviceArea.deleteMany({ where: { id: areaId } });
    await prisma.otpChallenge.deleteMany({ where: { phone: { in: [cust1Phone, cust2Phone, capPhone] } } });
    if (userIds.length > 0) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('closes Phase 11.1 Warning A: immediate socket disconnection when Admin suspends a connected user', async () => {
    const c2Sock = await connectSocket(cust2Token);
    expect(registry.getActiveCount(cust2Id)).toBe(1);

    const disconnectedPromise = new Promise<void>((resolve) => {
      c2Sock.on('disconnect', () => resolve());
    });

    await request(app.getHttpServer())
      .patch(`/api/v1/admin/customers/${cust2Id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'SUSPENDED' })
      .expect(200);

    await disconnectedPromise;
    expect(registry.getActiveCount(cust2Id)).toBe(0);

    // Re-activate cust2 for remaining tests
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/customers/${cust2Id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'ACTIVE' })
      .expect(200);
    const reAuth = await otpLogin(cust2Phone, 'CUSTOMER');
    cust2Token = reAuth.token;
  });

  it('generates atomic per-order sequence, rolls back cleanly, enforces partial unique index, and broadcasts Socket.IO envelopes', async () => {
    const custSock = await connectSocket(cust1Token);

    const ride = (
      await request(app.getHttpServer())
        .post('/api/v1/orders/rides')
        .set('Authorization', `Bearer ${cust1Token}`)
        .send({ pickupLat: 30.65, pickupLng: 31.15, destinationPointId: destPointId })
        .expect(201)
    ).body;

    await custSock.emitWithAck('join_order', { orderType: OrderType.RIDE, orderId: ride.id });

    // Listen for live order.status_changed event
    const receivedEvents: Array<{ eventName: string; sequence?: number; version: string }> = [];
    custSock.on('order.status_changed', (env) => receivedEvents.push(env));

    await request(app.getHttpServer())
      .post(`/api/v1/captain/orders/offers/RIDE/${ride.id}/accept`)
      .set('Authorization', `Bearer ${capToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/api/v1/captain/orders/rides/${ride.id}/status`)
      .set('Authorization', `Bearer ${capToken}`)
      .send({ status: 'CAPTAIN_ARRIVING' })
      .expect(200);

    const outboxRows = await prisma.outboxEvent.findMany({
      where: { aggregateId: ride.id },
      orderBy: { sequence: 'asc' },
    });
    expect(outboxRows.length).toBeGreaterThanOrEqual(2);
    expect(outboxRows.map((r) => r.sequence)).toEqual(outboxRows.map((_, i) => i + 1));

    // Partial unique index rejects duplicate (aggregateType, aggregateId, sequence)
    await expect(
      prisma.outboxEvent.create({
        data: {
          eventType: 'OrderStatusChanged',
          aggregateType: OrderType.RIDE,
          aggregateId: ride.id,
          sequence: 1,
          payload: {},
        },
      }),
    ).rejects.toThrow();

    // Process outbox -> broadcasts over Socket.IO & records REALTIME_SOCKET in outbox_consumer_processing
    for (let i = 0; i < 10; i++) {
      const res = await outboxWorker.processBatch('p112-w1', 50);
      if (res.claimed === 0) break;
    }
    await new Promise((r) => setTimeout(r, 100));

    expect(receivedEvents.some((e) => e.version === '1.0' && typeof e.sequence === 'number')).toBe(true);

    // Durable consumer idempotency: second publish for same eventId returns duplicate: true
    const statusRow = outboxRows.find((r) => r.eventType === 'OrderStatusChanged')!;
    const dupCheck = await realtimePublisher.publishFromOutbox({
      eventId: statusRow.id,
      sequence: statusRow.sequence!,
      type: 'OrderStatusChanged',
      orderType: OrderType.RIDE,
      orderId: ride.id,
      fromStatus: 'ACCEPTED',
      toStatus: 'CAPTAIN_ARRIVING',
    });
    expect(dupCheck).toEqual({ published: false, duplicate: true });

    // REST snapshot includes eventSeq and enforces customer ownership
    const snap = await request(app.getHttpServer())
      .get(`/api/v1/orders/RIDE/${ride.id}`)
      .set('Authorization', `Bearer ${cust1Token}`)
      .expect(200);
    expect(snap.body.eventSeq).toBeGreaterThanOrEqual(2);

    await request(app.getHttpServer())
      .get(`/api/v1/orders/RIDE/${ride.id}`)
      .set('Authorization', `Bearer ${cust2Token}`)
      .expect(403);

    custSock.disconnect();
  });

  it('enforces PostgreSQL Head-of-Line Blocking across concurrent workers, retry backoff, FAILED blocking, and authorized replay/abandon', async () => {
    const aggA = randomUUID();
    const aggB = randomUUID();

    // Insert 2 pending events for aggA (seq 1, seq 2) and 1 pending event for aggB (seq 1)
    const [eA1, eA2, eB1] = await Promise.all([
      prisma.outboxEvent.create({
        data: {
          eventType: 'OrderStatusChanged',
          aggregateType: 'RIDE',
          aggregateId: aggA,
          sequence: 1,
          payload: { type: 'OrderStatusChanged', orderType: 'RIDE', orderId: aggA, fromStatus: 'REQUESTED', toStatus: 'ACCEPTED' },
          status: OutboxStatus.PENDING,
        },
      }),
      prisma.outboxEvent.create({
        data: {
          eventType: 'OrderStatusChanged',
          aggregateType: 'RIDE',
          aggregateId: aggA,
          sequence: 2,
          payload: { type: 'OrderStatusChanged', orderType: 'RIDE', orderId: aggA, fromStatus: 'ACCEPTED', toStatus: 'CAPTAIN_ARRIVING' },
          status: OutboxStatus.PENDING,
        },
      }),
      prisma.outboxEvent.create({
        data: {
          eventType: 'OrderStatusChanged',
          aggregateType: 'RIDE',
          aggregateId: aggB,
          sequence: 1,
          payload: { type: 'OrderStatusChanged', orderType: 'RIDE', orderId: aggB, fromStatus: 'REQUESTED', toStatus: 'ACCEPTED' },
          status: OutboxStatus.PENDING,
        },
      }),
    ]);

    // Concurrent claimDueEvents from 2 workers:
    // Worker A & Worker B can claim eA1 and eB1 in parallel, NEVER eA2 while eA1 is unresolved!
    const [claim1, claim2] = await Promise.all([
      outboxWorker.claimDueEvents('hol-w1', 1),
      outboxWorker.claimDueEvents('hol-w2', 1),
    ]);
    const claimedIds = [...claim1, ...claim2].map((r) => r.id);
    expect(claimedIds.sort()).toEqual([eA1.id, eB1.id].sort());
    expect(claimedIds).not.toContain(eA2.id);

    // Even if eA1 enters retry backoff (nextAttemptAt in future) or FAILED, eA2 stays blocked!
    await prisma.outboxEvent.update({
      where: { id: eA1.id },
      data: { status: OutboxStatus.PENDING, nextAttemptAt: new Date(Date.now() + 60_000), lockedUntil: null, lockedBy: null },
    });
    const claimDuringBackoff = await outboxWorker.claimDueEvents('hol-w3', 10);
    expect(claimDuringBackoff.map((r) => r.id)).not.toContain(eA2.id);

    await prisma.outboxEvent.update({
      where: { id: eA1.id },
      data: { status: OutboxStatus.FAILED },
    });
    const claimWhileFailed = await outboxWorker.claimDueEvents('hol-w4', 10);
    expect(claimWhileFailed.map((r) => r.id)).not.toContain(eA2.id);

    // Support agent without orders:manage cannot replay
    await request(app.getHttpServer())
      .post(`/api/v1/admin/outbox/${eA1.id}/replay`)
      .set('Authorization', `Bearer ${supportToken}`)
      .expect(403);

    // Admin replay resets eA1 to PENDING, preserves sequence, logs AuditLog
    await request(app.getHttpServer())
      .post(`/api/v1/admin/outbox/${eA1.id}/replay`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(201);

    // Mark eA1 FAILED again and test Audited Abandonment unblocking eA2
    await prisma.outboxEvent.update({ where: { id: eA1.id }, data: { status: OutboxStatus.FAILED } });
    await request(app.getHttpServer())
      .post(`/api/v1/admin/outbox/${eA1.id}/abandon`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Unrecoverable payload mismatch reconciled via REST' })
      .expect(201);

    const claimAfterAbandon = await outboxWorker.claimDueEvents('hol-w5', 10);
    expect(claimAfterAbandon.map((r) => r.id)).toContain(eA2.id);

    // Cleanup synthetic outbox rows
    await prisma.outboxEvent.deleteMany({ where: { id: { in: [eA1.id, eA2.id, eB1.id] } } });
  });

  it('Phase 11.2.2: enforces strict non-cyclic HoL ordering, blocks mixed aggregates (incl. A/B/C counterexample), and exposes RBAC diagnostics', async () => {
    const aggSeq = randomUUID();
    const aggNullSameTs = randomUUID();
    const aggMixed = randomUUID();
    const aggMixedFailed = randomUUID();
    const aggMixedExpiredProc = randomUUID();
    const aggABC = randomUUID();
    const aggExpiredSeq = randomUUID();

    const t0 = new Date('2026-12-23T01:00:00.000Z');
    const t1 = new Date('2026-12-23T01:00:01.000Z');
    const t5 = new Date('2026-12-23T01:00:05.000Z');
    const t10 = new Date('2026-12-23T01:00:10.000Z');
    const expiredLease = new Date(Date.now() - 10_000);

    const legacyId1 = '00000000-0000-4000-8000-000000001001';
    const legacyId2 = '00000000-0000-4000-8000-000000001002';

    await prisma.outboxEvent.createMany({
      data: [
        // 1. Fully sequenced (1, 2, 3) -> must claim only 1
        { eventType: 'OrderCreated', aggregateType: 'RIDE', aggregateId: aggSeq, sequence: 1, payload: {}, status: OutboxStatus.PENDING, createdAt: t0 },
        { eventType: 'OrderStatusChanged', aggregateType: 'RIDE', aggregateId: aggSeq, sequence: 2, payload: {}, status: OutboxStatus.PENDING, createdAt: t1 },
        { eventType: 'OrderStatusChanged', aggregateType: 'RIDE', aggregateId: aggSeq, sequence: 3, payload: {}, status: OutboxStatus.PENDING, createdAt: t5 },

        // 2 & 10. Fully legacy (same created_at, different UUIDs) -> deterministic id1 first
        { id: legacyId1, eventType: 'OrderCreated', aggregateType: 'RIDE', aggregateId: aggNullSameTs, sequence: null, payload: {}, status: OutboxStatus.PENDING, createdAt: t0 },
        { id: legacyId2, eventType: 'OrderStatusChanged', aggregateType: 'RIDE', aggregateId: aggNullSameTs, sequence: null, payload: {}, status: OutboxStatus.PENDING, createdAt: t0 },

        // 3. Mixed aggregate (NULL + sequenced) -> must claim ZERO
        { eventType: 'OrderCreated', aggregateType: 'RIDE', aggregateId: aggMixed, sequence: null, payload: { secretCheck: 'must-not-leak' }, status: OutboxStatus.PENDING, createdAt: t0 },
        { eventType: 'OrderStatusChanged', aggregateType: 'RIDE', aggregateId: aggMixed, sequence: 1, payload: {}, status: OutboxStatus.PENDING, createdAt: t1 },

        // 4. Mixed aggregate with FAILED event -> remains blocked
        { eventType: 'OrderCreated', aggregateType: 'RIDE', aggregateId: aggMixedFailed, sequence: null, payload: {}, status: OutboxStatus.FAILED, createdAt: t0 },
        { eventType: 'OrderStatusChanged', aggregateType: 'RIDE', aggregateId: aggMixedFailed, sequence: 1, payload: {}, status: OutboxStatus.PENDING, createdAt: t1 },

        // 5. Mixed aggregate with expired PROCESSING lease -> remains blocked regardless of lease state
        { eventType: 'OrderCreated', aggregateType: 'RIDE', aggregateId: aggMixedExpiredProc, sequence: null, payload: {}, status: OutboxStatus.PROCESSING, lockedBy: 'dead-w', lockedUntil: expiredLease, createdAt: t0 },
        { eventType: 'OrderStatusChanged', aggregateType: 'RIDE', aggregateId: aggMixedExpiredProc, sequence: 1, payload: {}, status: OutboxStatus.PENDING, createdAt: t1 },

        // 12. Explicit A/B/C counterexample (A: seq=1,t=10; B: seq=2,t=1; C: seq=NULL,t=5) -> no cycle, ZERO claimed
        { eventType: 'OrderCreated', aggregateType: 'RIDE', aggregateId: aggABC, sequence: 1, payload: {}, status: OutboxStatus.PENDING, createdAt: t10 },
        { eventType: 'OrderStatusChanged', aggregateType: 'RIDE', aggregateId: aggABC, sequence: 2, payload: {}, status: OutboxStatus.PENDING, createdAt: t1 },
        { eventType: 'OrderStatusChanged', aggregateType: 'RIDE', aggregateId: aggABC, sequence: null, payload: {}, status: OutboxStatus.PENDING, createdAt: t5 },

        // 13. Recovery: expired PROCESSING lease on seq=1 must NOT allow seq=2 to bypass seq=1
        { eventType: 'OrderCreated', aggregateType: 'RIDE', aggregateId: aggExpiredSeq, sequence: 1, payload: {}, status: OutboxStatus.PROCESSING, lockedBy: 'dead-w2', lockedUntil: expiredLease, createdAt: t0 },
        { eventType: 'OrderStatusChanged', aggregateType: 'RIDE', aggregateId: aggExpiredSeq, sequence: 2, payload: {}, status: OutboxStatus.PENDING, createdAt: t1 },
      ],
    });

    // 7. Concurrent workers claim in parallel
    const [w1, w2] = await Promise.all([
      outboxWorker.claimDueEvents('p1122-w1', 20),
      outboxWorker.claimDueEvents('p1122-w2', 20),
    ]);
    const allClaimed = [...w1, ...w2];
    const byAgg = (agg: string) => allClaimed.filter((r) => r.aggregate_id === agg);

    // Fully sequenced & unrelated aggregate succeeds despite mixed aggregates present (6)
    expect(byAgg(aggSeq).map((r) => r.sequence)).toEqual([1]);
    // Fully legacy deterministic head
    expect(byAgg(aggNullSameTs).map((r) => r.id)).toEqual([legacyId1]);
    // Mixed aggregates & A/B/C counterexample claim ZERO
    expect(byAgg(aggMixed)).toHaveLength(0);
    expect(byAgg(aggMixedFailed)).toHaveLength(0);
    expect(byAgg(aggMixedExpiredProc)).toHaveLength(0);
    expect(byAgg(aggABC)).toHaveLength(0);
    // Expired lease recovery claims seq=1, NOT seq=2
    expect(byAgg(aggExpiredSeq).map((r) => r.sequence)).toEqual([1]);

    // Operational Diagnostics endpoint: RBAC protected + no payload/secrets exposed
    await request(app.getHttpServer())
      .get('/api/v1/admin/outbox/diagnostics/mixed-aggregates')
      .set('Authorization', `Bearer ${supportToken}`)
      .expect(403);

    const diagRes = await request(app.getHttpServer())
      .get('/api/v1/admin/outbox/diagnostics/mixed-aggregates')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const mixedEntry = (diagRes.body as Array<Record<string, unknown>>).find((d) => d.aggregateId === aggMixed);
    expect(mixedEntry).toMatchObject({
      aggregateType: 'RIDE',
      aggregateId: aggMixed,
      nullSequenceCount: 1,
      sequencedCount: 1,
      reason: 'MIXED_SEQUENCE_STATE',
    });
    expect(Array.isArray(mixedEntry?.affectedEventIds)).toBe(true);
    expect((mixedEntry?.affectedEventIds as string[])).toHaveLength(2);
    expect(JSON.stringify(diagRes.body)).not.toContain('must-not-leak');

    await prisma.outboxEvent.deleteMany({
      where: {
        aggregateId: {
          in: [aggSeq, aggNullSameTs, aggMixed, aggMixedFailed, aggMixedExpiredProc, aggABC, aggExpiredSeq],
        },
      },
    });
  });

  it('Phase 11.2.1: abandonment emits order.reconciliation_required even as final event and updates REST snapshot safely', async () => {
    const ride = (
      await request(app.getHttpServer())
        .post('/api/v1/orders/rides')
        .set('Authorization', `Bearer ${cust1Token}`)
        .send({ pickupLat: 30.65, pickupLng: 31.15, destinationPointId: destPointId })
        .expect(201)
    ).body;

    const custSock = await connectSocket(cust1Token);
    await custSock.emitWithAck('join_order', { orderType: OrderType.RIDE, orderId: ride.id });

    const reconciliationEvents: Array<{
      eventName: string;
      sequence: number;
      payload: { orderType: string; orderId: string; abandonedEventId: string; abandonedSequence: number | null; reason: string };
    }> = [];
    custSock.on('order.reconciliation_required', (env) => reconciliationEvents.push(env));

    // Drain initial events first
    for (let i = 0; i < 10; i++) {
      const r = await outboxWorker.processBatch(`p1121-init-${i}`, 50);
      if (r.claimed === 0) break;
    }

    // Create a FAILED final event on this ride
    const failedFinal = await prisma.outboxEvent.create({
      data: {
        eventType: 'OrderStatusChanged',
        aggregateType: OrderType.RIDE,
        aggregateId: ride.id,
        sequence: 99,
        payload: { type: 'OrderStatusChanged', orderType: OrderType.RIDE, orderId: ride.id, toStatus: 'COMPLETED' },
        status: OutboxStatus.FAILED,
      },
    });

    await request(app.getHttpServer())
      .post(`/api/v1/admin/outbox/${failedFinal.id}/abandon`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Terminal event lost, fetch REST snapshot' })
      .expect(201);

    // Process outbox -> must emit order.reconciliation_required to order room
    for (let i = 0; i < 5; i++) {
      const r = await outboxWorker.processBatch(`p1121-rec-${i}`, 50);
      if (r.claimed === 0) break;
    }
    await new Promise((r) => setTimeout(r, 100));

    expect(reconciliationEvents.length).toBeGreaterThanOrEqual(1);
    const rec = reconciliationEvents[0]!;
    expect(rec.payload.orderId).toBe(ride.id);
    expect(rec.payload.abandonedEventId).toBe(failedFinal.id);
    expect(rec.payload.abandonedSequence).toBe(99);
    expect(rec.payload.reason).toBe('Terminal event lost, fetch REST snapshot');
    expect((rec.payload as Record<string, unknown>).actorUserId).toBeUndefined();

    // Authorized REST snapshot exposes safe reconciliation metadata
    const snap = await request(app.getHttpServer())
      .get(`/api/v1/orders/RIDE/${ride.id}`)
      .set('Authorization', `Bearer ${cust1Token}`)
      .expect(200);
    expect(snap.body.reconciliation).toMatchObject({
      required: true,
      abandonedCount: 1,
      abandonedEvents: [
        {
          eventId: failedFinal.id,
          sequence: 99,
          reason: 'Terminal event lost, fetch REST snapshot',
        },
      ],
    });

    custSock.disconnect();
    await prisma.outboxEvent.deleteMany({ where: { aggregateId: ride.id } });
  });

  it('Phase 11.2.3: serializes claimDueEvents with concurrent outbox insertions using per-aggregate advisory locks (barrier-controlled)', async () => {
    const aggLegacy = randomUUID();
    const aggSeq = randomUUID();
    const aggParallel = randomUUID();

    await prisma.outboxEvent.createMany({
      data: [
        { eventType: 'OrderCreated', aggregateType: 'RIDE', aggregateId: aggLegacy, sequence: null, payload: {}, status: OutboxStatus.PENDING },
        { eventType: 'OrderCreated', aggregateType: 'RIDE', aggregateId: aggSeq, sequence: 1, payload: {}, status: OutboxStatus.PENDING },
        { eventType: 'OrderCreated', aggregateType: 'RIDE', aggregateId: aggParallel, sequence: 1, payload: {}, status: OutboxStatus.PENDING },
      ],
    });

    // 1. Concurrent legacy claim + sequenced insertion (controlled barrier)
    let releaseInsert1!: () => void;
    const barrier1 = new Promise<void>((r) => {
      releaseInsert1 = r;
    });
    let signalLocked1!: () => void;
    const locked1 = new Promise<void>((r) => {
      signalLocked1 = r;
    });

    const insertTx1 = prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('RIDE'), hashtext(${aggLegacy}))`;
      await tx.outboxEvent.create({
        data: { eventType: 'OrderStatusChanged', aggregateType: 'RIDE', aggregateId: aggLegacy, sequence: 1, payload: {}, status: OutboxStatus.PENDING },
      });
      signalLocked1();
      await barrier1;
    });

    await locked1;
    // While insertTx1 holds the advisory lock on aggLegacy, claimDueEvents skips aggLegacy
    // and claims aggParallel in parallel without blocking!
    const duringTx1 = await outboxWorker.claimDueEvents('p1123-w1', 20);
    expect(duringTx1.filter((r) => r.aggregate_id === aggLegacy)).toHaveLength(0);
    expect(duringTx1.filter((r) => r.aggregate_id === aggParallel)).toHaveLength(1);

    releaseInsert1();
    await insertTx1;

    // After insertTx1 commits, aggLegacy is mixed -> STILL claims zero!
    const afterTx1 = await outboxWorker.claimDueEvents('p1123-w2', 20);
    expect(afterTx1.filter((r) => r.aggregate_id === aggLegacy)).toHaveLength(0);

    // 2. Concurrent sequenced claim + legacy insertion (controlled barrier)
    let releaseInsert2!: () => void;
    const barrier2 = new Promise<void>((r) => {
      releaseInsert2 = r;
    });
    let signalLocked2!: () => void;
    const locked2 = new Promise<void>((r) => {
      signalLocked2 = r;
    });

    const insertTx2 = prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('RIDE'), hashtext(${aggSeq}))`;
      await tx.outboxEvent.create({
        data: { eventType: 'OrderStatusChanged', aggregateType: 'RIDE', aggregateId: aggSeq, sequence: null, payload: {}, status: OutboxStatus.PENDING },
      });
      signalLocked2();
      await barrier2;
    });

    await locked2;
    const duringTx2 = await outboxWorker.claimDueEvents('p1123-w3', 20);
    expect(duringTx2.filter((r) => r.aggregate_id === aggSeq)).toHaveLength(0);

    releaseInsert2();
    await insertTx2;

    const afterTx2 = await outboxWorker.claimDueEvents('p1123-w4', 20);
    expect(afterTx2.filter((r) => r.aggregate_id === aggSeq)).toHaveLength(0);

    // 3. Concurrent insertion of two sequenced events on the same real RideOrder
    const ride = (
      await request(app.getHttpServer())
        .post('/api/v1/orders/rides')
        .set('Authorization', `Bearer ${cust1Token}`)
        .send({ pickupLat: 30.65, pickupLng: 31.15, destinationPointId: destPointId })
        .expect(201)
    ).body;

    await Promise.all([
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('RIDE'), hashtext(${ride.id}))`;
        const rows = await tx.$queryRawUnsafe<Array<{ event_seq: number }>>(
          `UPDATE "ride_orders" SET "event_seq" = "event_seq" + 1 WHERE "id" = $1::uuid RETURNING "event_seq"`,
          ride.id,
        );
        await tx.outboxEvent.create({
          data: { eventType: 'OrderStatusChanged', aggregateType: 'RIDE', aggregateId: ride.id, sequence: rows[0]!.event_seq, payload: {}, status: OutboxStatus.PENDING },
        });
      }),
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('RIDE'), hashtext(${ride.id}))`;
        const rows = await tx.$queryRawUnsafe<Array<{ event_seq: number }>>(
          `UPDATE "ride_orders" SET "event_seq" = "event_seq" + 1 WHERE "id" = $1::uuid RETURNING "event_seq"`,
          ride.id,
        );
        await tx.outboxEvent.create({
          data: { eventType: 'OrderStatusChanged', aggregateType: 'RIDE', aggregateId: ride.id, sequence: rows[0]!.event_seq, payload: {}, status: OutboxStatus.PENDING },
        });
      }),
    ]);

    const rideEvents = await prisma.outboxEvent.findMany({
      where: { aggregateId: ride.id },
      orderBy: { sequence: 'asc' },
    });
    expect(rideEvents.map((e) => e.sequence)).toEqual(rideEvents.map((_, idx) => idx + 1));

    await prisma.outboxEvent.deleteMany({
      where: { aggregateId: { in: [aggLegacy, aggSeq, aggParallel, ride.id] } },
    });
    await prisma.rideOrder.deleteMany({ where: { id: ride.id } });
  });

  it('Phase 11.2.4: enforces aggregate sequence-state compatibility across claim/commit/insert, abandonment, and rollback', async () => {
    // 1. Create real ride and drain its initial sequenced events so all previous events are terminal (PUBLISHED)
    const ride = (
      await request(app.getHttpServer())
        .post('/api/v1/orders/rides')
        .set('Authorization', `Bearer ${cust1Token}`)
        .send({ pickupLat: 30.65, pickupLng: 31.15, destinationPointId: destPointId })
        .expect(201)
    ).body;

    for (let i = 0; i < 10; i++) {
      const r = await outboxWorker.processBatch(`p1124-init-${i}`, 50);
      if (r.claimed === 0) break;
    }

    const seqBefore = (await prisma.rideOrder.findUniqueOrThrow({ where: { id: ride.id } })).eventSeq;

    // 2. Insert a legacy NULL-sequence event (safe because all previous events are terminal PUBLISHED)
    const legacyEvt = await prisma.outboxEvent.create({
      data: {
        eventType: 'OrderStatusChanged',
        aggregateType: OrderType.RIDE,
        aggregateId: ride.id,
        sequence: null,
        payload: {},
        status: OutboxStatus.PENDING,
      },
    });

    // Claim the legacy event and COMMIT (now PROCESSING)
    const claimedLegacy = await outboxWorker.claimDueEvents('p1124-w1', 10);
    expect(claimedLegacy.some((r) => r.id === legacyEvt.id)).toBe(true);

    // 3. Attempt sequenced insert via real customer cancel endpoint -> MUST reject (409) & roll back order status + event_seq!
    const cancelRes = await request(app.getHttpServer())
      .post(`/api/v1/orders/RIDE/${ride.id}/cancel`)
      .set('Authorization', `Bearer ${cust1Token}`)
      .set('Idempotency-Key', `p1124-cancel-${Date.now()}`)
      .send({ reason: 'Should be rejected due to unresolved legacy event' })
      .expect(409);
    expect(cancelRes.body.code).toBe('OUTBOX_MIXED_SEQUENCE_STATE_REJECTED');

    const rideAfterReject = await prisma.rideOrder.findUniqueOrThrow({ where: { id: ride.id } });
    expect(rideAfterReject.eventSeq).toBe(seqBefore);
    expect(rideAfterReject.status).not.toBe('CANCELLED');

    // 4. Compatible NULL insert into homogeneous legacy aggregate is ALLOWED
    await expect(
      prisma.$transaction(async (tx) => {
        await assertOutboxSequenceCompatible(tx, OrderType.RIDE, ride.id, false);
        await tx.outboxEvent.create({
          data: { eventType: 'OrderStatusChanged', aggregateType: OrderType.RIDE, aggregateId: ride.id, sequence: null, payload: {}, status: OutboxStatus.PENDING },
        });
      }),
    ).resolves.toBeUndefined();

    // 5. Mark legacyEvt FAILED while second legacy event is PENDING, then abandon legacyEvt ->
    //    reconciliation event MUST have sequence: null and NOT increment event_seq!
    await prisma.outboxEvent.update({ where: { id: legacyEvt.id }, data: { status: OutboxStatus.FAILED } });
    await request(app.getHttpServer())
      .post(`/api/v1/admin/outbox/${legacyEvt.id}/abandon`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Abandon legacy failed event safely' })
      .expect(201);

    const recEvents = await prisma.outboxEvent.findMany({
      where: { aggregateId: ride.id, eventType: 'OrderReconciliationRequired' },
    });
    expect(recEvents).toHaveLength(1);
    expect(recEvents[0]!.sequence).toBeNull();
    expect((await prisma.rideOrder.findUniqueOrThrow({ where: { id: ride.id } })).eventSeq).toBe(seqBefore);

    // 6. Sequenced PROCESSING event blocks subsequent NULL-sequence insert
    const aggSeq = randomUUID();
    await prisma.outboxEvent.create({
      data: { eventType: 'OrderCreated', aggregateType: OrderType.RIDE, aggregateId: aggSeq, sequence: 1, payload: {}, status: OutboxStatus.PROCESSING },
    });
    await expect(
      prisma.$transaction((tx) => assertOutboxSequenceCompatible(tx, OrderType.RIDE, aggSeq, false)),
    ).rejects.toThrow();

    // Compatible sequenced insert into homogeneous sequenced aggregate is ALLOWED
    await expect(
      prisma.$transaction((tx) => assertOutboxSequenceCompatible(tx, OrderType.RIDE, aggSeq, true)),
    ).resolves.toMatchObject({ nullCount: 0, seqCount: 1 });

    // 7. Once all legacy events on ride.id become terminal, sequenced regime is allowed again
    await prisma.outboxEvent.updateMany({
      where: { aggregateId: ride.id, status: { in: [OutboxStatus.PENDING, OutboxStatus.PROCESSING, OutboxStatus.FAILED] } },
      data: { status: OutboxStatus.PUBLISHED },
    });
    await request(app.getHttpServer())
      .post(`/api/v1/orders/RIDE/${ride.id}/cancel`)
      .set('Authorization', `Bearer ${cust1Token}`)
      .set('Idempotency-Key', `p1124-cancel-ok-${Date.now()}`)
      .send({ reason: 'Allowed after legacy events terminal' })
      .expect(200);

    await prisma.outboxEvent.deleteMany({ where: { aggregateId: { in: [ride.id, aggSeq] } } });
    await prisma.rideOrder.deleteMany({ where: { id: ride.id } });
  });

  it('Phase 11.2.5: enforces monotonic legacy created_at under advisory lock despite earlier NOW() or smaller UUIDs', async () => {
    const aggBarrier = randomUUID();
    const aggAbandon = randomUUID();
    const aggOther = randomUUID();

    // 1. T1 starts BEFORE T2 (earlier transaction_timestamp / NOW()), but T2 acquires lock and commits first
    let signalT1Started!: () => void;
    const t1Started = new Promise<void>((r) => {
      signalT1Started = r;
    });
    let releaseT1!: () => void;
    const t1CanLock = new Promise<void>((r) => {
      releaseT1 = r;
    });

    const eFirstId = randomUUID();
    const eSecondId = randomUUID();

    const t1 = prisma.$transaction(async (tx) => {
      // Establish earlier transaction_timestamp() in PostgreSQL before waiting
      await tx.$queryRaw`SELECT NOW()`;
      signalT1Started();
      await t1CanLock;

      await acquireAggregateAdvisoryLock(tx, OrderType.RIDE, aggBarrier);
      const createdAt = await getMonotonicLegacyCreatedAt(tx, OrderType.RIDE, aggBarrier);
      await tx.outboxEvent.create({
        data: { id: eSecondId, eventType: 'OrderStatusChanged', aggregateType: OrderType.RIDE, aggregateId: aggBarrier, sequence: null, createdAt, payload: {}, status: OutboxStatus.PENDING },
      });
    });

    await t1Started;

    // T2 starts AFTER T1, locks aggBarrier first, inserts eFirst, and commits
    await prisma.$transaction(async (tx) => {
      await acquireAggregateAdvisoryLock(tx, OrderType.RIDE, aggBarrier);
      const createdAt = await getMonotonicLegacyCreatedAt(tx, OrderType.RIDE, aggBarrier);
      await tx.outboxEvent.create({
        data: { id: eFirstId, eventType: 'OrderCreated', aggregateType: OrderType.RIDE, aggregateId: aggBarrier, sequence: null, createdAt, payload: {}, status: OutboxStatus.PENDING },
      });
    });

    // Now allow T1 to acquire the lock and commit eSecond
    releaseT1();
    await t1;

    // Verify eFirst is claimed first, NEVER overtaken by eSecond
    const claimedBarrier = await outboxWorker.claimDueEvents('p1125-w1', 10);
    expect(claimedBarrier.filter((r) => r.aggregate_id === aggBarrier).map((r) => r.id)).toEqual([eFirstId]);

    // 2. Legacy OrderReconciliationRequired with smaller UUID & equal/future existing timestamp cannot overtake existing head
    const highUuid = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    const futureExistingTs = new Date(Date.now() + 2000);
    const failedLegacy = await prisma.outboxEvent.create({
      data: { eventType: 'OrderCreated', aggregateType: OrderType.RIDE, aggregateId: aggAbandon, sequence: null, payload: {}, status: OutboxStatus.FAILED, createdAt: new Date(Date.now() - 5000) },
    });
    await prisma.outboxEvent.create({
      data: { id: highUuid, eventType: 'OrderStatusChanged', aggregateType: OrderType.RIDE, aggregateId: aggAbandon, sequence: null, payload: {}, status: OutboxStatus.PENDING, createdAt: futureExistingTs, nextAttemptAt: new Date(Date.now() - 1000) },
    });
    await prisma.outboxEvent.create({
      data: { eventType: 'OrderCreated', aggregateType: OrderType.RIDE, aggregateId: aggOther, sequence: 1, payload: {}, status: OutboxStatus.PENDING },
    });

    await request(app.getHttpServer())
      .post(`/api/v1/admin/outbox/${failedLegacy.id}/abandon`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Abandon legacy event without overtaking existing head' })
      .expect(201);

    const recRow = await prisma.outboxEvent.findFirstOrThrow({
      where: { aggregateId: aggAbandon, eventType: 'OrderReconciliationRequired' },
    });
    expect(recRow.sequence).toBeNull();
    expect(recRow.createdAt.getTime()).toBeGreaterThan(futureExistingTs.getTime());

    // Claiming must pick highUuid FIRST (not OrderReconciliationRequired even though recRow.id < highUuid),
    // and unrelated aggOther still claims in parallel!
    const claimedAfterAbandon = await outboxWorker.claimDueEvents('p1125-w2', 20);
    expect(claimedAfterAbandon.filter((r) => r.aggregate_id === aggAbandon).map((r) => r.id)).toEqual([highUuid]);
    expect(claimedAfterAbandon.filter((r) => r.aggregate_id === aggOther)).toHaveLength(1);

    await prisma.outboxEvent.deleteMany({ where: { aggregateId: { in: [aggBarrier, aggAbandon, aggOther] } } });
  });
});
