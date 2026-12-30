process.env.NODE_ENV = 'test';
process.env.API_PORT = '4104';
process.env.DATABASE_URL = 'postgresql://basyta_dev:basyta_local_dev_password_2026@127.0.0.1:5435/basyta_dev?schema=public';
process.env.CORS_ORIGINS = 'http://localhost:5180';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-min-16-chars';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-min-16-chars';
process.env.OTP_HMAC_SECRET_CURRENT = 'test-hmac-secret-minimum-32-characters';

import { randomUUID } from 'crypto';
import { INestApplication, ValidationPipe, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  CaptainApprovalStatus,
  CaptainAvailability,
  OrderType,
  PrismaClient,
  UserRole,
  UserStatus,
  VehicleType,
} from '@prisma/client';
import { io, Socket } from 'socket.io-client';
import request from 'supertest';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { AppModule } = require('../src/app.module') as typeof import('../src/app.module');
import { hashPasswordScrypt } from '../src/common/crypto/crypto.util';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { RateLimitGuard } from '../src/common/guards/rate-limit.guard';
import { MockSmsProvider, SMS_PROVIDER } from '../src/modules/auth/providers/sms.provider';
import {
  acquireAdminLocationPermissionSharedLock,
  DEFAULT_COORDINATION_LOCK_TIMEOUT_MS,
} from '../src/modules/realtime/permission-coordination.util';
import { RealtimeLocationBroadcaster } from '../src/modules/realtime/realtime-location.broadcaster';
import { RealtimeGateway } from '../src/modules/realtime/realtime.gateway';
import { PrismaService } from '../src/prisma/prisma.service';

function createBarrier() {
  let resolveFn!: () => void;
  const promise = new Promise<void>((resolve) => {
    resolveFn = resolve;
  });
  return { promise, release: resolveFn };
}

function connectRealtime(baseUrl: string, token: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = io(`${baseUrl}/realtime`, {
      auth: { token },
      transports: ['websocket'],
      reconnection: false,
    });
    const timer = setTimeout(() => {
      socket.disconnect();
      reject(new Error('Socket connect timeout'));
    }, 5000);
    const onConnected = () => {
      clearTimeout(timer);
      socket.off('realtime:error', onErr);
      socket.off('connect_error', onConnectErr);
      resolve(socket);
    };
    const onErr = (err: unknown) => {
      clearTimeout(timer);
      socket.off('realtime:connected', onConnected);
      socket.disconnect();
      reject(new Error(`realtime:error ${JSON.stringify(err)}`));
    };
    const onConnectErr = (err: Error) => {
      clearTimeout(timer);
      socket.off('realtime:connected', onConnected);
      reject(err);
    };
    socket.once('realtime:connected', onConnected);
    socket.once('realtime:error', onErr);
    socket.once('connect_error', onConnectErr);
  });
}

function emitWithAck<T = Record<string, unknown>>(socket: Socket, event: string, payload?: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Ack timeout for ${event}`)), 5000);
    socket.emit(event, payload ?? {}, (ack: T) => {
      clearTimeout(timer);
      resolve(ack);
    });
  });
}

function waitForEvent<T = Record<string, unknown>>(socket: Socket, event: string, timeoutMs = 4000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${event}`)), timeoutMs);
    socket.once(event, (data: T) => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

describe('Phase 11.3.3.3 Atomic Permission Revocation & Broadcast Coordination (PostgreSQL Concurrency E2E)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let externalPrisma: PrismaClient;
  let smsProvider: MockSmsProvider;
  let rateLimitGuard: RateLimitGuard;
  let broadcaster: RealtimeLocationBroadcaster;
  let gateway: RealtimeGateway;
  let baseUrl: string;

  const runId = Date.now().toString().slice(-6);
  const custPhone = `+201955${runId}`;
  const capPhone = `+201966${runId}`;
  const adminEmail = `p11333-adm-${runId}@basyta.local`;
  const adminPass = 'AdminPass#12345';

  let custToken = '';
  let capToken = '';
  let adminToken = '';
  let custId = '';
  let capId = '';
  let adminId = '';
  let locRoleId = '';
  let emptyRoleId = '';
  let locPermId = '';
  let areaId = '';
  let zoneId = '';
  let destPointId = '';
  let rideRouteId = '';
  let rideId = '';
  const openSockets: Socket[] = [];

  async function otpLogin(phone: string, role: 'CUSTOMER' | 'CAPTAIN') {
    await request(app.getHttpServer()).post('/api/v1/auth/otp/request').send({ phone, role }).expect(200);
    const otp = smsProvider.getLastOtpForTesting(phone)!;
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/otp/verify')
      .send({ phone, otp, role })
      .expect(200);
    return { token: res.body.accessToken as string, userId: res.body.user.id as string };
  }

  async function ensureAdminActiveWithLocPerm() {
    if (!adminId || !locRoleId || !locPermId) return;
    await prisma.user.update({
      where: { id: adminId },
      data: { status: UserStatus.ACTIVE, adminRoleId: locRoleId },
    });
    await prisma.adminRolePermission.upsert({
      where: { roleId_permissionId: { roleId: locRoleId, permissionId: locPermId } },
      update: {},
      create: { roleId: locRoleId, permissionId: locPermId },
    });
  }

  beforeAll(async () => {
    const modRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = modRef.createNestApplication();
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1', prefix: 'api/v' });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.listen(0);
    const addr = app.getHttpServer().address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;

    prisma = app.get(PrismaService);
    externalPrisma = new PrismaClient({
      datasources: { db: { url: process.env.DATABASE_URL } },
    });
    await externalPrisma.$connect();

    smsProvider = app.get(SMS_PROVIDER) as MockSmsProvider;
    rateLimitGuard = app.get(RateLimitGuard);
    broadcaster = app.get(RealtimeLocationBroadcaster);
    gateway = app.get(RealtimeGateway);
    rateLimitGuard.resetAll();

    const locPerm = await prisma.adminPermission.upsert({
      where: { code: 'monitoring:locations:read' },
      create: { code: 'monitoring:locations:read', description: 'Monitor captain live GPS' },
      update: {},
    });
    locPermId = locPerm.id;

    locRoleId = (
      await prisma.adminRole.create({
        data: { code: `P11333_LOC_${runId}`, nameAr: 'مراقبة المواقع', nameEn: 'P11333 Location Role' },
      })
    ).id;
    await prisma.adminRolePermission.create({ data: { roleId: locRoleId, permissionId: locPermId } });

    emptyRoleId = (
      await prisma.adminRole.create({
        data: { code: `P11333_EMPTY_${runId}`, nameAr: 'بدون مواقع', nameEn: 'P11333 No Location Role' },
      })
    ).id;

    const passHash = await hashPasswordScrypt(adminPass);
    const superRole = await prisma.adminRole.findUniqueOrThrow({ where: { code: 'SUPER_ADMIN' } });
    const superAdmin = await prisma.user.create({
      data: { email: `p11333-sup-${runId}@basyta.local`, passwordHash: passHash, role: UserRole.ADMIN, adminRoleId: superRole.id },
    });
    const superToken = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/admin/login')
        .send({ email: `p11333-sup-${runId}@basyta.local`, password: adminPass })
        .expect(200)
    ).body.accessToken as string;

    adminId = (
      await prisma.user.create({
        data: { email: adminEmail, passwordHash: passHash, role: UserRole.ADMIN, adminRoleId: locRoleId },
      })
    ).id;
    adminToken = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/admin/login')
        .send({ email: adminEmail, password: adminPass })
        .expect(200)
    ).body.accessToken;

    const c = await otpLogin(custPhone, 'CUSTOMER');
    custToken = c.token;
    custId = c.userId;

    const k = await otpLogin(capPhone, 'CAPTAIN');
    capToken = k.token;
    capId = k.userId;
    await request(app.getHttpServer())
      .post('/api/v1/captains/apply')
      .set('Authorization', `Bearer ${capToken}`)
      .send({ fullName: 'Cap 11.3.3.3', vehicleType: VehicleType.MOTORCYCLE })
      .expect(201);
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/captains/${capId}/decision`)
      .set('Authorization', `Bearer ${superToken}`)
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
        .set('Authorization', `Bearer ${superToken}`)
        .send({ nameAr: 'منطقة ١١.٣.٣.٣', nameEn: 'Area 11.3.3.3', centerLat: 30.65, centerLng: 31.15 })
        .expect(201)
    ).body.id;
    zoneId = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/zones')
        .set('Authorization', `Bearer ${superToken}`)
        .send({
          areaId,
          nameAr: 'نطاق ١١.٣.٣.٣',
          nameEn: 'Zone 11.3.3.3',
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
        .set('Authorization', `Bearer ${superToken}`)
        .send({ areaId, zoneId, nameAr: 'نقطة ١١.٣.٣.٣', nameEn: 'Point 11.3.3.3', lat: 30.66, lng: 31.16 })
        .expect(201)
    ).body.id;
    rideRouteId = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/routes')
        .set('Authorization', `Bearer ${superToken}`)
        .send({ areaId, originZoneId: zoneId, destinationPointId: destPointId, serviceType: OrderType.RIDE, fareAmount: 40.0 })
        .expect(201)
    ).body.id;

    rideId = (
      await request(app.getHttpServer())
        .post('/api/v1/orders/rides')
        .set('Authorization', `Bearer ${custToken}`)
        .send({ pickupLat: 30.65, pickupLng: 31.15, destinationPointId: destPointId })
        .expect(201)
    ).body.id;
    await request(app.getHttpServer())
      .post(`/api/v1/captain/orders/offers/RIDE/${rideId}/accept`)
      .set('Authorization', `Bearer ${capToken}`)
      .expect(200);

    await prisma.user.delete({ where: { id: superAdmin.id } });
  }, 20_000);

  afterEach(async () => {
    broadcaster.setBeforeEmitHookForTesting(null);
    broadcaster.setLockTimeoutForTesting(DEFAULT_COORDINATION_LOCK_TIMEOUT_MS);
    gateway.setBeforeJoinHookForTesting(null);
    gateway.setLockTimeoutForTesting(DEFAULT_COORDINATION_LOCK_TIMEOUT_MS);
    rateLimitGuard.resetAll();
    for (const s of openSockets.splice(0)) {
      if (s.connected) s.disconnect();
    }
    await ensureAdminActiveWithLocPerm();
  });

  afterAll(async () => {
    await externalPrisma.$disconnect();
    const userIds = [custId, capId, adminId].filter(Boolean);
    if (userIds.length > 0) {
      await prisma.captainCurrentLocation.deleteMany({ where: { captainId: { in: userIds } } });
      await prisma.locationUpdate.deleteMany({ where: { captainId: { in: userIds } } });
      await prisma.captainActiveAssignment.deleteMany({ where: { captainId: { in: userIds } } });
    }
    if (rideId) {
      await prisma.outboxEvent.deleteMany({ where: { aggregateId: rideId } });
      await prisma.captainOffer.deleteMany({ where: { rideOrderId: rideId } });
      await prisma.rideOrder.deleteMany({ where: { id: rideId } });
    }
    if (rideRouteId) await prisma.route.deleteMany({ where: { id: rideRouteId } });
    if (destPointId) await prisma.servicePoint.deleteMany({ where: { id: destPointId } });
    if (zoneId) await prisma.serviceZone.deleteMany({ where: { id: zoneId } });
    if (areaId) await prisma.serviceArea.deleteMany({ where: { id: areaId } });
    await prisma.otpChallenge.deleteMany({ where: { phone: { in: [custPhone, capPhone] } } });
    if (userIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { actorUserId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
    const rIds = [locRoleId, emptyRoleId].filter(Boolean);
    if (rIds.length > 0) {
      await prisma.adminRolePermission.deleteMany({ where: { roleId: { in: rIds } } });
      await prisma.adminRole.deleteMany({ where: { id: { in: rIds } } });
    }
    await app.close();
  });

  it('Test A & D: Direct SQL revocation holds EXCLUSIVE lock, blocks broadcast until commit, and revoked admin gets 0 GPS events', async () => {
    const sCust = await connectRealtime(baseUrl, custToken);
    const sAdm = await connectRealtime(baseUrl, adminToken);
    openSockets.push(sCust, sAdm);

    expect(await emitWithAck(sCust, 'join_order_location', { orderType: 'RIDE', orderId: rideId })).toEqual({
      ok: true,
      room: `location:order:RIDE:${rideId}`,
    });
    expect(await emitWithAck(sAdm, 'join_admin_locations')).toEqual({ ok: true, room: 'admin:locations' });

    const admGpsReceived: unknown[] = [];
    sAdm.on('captain.location_updated', (p) => admGpsReceived.push(p));

    const revStarted = createBarrier();
    const allowRevCommit = createBarrier();
    let broadcastResolvedWhileRevHeld = false;

    // External PostgreSQL transaction executes direct SQL DELETE (trigger acquires EXCLUSIVE lock)
    const revPromise = externalPrisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(
        `DELETE FROM "admin_role_permissions" WHERE "role_id" = $1::uuid AND "permission_id" = $2::uuid`,
        locRoleId,
        locPermId,
      );
      revStarted.release();
      await allowRevCommit.promise;
    });

    await revStarted.promise;

    const admErrPromise = waitForEvent<{ code: string }>(sAdm, 'realtime:error');
    const custGpsPromise = waitForEvent<Record<string, unknown>>(sCust, 'captain.location_updated');

    const broadcastPromise = broadcaster
      .broadcastLocationUpdated({
        orderType: OrderType.RIDE,
        orderId: rideId,
        trackingSessionId: randomUUID(),
        locationSequence: 1n,
        latitude: 30.651,
        longitude: 31.151,
        accuracyMeters: 10,
        speedMps: 5,
        headingDegrees: 90,
        capturedAt: new Date(),
        receivedAt: new Date(),
        recoveredFromStale: false,
      })
      .then((res) => {
        broadcastResolvedWhileRevHeld = true;
        return res;
      });

    // Give broadcast a tick to hit PostgreSQL SHARE lock and verify it is blocked by revocation
    await new Promise((r) => setTimeout(r, 120));
    expect(broadcastResolvedWhileRevHeld).toBe(false);

    // Commit revocation -> broadcast unblocks, sees committed revocation, evicts admin, emits only to customer
    allowRevCommit.release();
    await revPromise;
    expect(await broadcastPromise).toBe(true);
    expect((await admErrPromise).code).toBe('FORBIDDEN_LOCATION_PERMISSION');
    expect((await custGpsPromise).eventName).toBe('captain.location_updated');
    expect(admGpsReceived).toHaveLength(0);
  });

  it('Test B: Broadcast holding SHARE lock blocks concurrent permission revocation until synchronous emit completes', async () => {
    const sAdm = await connectRealtime(baseUrl, adminToken);
    openSockets.push(sAdm);
    expect(await emitWithAck(sAdm, 'join_admin_locations')).toEqual({ ok: true, room: 'admin:locations' });

    const insideCriticalSection = createBarrier();
    const allowEmit = createBarrier();
    broadcaster.setBeforeEmitHookForTesting(async () => {
      insideCriticalSection.release();
      await allowEmit.promise;
    });

    const admGpsPromise = waitForEvent<Record<string, unknown>>(sAdm, 'captain.location_updated');
    const broadcastPromise = broadcaster.broadcastLocationUpdated({
      orderType: OrderType.RIDE,
      orderId: rideId,
      trackingSessionId: randomUUID(),
      locationSequence: 2n,
      latitude: 30.652,
      longitude: 31.152,
      accuracyMeters: 10,
      speedMps: 5,
      headingDegrees: 90,
      capturedAt: new Date(),
      receivedAt: new Date(),
      recoveredFromStale: false,
    });

    await insideCriticalSection.promise;

    let revocationCommitted = false;
    const revPromise = externalPrisma
      .$transaction(async (tx) => {
        await tx.$executeRawUnsafe(
          `DELETE FROM "admin_role_permissions" WHERE "role_id" = $1::uuid AND "permission_id" = $2::uuid`,
          locRoleId,
          locPermId,
        );
      })
      .then(() => {
        revocationCommitted = true;
      });

    // While broadcast is in critical section holding SHARE lock, revocation MUST NOT commit
    await new Promise((r) => setTimeout(r, 120));
    expect(revocationCommitted).toBe(false);

    // Allow synchronous emission & lock release -> revocation commits right after
    allowEmit.release();
    expect(await broadcastPromise).toBe(true);
    expect((await admGpsPromise).eventName).toBe('captain.location_updated');
    await revPromise;
    expect(revocationCommitted).toBe(true);
  });

  it('Test C: Subscription paused before coordination rejects socket if permission revocation commits concurrently', async () => {
    const sAdm = await connectRealtime(baseUrl, adminToken);
    openSockets.push(sAdm);

    const joinPaused = createBarrier();
    const allowJoinProceed = createBarrier();
    gateway.setBeforeJoinHookForTesting(async () => {
      joinPaused.release();
      await allowJoinProceed.promise;
    });

    const joinPromise = emitWithAck<{ ok: boolean; code?: string }>(sAdm, 'join_admin_locations');
    await joinPaused.promise;

    // Revoke permission and commit while join is paused
    await externalPrisma.adminRolePermission.deleteMany({
      where: { roleId: locRoleId, permissionId: locPermId },
    });

    allowJoinProceed.release();
    const ack = await joinPromise;
    expect(ack).toEqual({ ok: false, code: 'FORBIDDEN_LOCATION_PERMISSION' });
  });

  it('Test E & F: Role assignment change (adminRoleId) and admin suspension serialize with broadcast and evict admin', async () => {
    // Test E: adminRoleId change to emptyRoleId
    const sAdm = await connectRealtime(baseUrl, adminToken);
    openSockets.push(sAdm);
    expect(await emitWithAck(sAdm, 'join_order_location', { orderType: 'RIDE', orderId: rideId })).toEqual({
      ok: true,
      room: `location:order:RIDE:${rideId}`,
    });

    await externalPrisma.user.update({
      where: { id: adminId },
      data: { adminRoleId: emptyRoleId },
    });

    const admErr1 = waitForEvent<{ code: string }>(sAdm, 'realtime:error');
    const gps1: unknown[] = [];
    sAdm.on('captain.location_stale', (p) => gps1.push(p));

    await broadcaster.broadcastLocationStale({
      orderType: OrderType.RIDE,
      orderId: rideId,
      staleSince: new Date(),
      lastCapturedAt: new Date(Date.now() - 50_000),
      lastReceivedAt: new Date(Date.now() - 50_000),
    });

    expect((await admErr1).code).toBe('FORBIDDEN_LOCATION_PERMISSION');
    expect(gps1).toHaveLength(0);

    // Test F: Admin suspension (status = SUSPENDED)
    await ensureAdminActiveWithLocPerm();
    expect(await emitWithAck(sAdm, 'join_admin_locations')).toEqual({ ok: true, room: 'admin:locations' });

    await externalPrisma.user.update({
      where: { id: adminId },
      data: { status: UserStatus.SUSPENDED },
    });

    const admErr2 = waitForEvent<{ code: string }>(sAdm, 'realtime:error');
    const gps2: unknown[] = [];
    sAdm.on('captain.location_recovered', (p) => gps2.push(p));

    await broadcaster.broadcastLocationUpdated({
      orderType: OrderType.RIDE,
      orderId: rideId,
      trackingSessionId: randomUUID(),
      locationSequence: 3n,
      latitude: 30.653,
      longitude: 31.153,
      accuracyMeters: 10,
      speedMps: 5,
      headingDegrees: 90,
      capturedAt: new Date(),
      receivedAt: new Date(),
      recoveredFromStale: true,
    });

    expect((await admErr2).code).toBe('FORBIDDEN_LOCATION_PERMISSION');
    expect(gps2).toHaveLength(0);
  });

  it('Test G: Lock acquisition timeout fails closed for both broadcast and subscription', async () => {
    const sCust = await connectRealtime(baseUrl, custToken);
    const sAdm = await connectRealtime(baseUrl, adminToken);
    openSockets.push(sCust, sAdm);
    expect(await emitWithAck(sCust, 'join_order_location', { orderType: 'RIDE', orderId: rideId })).toEqual({
      ok: true,
      room: `location:order:RIDE:${rideId}`,
    });

    const receivedWhileLocked: unknown[] = [];
    sCust.on('captain.location_updated', (p) => receivedWhileLocked.push(p));

    const lockHeld = createBarrier();
    const releaseLock = createBarrier();
    const holderPromise = externalPrisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('basyta.admin_location_permission_coordination'), 1)`;
      lockHeld.release();
      await releaseLock.promise;
    });

    await lockHeld.promise;

    broadcaster.setLockTimeoutForTesting(50);
    gateway.setLockTimeoutForTesting(50);

    const emitted = await broadcaster.broadcastLocationUpdated({
      orderType: OrderType.RIDE,
      orderId: rideId,
      trackingSessionId: randomUUID(),
      locationSequence: 4n,
      latitude: 30.654,
      longitude: 31.154,
      accuracyMeters: 10,
      speedMps: 5,
      headingDegrees: 90,
      capturedAt: new Date(),
      receivedAt: new Date(),
      recoveredFromStale: false,
    });
    expect(emitted).toBe(false);
    expect(receivedWhileLocked).toHaveLength(0);

    const joinAck = await emitWithAck<{ ok: boolean; code?: string }>(sAdm, 'join_admin_locations');
    expect(joinAck).toEqual({ ok: false, code: 'COORDINATION_UNAVAILABLE' });

    releaseLock.release();
    await holderPromise;
  });

  async function assertBlockedWhileShareHeld(
    runMutation: (tx: Parameters<Parameters<typeof externalPrisma.$transaction>[0]>[0]) => Promise<void>,
  ): Promise<void> {
    const shareHeld = createBarrier();
    const releaseShare = createBarrier();
    const sharePromise = prisma.$transaction(async (tx) => {
      await acquireAdminLocationPermissionSharedLock(tx, 5000);
      shareHeld.release();
      await releaseShare.promise;
    });

    await shareHeld.promise;

    let mutationCompleted = false;
    const mutPromise = externalPrisma
      .$transaction(async (tx) => {
        await runMutation(tx);
      })
      .then(() => {
        mutationCompleted = true;
      });

    await new Promise((r) => setTimeout(r, 80));
    expect(mutationCompleted).toBe(false);

    releaseShare.release();
    await Promise.all([sharePromise, mutPromise]);
    expect(mutationCompleted).toBe(true);
  }

  it('Test H (Phase 11.3.3.5): All trigger events on admin_role_permissions, users, admin_roles, and admin_permissions serialize with SHARE lock', async () => {
    const tempRole = await prisma.adminRole.create({
      data: { code: `P11335_R_${runId}`, nameAr: 'دور مؤقت', nameEn: 'Temp Role' },
    });
    const tempPerm1 = await prisma.adminPermission.create({
      data: { code: `p11335:perm1:${runId}`, description: 'Temp perm 1' },
    });
    const tempPerm2 = await prisma.adminPermission.create({
      data: { code: `p11335:perm2:${runId}`, description: 'Temp perm 2' },
    });
    const tempAdminId = randomUUID();
    const tempCustId = randomUUID();

    try {
      // A. admin_role_permissions: INSERT, UPDATE, DELETE
      await assertBlockedWhileShareHeld(async (tx) => {
        await tx.$executeRawUnsafe(
          `INSERT INTO "admin_role_permissions" ("role_id", "permission_id") VALUES ($1::uuid, $2::uuid)`,
          tempRole.id,
          tempPerm1.id,
        );
      });
      await assertBlockedWhileShareHeld(async (tx) => {
        await tx.$executeRawUnsafe(
          `UPDATE "admin_role_permissions" SET "permission_id" = $1::uuid WHERE "role_id" = $2::uuid AND "permission_id" = $3::uuid`,
          tempPerm2.id,
          tempRole.id,
          tempPerm1.id,
        );
      });
      await assertBlockedWhileShareHeld(async (tx) => {
        await tx.$executeRawUnsafe(
          `DELETE FROM "admin_role_permissions" WHERE "role_id" = $1::uuid AND "permission_id" = $2::uuid`,
          tempRole.id,
          tempPerm2.id,
        );
      });

      // B. users: ADMIN INSERT, ADMIN->CUSTOMER, CUSTOMER->ADMIN, ACTIVE<->SUSPENDED, admin_role_id, ADMIN DELETE
      await assertBlockedWhileShareHeld(async (tx) => {
        await tx.$executeRawUnsafe(
          `INSERT INTO "users" ("id", "email", "role", "status", "admin_role_id", "updated_at") VALUES ($1::uuid, $2, 'ADMIN'::"UserRole", 'ACTIVE'::"UserStatus", $3::uuid, NOW())`,
          tempAdminId,
          `p11335-adm-${runId}@basyta.local`,
          tempRole.id,
        );
      });
      await assertBlockedWhileShareHeld(async (tx) => {
        await tx.$executeRawUnsafe(
          `UPDATE "users" SET "status" = 'SUSPENDED'::"UserStatus" WHERE "id" = $1::uuid`,
          tempAdminId,
        );
      });
      await assertBlockedWhileShareHeld(async (tx) => {
        await tx.$executeRawUnsafe(
          `UPDATE "users" SET "status" = 'ACTIVE'::"UserStatus" WHERE "id" = $1::uuid`,
          tempAdminId,
        );
      });
      await assertBlockedWhileShareHeld(async (tx) => {
        await tx.$executeRawUnsafe(
          `UPDATE "users" SET "admin_role_id" = $1::uuid WHERE "id" = $2::uuid`,
          emptyRoleId,
          tempAdminId,
        );
      });
      await assertBlockedWhileShareHeld(async (tx) => {
        await tx.$executeRawUnsafe(
          `UPDATE "users" SET "role" = 'CUSTOMER'::"UserRole", "admin_role_id" = NULL WHERE "id" = $1::uuid`,
          tempAdminId,
        );
      });
      await assertBlockedWhileShareHeld(async (tx) => {
        await tx.$executeRawUnsafe(
          `UPDATE "users" SET "role" = 'ADMIN'::"UserRole", "admin_role_id" = $1::uuid WHERE "id" = $2::uuid`,
          tempRole.id,
          tempAdminId,
        );
      });

      // Non-ADMIN INSERT and DELETE must NOT block on admin coordination SHARE lock
      const shareHeld = createBarrier();
      const releaseShare = createBarrier();
      const shareTx = prisma.$transaction(async (tx) => {
        await acquireAdminLocationPermissionSharedLock(tx, 5000);
        shareHeld.release();
        await releaseShare.promise;
      });
      await shareHeld.promise;

      await externalPrisma.$executeRawUnsafe(
        `INSERT INTO "users" ("id", "phone", "role", "status", "updated_at") VALUES ($1::uuid, $2, 'CUSTOMER'::"UserRole", 'ACTIVE'::"UserStatus", NOW())`,
        tempCustId,
        `+201999${runId}`,
      );
      await externalPrisma.$executeRawUnsafe(`DELETE FROM "users" WHERE "id" = $1::uuid`, tempCustId);

      releaseShare.release();
      await shareTx;

      // C. admin_roles: UPDATE & DELETE (verify ON DELETE SET NULL on tempAdminId & CASCADE on admin_role_permissions)
      await prisma.adminRolePermission.create({ data: { roleId: tempRole.id, permissionId: tempPerm1.id } });
      await assertBlockedWhileShareHeld(async (tx) => {
        await tx.$executeRawUnsafe(
          `UPDATE "admin_roles" SET "name_en" = 'Temp Role Updated' WHERE "id" = $1::uuid`,
          tempRole.id,
        );
      });
      await assertBlockedWhileShareHeld(async (tx) => {
        await tx.$executeRawUnsafe(`DELETE FROM "admin_roles" WHERE "id" = $1::uuid`, tempRole.id);
      });
      const afterRoleDel = await prisma.user.findUniqueOrThrow({ where: { id: tempAdminId } });
      expect(afterRoleDel.adminRoleId).toBeNull();
      expect(await prisma.adminRolePermission.count({ where: { roleId: tempRole.id } })).toBe(0);

      // ADMIN DELETE
      await assertBlockedWhileShareHeld(async (tx) => {
        await tx.$executeRawUnsafe(`DELETE FROM "users" WHERE "id" = $1::uuid`, tempAdminId);
      });

      // D. admin_permissions: UPDATE & DELETE (verify CASCADE on admin_role_permissions)
      const tempRole2 = await prisma.adminRole.create({
        data: { code: `P11335_R2_${runId}`, nameAr: 'دور ٢', nameEn: 'Temp Role 2' },
      });
      await prisma.adminRolePermission.create({ data: { roleId: tempRole2.id, permissionId: tempPerm1.id } });
      await assertBlockedWhileShareHeld(async (tx) => {
        await tx.$executeRawUnsafe(
          `UPDATE "admin_permissions" SET "description" = 'Updated desc' WHERE "id" = $1::uuid`,
          tempPerm1.id,
        );
      });
      await assertBlockedWhileShareHeld(async (tx) => {
        await tx.$executeRawUnsafe(`DELETE FROM "admin_permissions" WHERE "id" = $1::uuid`, tempPerm1.id);
      });
      expect(await prisma.adminRolePermission.count({ where: { permissionId: tempPerm1.id } })).toBe(0);
      await prisma.adminRole.delete({ where: { id: tempRole2.id } });
    } finally {
      await prisma.user.deleteMany({ where: { id: { in: [tempAdminId, tempCustId] } } });
      await prisma.adminRolePermission.deleteMany({ where: { roleId: tempRole.id } });
      await prisma.adminRole.deleteMany({ where: { id: tempRole.id } });
      await prisma.adminPermission.deleteMany({ where: { id: { in: [tempPerm1.id, tempPerm2.id] } } });
    }
  });

  it('Test I (Phase 11.3.3.5): TRUNCATE denied for non-owner roles and BEFORE TRUNCATE trigger coordinates owner TRUNCATE', async () => {
    // 1. Non-owner runtime role cannot TRUNCATE protected tables (tested inside rolled-back tx)
    await expect(
      externalPrisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`CREATE ROLE p11335_runtime_ro NOLOGIN`);
        await tx.$executeRawUnsafe(`SET LOCAL ROLE p11335_runtime_ro`);
        await tx.$executeRawUnsafe(`TRUNCATE TABLE "public"."admin_role_permissions"`);
      }),
    ).rejects.toThrow(/permission denied/i);

    // 2. Owner/superuser TRUNCATE is serialized by BEFORE TRUNCATE trigger (rolled back so 0 data modified)
    const shareHeld = createBarrier();
    const releaseShare = createBarrier();
    const sharePromise = prisma.$transaction(async (tx) => {
      await acquireAdminLocationPermissionSharedLock(tx, 5000);
      shareHeld.release();
      await releaseShare.promise;
    });
    await shareHeld.promise;

    let truncAttemptFinished = false;
    const truncPromise = externalPrisma
      .$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`TRUNCATE TABLE "public"."admin_role_permissions"`);
        throw new Error('INTENTIONAL_ROLLBACK_NO_DATA_LOSS');
      })
      .catch((err) => {
        truncAttemptFinished = true;
        return err;
      });

    await new Promise((r) => setTimeout(r, 80));
    expect(truncAttemptFinished).toBe(false);

    releaseShare.release();
    await sharePromise;
    await truncPromise;
    expect(truncAttemptFinished).toBe(true);
    // Verify monitoring:locations:read still intact
    const permStillThere = await prisma.adminRolePermission.findUnique({
      where: { roleId_permissionId: { roleId: locRoleId, permissionId: locPermId } },
    });
    expect(permStillThere).not.toBeNull();
  });

  it('Test J (Phase 11.3.3.5): Explicit ROLLBACK releases EXCLUSIVE lock without timeout and preserves permission state; COMMIT persists it', async () => {
    const sAdm = await connectRealtime(baseUrl, adminToken);
    openSockets.push(sAdm);
    expect(await emitWithAck(sAdm, 'join_admin_locations')).toEqual({ ok: true, room: 'admin:locations' });

    // 1. ROLLBACK test
    const exHeld = createBarrier();
    const triggerRollback = createBarrier();
    const rollbackTx = externalPrisma
      .$transaction(async (tx) => {
        await tx.$executeRawUnsafe(
          `DELETE FROM "admin_role_permissions" WHERE "role_id" = $1::uuid AND "permission_id" = $2::uuid`,
          locRoleId,
          locPermId,
        );
        exHeld.release();
        await triggerRollback.promise;
        throw new Error('EXPLICIT_ROLLBACK_TEST');
      })
      .catch(() => 'ROLLED_BACK');

    await exHeld.promise;

    let shareAcquired = false;
    const shareWait = prisma
      .$transaction(async (tx) => {
        await acquireAdminLocationPermissionSharedLock(tx, 5000);
        shareAcquired = true;
        return tx.adminRolePermission.findUnique({
          where: { roleId_permissionId: { roleId: locRoleId, permissionId: locPermId } },
        });
      });

    await new Promise((r) => setTimeout(r, 80));
    expect(shareAcquired).toBe(false);

    triggerRollback.release();
    expect(await rollbackTx).toBe('ROLLED_BACK');
    const rowAfterRollback = await shareWait;
    expect(shareAcquired).toBe(true);
    expect(rowAfterRollback).not.toBeNull();

    // Admin still receives GPS broadcast because rollback did not revoke permission
    const admGps = waitForEvent<Record<string, unknown>>(sAdm, 'captain.location_updated');
    expect(
      await broadcaster.broadcastLocationUpdated({
        orderType: OrderType.RIDE,
        orderId: rideId,
        trackingSessionId: randomUUID(),
        locationSequence: 10n,
        latitude: 30.655,
        longitude: 31.155,
        accuracyMeters: 10,
        speedMps: 5,
        headingDegrees: 90,
        capturedAt: new Date(),
        receivedAt: new Date(),
        recoveredFromStale: false,
      }),
    ).toBe(true);
    expect((await admGps).eventName).toBe('captain.location_updated');

    // 2. COMMIT control test
    const exHeld2 = createBarrier();
    const triggerCommit = createBarrier();
    const commitTx = externalPrisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(
        `DELETE FROM "admin_role_permissions" WHERE "role_id" = $1::uuid AND "permission_id" = $2::uuid`,
        locRoleId,
        locPermId,
      );
      exHeld2.release();
      await triggerCommit.promise;
    });

    await exHeld2.promise;

    let shareAcquired2 = false;
    const shareWait2 = prisma.$transaction(async (tx) => {
      await acquireAdminLocationPermissionSharedLock(tx, 5000);
      shareAcquired2 = true;
      return tx.adminRolePermission.findUnique({
        where: { roleId_permissionId: { roleId: locRoleId, permissionId: locPermId } },
      });
    });

    await new Promise((r) => setTimeout(r, 80));
    expect(shareAcquired2).toBe(false);

    triggerCommit.release();
    await commitTx;
    const rowAfterCommit = await shareWait2;
    expect(shareAcquired2).toBe(true);
    expect(rowAfterCommit).toBeNull();
  });
});
