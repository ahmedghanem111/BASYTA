process.env.NODE_ENV = 'test';
process.env.API_PORT = '4100';
process.env.DATABASE_URL = 'postgresql://basyta_dev:basyta_local_dev_password_2026@127.0.0.1:5435/basyta_dev?schema=public';
process.env.CORS_ORIGINS = 'http://localhost:5180';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-min-16-chars';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-min-16-chars';
process.env.OTP_HMAC_SECRET_CURRENT = 'test-hmac-secret-minimum-32-characters';

import { INestApplication, ValidationPipe, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { CaptainApprovalStatus, CaptainAvailability, OrderType, UserRole, UserStatus, VehicleType } from '@prisma/client';
import { io, Socket } from 'socket.io-client';
import request from 'supertest';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { AppModule } = require('../src/app.module') as typeof import('../src/app.module');
import { hashPasswordScrypt, signJwtHs256 } from '../src/common/crypto/crypto.util';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { RateLimitGuard } from '../src/common/guards/rate-limit.guard';
import { MockSmsProvider, SMS_PROVIDER } from '../src/modules/auth/providers/sms.provider';
import { ConnectionRegistryService } from '../src/modules/realtime/connection-registry.service';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Phase 11.1 Realtime Gateway & Auth (Socket.IO E2E on basyta_dev)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let smsProvider: MockSmsProvider;
  let rateLimitGuard: RateLimitGuard;
  let registry: ConnectionRegistryService;
  let baseUrl: string;

  const runId = Date.now().toString().slice(-6);
  const cust1Phone = `+201711${runId}`;
  const cust2Phone = `+201722${runId}`;
  const capPhone = `+201733${runId}`;
  const suspendedPhone = `+201744${runId}`;
  const monitorEmail = `p11_mon_${runId}@basyta.test`;
  const supportEmail = `p11_sup_${runId}@basyta.test`;
  const adminPass = 'AdminStrong#Password2026';

  let cust1Token = '';
  let cust1Refresh = '';
  let cust2Token = '';
  let capToken = '';
  let suspendedToken = '';
  let monitorToken = '';
  let supportToken = '';
  let cust1Id = '';
  let cust2Id = '';
  let capId = '';
  let suspendedId = '';
  let monitorId = '';
  let supportId = '';
  let monitorPermId = '';
  let areaId = '';
  let zoneId = '';
  let destPointId = '';
  let rideRouteId = '';
  let rideId = '';

  async function otpLogin(phone: string, role: 'CUSTOMER' | 'CAPTAIN') {
    rateLimitGuard.resetAll();
    await request(app.getHttpServer()).post('/api/v1/auth/otp/request').send({ phone, role }).expect(200);
    const otp = smsProvider.getLastOtpForTesting(phone)!;
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/otp/verify')
      .send({ phone, otp, role })
      .expect(200);
    return {
      accessToken: res.body.accessToken as string,
      refreshToken: res.body.refreshToken as string,
      userId: res.body.user.id as string,
    };
  }

  function connectSocket(token?: string): Promise<{ socket: Socket; connectedPayload?: unknown; errorCode?: string }> {
    return new Promise((resolve) => {
      const socket = io(`${baseUrl}/realtime`, {
        transports: ['websocket'],
        forceNew: true,
        reconnection: false,
        auth: token ? { token } : undefined,
      });

      let settled = false;
      const finish = (res: { socket: Socket; connectedPayload?: unknown; errorCode?: string }) => {
        if (settled) return;
        settled = true;
        resolve(res);
      };

      socket.on('realtime:connected', (payload) => {
        socket.off('realtime:error');
        finish({ socket, connectedPayload: payload });
      });
      socket.on('realtime:error', (err: { code?: string }) => {
        socket.disconnect();
        finish({ socket, errorCode: err?.code ?? 'UNKNOWN' });
      });
      socket.on('connect_error', () => {
        socket.disconnect();
        finish({ socket, errorCode: 'CONNECT_ERROR' });
      });
      setTimeout(() => {
        if (!settled) {
          socket.disconnect();
          finish({ socket, errorCode: 'TIMEOUT' });
        }
      }, 4000);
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
    registry = app.get(ConnectionRegistryService);

    // Ensure monitoring:orders:read permission exists for test admin
    const monPerm = await prisma.adminPermission.upsert({
      where: { code: 'monitoring:orders:read' },
      update: {},
      create: { code: 'monitoring:orders:read', description: 'Live active orders monitoring' },
    });
    monitorPermId = monPerm.id;

    const superRole = await prisma.adminRole.findUniqueOrThrow({ where: { code: 'SUPER_ADMIN' } });
    await prisma.adminRolePermission.upsert({
      where: { roleId_permissionId: { roleId: superRole.id, permissionId: monitorPermId } },
      update: {},
      create: { roleId: superRole.id, permissionId: monitorPermId },
    });
    const supportRole = await prisma.adminRole.findUniqueOrThrow({ where: { code: 'SUPPORT_AGENT' } });

    const passwordHash = await hashPasswordScrypt(adminPass);
    const [monUser, supUser] = await Promise.all([
      prisma.user.create({ data: { email: monitorEmail, passwordHash, role: UserRole.ADMIN, adminRoleId: superRole.id } }),
      prisma.user.create({ data: { email: supportEmail, passwordHash, role: UserRole.ADMIN, adminRoleId: supportRole.id } }),
    ]);
    monitorId = monUser.id;
    supportId = supUser.id;

    monitorToken = (
      await request(app.getHttpServer()).post('/api/v1/auth/admin/login').send({ email: monitorEmail, password: adminPass }).expect(200)
    ).body.accessToken;
    supportToken = (
      await request(app.getHttpServer()).post('/api/v1/auth/admin/login').send({ email: supportEmail, password: adminPass }).expect(200)
    ).body.accessToken;

    const c1 = await otpLogin(cust1Phone, 'CUSTOMER');
    cust1Token = c1.accessToken;
    cust1Refresh = c1.refreshToken;
    cust1Id = c1.userId;

    const c2 = await otpLogin(cust2Phone, 'CUSTOMER');
    cust2Token = c2.accessToken;
    cust2Id = c2.userId;

    const susp = await otpLogin(suspendedPhone, 'CUSTOMER');
    suspendedToken = susp.accessToken;
    suspendedId = susp.userId;
    await prisma.user.update({ where: { id: suspendedId }, data: { status: UserStatus.SUSPENDED } });

    const cap = await otpLogin(capPhone, 'CAPTAIN');
    capToken = cap.accessToken;
    capId = cap.userId;
    await request(app.getHttpServer())
      .post('/api/v1/captains/apply')
      .set('Authorization', `Bearer ${capToken}`)
      .send({ fullName: 'Cap P11', vehicleType: VehicleType.MOTORCYCLE })
      .expect(201);
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/captains/${capId}/decision`)
      .set('Authorization', `Bearer ${monitorToken}`)
      .send({ approvalStatus: CaptainApprovalStatus.APPROVED })
      .expect(200);
    await request(app.getHttpServer())
      .patch('/api/v1/captains/me/availability')
      .set('Authorization', `Bearer ${capToken}`)
      .send({ availability: CaptainAvailability.AVAILABLE })
      .expect(200);

    // Create geography + ride + assign captain
    areaId = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/areas')
        .set('Authorization', `Bearer ${monitorToken}`)
        .send({ nameAr: 'منطقة ١١', nameEn: 'Area 11', centerLat: 30.75, centerLng: 31.25 })
        .expect(201)
    ).body.id;
    zoneId = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/zones')
        .set('Authorization', `Bearer ${monitorToken}`)
        .send({
          areaId,
          nameAr: 'نطاق ١١',
          nameEn: 'Zone 11',
          priority: 10,
          boundaryGeoJson: {
            type: 'Polygon',
            coordinates: [[[31.20, 30.70], [31.30, 30.70], [31.30, 30.80], [31.20, 30.80], [31.20, 30.70]]],
          },
        })
        .expect(201)
    ).body.id;
    destPointId = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/destinations')
        .set('Authorization', `Bearer ${monitorToken}`)
        .send({ areaId, zoneId, nameAr: 'نقطة ١١', nameEn: 'Point 11', lat: 30.76, lng: 31.26 })
        .expect(201)
    ).body.id;
    rideRouteId = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/routes')
        .set('Authorization', `Bearer ${monitorToken}`)
        .send({ areaId, originZoneId: zoneId, destinationPointId: destPointId, serviceType: OrderType.RIDE, fareAmount: 40.0 })
        .expect(201)
    ).body.id;

    rideId = (
      await request(app.getHttpServer())
        .post('/api/v1/orders/rides')
        .set('Authorization', `Bearer ${cust1Token}`)
        .send({ pickupLat: 30.75, pickupLng: 31.25, destinationPointId: destPointId })
        .expect(201)
    ).body.id;

    await request(app.getHttpServer())
      .post(`/api/v1/captain/orders/offers/RIDE/${rideId}/accept`)
      .set('Authorization', `Bearer ${capToken}`)
      .expect(200);
  });

  afterAll(async () => {
    const userIds = [cust1Id, cust2Id, capId, suspendedId, monitorId, supportId].filter(Boolean);
    if (capId) await prisma.captainActiveAssignment.deleteMany({ where: { captainId: capId } });
    if (cust1Id) await prisma.rideOrder.deleteMany({ where: { customerId: cust1Id } });
    if (rideRouteId) await prisma.route.deleteMany({ where: { id: rideRouteId } });
    if (destPointId) await prisma.servicePoint.deleteMany({ where: { id: destPointId } });
    if (zoneId) await prisma.serviceZone.deleteMany({ where: { id: zoneId } });
    if (areaId) await prisma.serviceArea.deleteMany({ where: { id: areaId } });
    await prisma.otpChallenge.deleteMany({ where: { phone: { in: [cust1Phone, cust2Phone, capPhone, suspendedPhone] } } });
    if (userIds.length > 0) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('enforces handshake JWT authentication, suspended account rejection, and session revocation', async () => {
    const missing = await connectSocket();
    expect(missing.errorCode).toBe('UNAUTHORIZED');

    const invalid = await connectSocket('invalid.jwt.token');
    expect(invalid.errorCode).toBe('INVALID_OR_EXPIRED_TOKEN');

    const expiredJwt = signJwtHs256({ sub: cust1Id, role: UserRole.CUSTOMER }, process.env.JWT_ACCESS_SECRET!, -10);
    const expired = await connectSocket(expiredJwt);
    expect(expired.errorCode).toBe('INVALID_OR_EXPIRED_TOKEN');

    const suspended = await connectSocket(suspendedToken);
    expect(suspended.errorCode).toBe('ACCOUNT_SUSPENDED_OR_MISSING');

    const valid = await connectSocket(cust1Token);
    expect(valid.connectedPayload).toMatchObject({ userId: cust1Id, role: UserRole.CUSTOMER });
    valid.socket.disconnect();
  });

  it('enforces 5-connection limit, cleanup on disconnect, and rejects 6th / concurrent overflow', async () => {
    const results = await Promise.all(Array.from({ length: 7 }, () => connectSocket(cust2Token)));
    const connected = results.filter((r) => r.connectedPayload !== undefined);
    const rejected = results.filter((r) => r.errorCode === 'CONNECTION_LIMIT_EXCEEDED');

    expect(connected).toHaveLength(5);
    expect(rejected).toHaveLength(2);
    expect(registry.getActiveCount(cust2Id)).toBe(5);

    // Disconnect 1 socket -> frees a slot
    connected[0]!.socket.disconnect();
    await new Promise((r) => setTimeout(r, 100));
    expect(registry.getActiveCount(cust2Id)).toBe(4);

    const extra = await connectSocket(cust2Token);
    expect(extra.connectedPayload).toBeDefined();
    extra.socket.disconnect();
    for (const c of connected.slice(1)) c.socket.disconnect();
    await new Promise((r) => setTimeout(r, 100));
  });

  it('enforces room authorization, JWT expiration while connected, and logout invalidation', async () => {
    const c1 = await connectSocket(cust1Token);
    const c2 = await connectSocket(cust2Token);
    const cap = await connectSocket(capToken);
    const mon = await connectSocket(monitorToken);
    const sup = await connectSocket(supportToken);

    // Customer 1 joins own order; Customer 2 is rejected
    const c1Join = await c1.socket.emitWithAck('join_order', { orderType: OrderType.RIDE, orderId: rideId });
    expect(c1Join).toEqual({ ok: true, room: `order:RIDE:${rideId}` });

    const c2Join = await c2.socket.emitWithAck('join_order', { orderType: OrderType.RIDE, orderId: rideId });
    expect(c2Join).toEqual({ ok: false, code: 'FORBIDDEN_ORDER_ROOM' });

    const c2UserJoin = await c2.socket.emitWithAck('join_user_room', { userId: cust1Id });
    expect(c2UserJoin).toEqual({ ok: false, code: 'FORBIDDEN_USER_ROOM' });

    // Captain joins assigned order
    const capJoin = await cap.socket.emitWithAck('join_order', { orderType: OrderType.RIDE, orderId: rideId });
    expect(capJoin).toEqual({ ok: true, room: `order:RIDE:${rideId}` });

    // Admin monitoring requires explicit monitoring:orders:read permission
    const monJoin = await mon.socket.emitWithAck('join_monitoring');
    expect(monJoin).toEqual({ ok: true, room: 'admin:monitoring' });

    const supJoin = await sup.socket.emitWithAck('join_monitoring');
    expect(supJoin).toEqual({ ok: false, code: 'FORBIDDEN_MONITORING_PERMISSION' });

    // Logout invalidation disconnects active sockets for that session
    const disconnectPromise = new Promise<void>((resolve) => {
      c1.socket.on('disconnect', () => resolve());
    });
    await request(app.getHttpServer()).post('/api/v1/auth/logout').send({ refreshToken: cust1Refresh }).expect(200);
    await disconnectPromise;

    // Reconnecting with revoked session token must fail
    const afterLogout = await connectSocket(cust1Token);
    expect(afterLogout.errorCode).toBe('SESSION_REVOKED');

    // Short-lived JWT expiring while connected is caught on next event -> emits realtime:error & disconnects
    const shortJwt = signJwtHs256({ sub: cust2Id, role: UserRole.CUSTOMER }, process.env.JWT_ACCESS_SECRET!, 1);
    const shortSock = await connectSocket(shortJwt);
    expect(shortSock.connectedPayload).toBeDefined();
    await new Promise((r) => setTimeout(r, 1200));
    const errPromise = new Promise<{ code?: string }>((resolve) => {
      shortSock.socket.once('realtime:error', (err: { code?: string }) => resolve(err));
    });
    const expDisconnectPromise = new Promise<void>((resolve) => {
      shortSock.socket.once('disconnect', () => resolve());
    });
    shortSock.socket.emit('join_user_room', { userId: cust2Id });
    const expErr = await errPromise;
    await expDisconnectPromise;
    expect(expErr.code).toBe('INVALID_OR_EXPIRED_TOKEN');

    c2.socket.disconnect();
    cap.socket.disconnect();
    mon.socket.disconnect();
    sup.socket.disconnect();
    shortSock.socket.disconnect();
  });
});
