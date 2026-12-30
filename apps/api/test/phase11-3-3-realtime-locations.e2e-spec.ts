process.env.NODE_ENV = 'test';
process.env.API_PORT = '4103';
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
  UserRole,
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
import { OutboxWorkerService } from '../src/modules/orders/events/outbox-worker.service';
import { ConnectionRegistryService } from '../src/modules/realtime/connection-registry.service';
import { RealtimeGateway } from '../src/modules/realtime/realtime.gateway';
import { TrackingStalenessService } from '../src/modules/tracking/tracking-staleness.service';
import { PrismaService } from '../src/prisma/prisma.service';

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

describe('Phase 11.3.3 Realtime Location Rooms & Broadcasting (E2E on basyta_dev)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let smsProvider: MockSmsProvider;
  let rateLimitGuard: RateLimitGuard;
  let stalenessSvc: TrackingStalenessService;
  let gateway: RealtimeGateway;
  let outboxWorker: OutboxWorkerService;
  let registry: ConnectionRegistryService;
  let baseUrl: string;

  const runId = Date.now().toString().slice(-6);
  const cust1Phone = `+201911${runId}`;
  const cust2Phone = `+201922${runId}`;
  const cap1Phone = `+201933${runId}`;
  const cap2Phone = `+201944${runId}`;
  const locAdminEmail = `p1133-loc-${runId}@basyta.local`;
  const ordAdminEmail = `p1133-ord-${runId}@basyta.local`;
  const adminPass = 'AdminPass#12345';

  let cust1Token = '';
  let cust1Refresh = '';
  let cust2Token = '';
  let cap1Token = '';
  let cap2Token = '';
  let locAdminToken = '';
  let ordAdminToken = '';

  let cust1Id = '';
  let cust2Id = '';
  let cap1Id = '';
  let cap2Id = '';
  let locAdminId = '';
  let ordAdminId = '';
  let locRoleId = '';
  let ordRoleId = '';

  let areaId = '';
  let zoneId = '';
  let destPointId = '';
  let rideRouteId = '';
  let deliveryRouteId = '';
  const createdRideIds: string[] = [];
  const createdDeliveryIds: string[] = [];
  const openSockets: Socket[] = [];

  async function otpLogin(phone: string, role: 'CUSTOMER' | 'CAPTAIN') {
    await request(app.getHttpServer()).post('/api/v1/auth/otp/request').send({ phone, role }).expect(200);
    const otp = smsProvider.getLastOtpForTesting(phone)!;
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/otp/verify')
      .send({ phone, otp, role })
      .expect(200);
    return {
      token: res.body.accessToken as string,
      refreshToken: res.body.refreshToken as string,
      userId: res.body.user.id as string,
    };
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
    smsProvider = app.get(SMS_PROVIDER) as MockSmsProvider;
    rateLimitGuard = app.get(RateLimitGuard);
    stalenessSvc = app.get(TrackingStalenessService);
    gateway = app.get(RealtimeGateway);
    outboxWorker = app.get(OutboxWorkerService);
    registry = app.get(ConnectionRegistryService);
    rateLimitGuard.resetAll();

    const locPerm = await prisma.adminPermission.upsert({
      where: { code: 'monitoring:locations:read' },
      create: { code: 'monitoring:locations:read', description: 'Monitor captain live GPS' },
      update: {},
    });
    const ordPerm = await prisma.adminPermission.upsert({
      where: { code: 'monitoring:orders:read' },
      create: { code: 'monitoring:orders:read', description: 'Monitor order statuses' },
      update: {},
    });

    const locRole = await prisma.adminRole.create({
      data: { code: `P1133_LOC_${runId}`, nameAr: 'مراقبة المواقع', nameEn: 'P1133 Location Monitor' },
    });
    locRoleId = locRole.id;
    await prisma.adminRolePermission.create({
      data: { roleId: locRoleId, permissionId: locPerm.id },
    });

    const ordRole = await prisma.adminRole.create({
      data: { code: `P1133_ORD_${runId}`, nameAr: 'مراقبة الطلبات فقط', nameEn: 'P1133 Orders Only' },
    });
    ordRoleId = ordRole.id;
    await prisma.adminRolePermission.create({
      data: { roleId: ordRoleId, permissionId: ordPerm.id },
    });

    const passHash = await hashPasswordScrypt(adminPass);
    const locAdmin = await prisma.user.create({
      data: { email: locAdminEmail, passwordHash: passHash, role: UserRole.ADMIN, adminRoleId: locRoleId },
    });
    locAdminId = locAdmin.id;

    const ordAdmin = await prisma.user.create({
      data: { email: ordAdminEmail, passwordHash: passHash, role: UserRole.ADMIN, adminRoleId: ordRoleId },
    });
    ordAdminId = ordAdmin.id;

    const superRole = await prisma.adminRole.findUniqueOrThrow({ where: { code: 'SUPER_ADMIN' } });
    const superAdmin = await prisma.user.create({
      data: { email: `p1133-sup-${runId}@basyta.local`, passwordHash: passHash, role: UserRole.ADMIN, adminRoleId: superRole.id },
    });
    const superToken = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/admin/login')
        .send({ email: `p1133-sup-${runId}@basyta.local`, password: adminPass })
        .expect(200)
    ).body.accessToken as string;

    locAdminToken = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/admin/login')
        .send({ email: locAdminEmail, password: adminPass })
        .expect(200)
    ).body.accessToken;

    ordAdminToken = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/admin/login')
        .send({ email: ordAdminEmail, password: adminPass })
        .expect(200)
    ).body.accessToken;

    const c1 = await otpLogin(cust1Phone, 'CUSTOMER');
    cust1Token = c1.token;
    cust1Refresh = c1.refreshToken;
    cust1Id = c1.userId;

    const c2 = await otpLogin(cust2Phone, 'CUSTOMER');
    cust2Token = c2.token;
    cust2Id = c2.userId;

    const k1 = await otpLogin(cap1Phone, 'CAPTAIN');
    cap1Token = k1.token;
    cap1Id = k1.userId;
    await request(app.getHttpServer())
      .post('/api/v1/captains/apply')
      .set('Authorization', `Bearer ${cap1Token}`)
      .send({ fullName: 'Cap1 11.3.3', vehicleType: VehicleType.MOTORCYCLE })
      .expect(201);
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/captains/${cap1Id}/decision`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({ approvalStatus: CaptainApprovalStatus.APPROVED })
      .expect(200);
    await request(app.getHttpServer())
      .patch('/api/v1/captains/me/availability')
      .set('Authorization', `Bearer ${cap1Token}`)
      .send({ availability: CaptainAvailability.AVAILABLE })
      .expect(200);

    const k2 = await otpLogin(cap2Phone, 'CAPTAIN');
    cap2Token = k2.token;
    cap2Id = k2.userId;
    await request(app.getHttpServer())
      .post('/api/v1/captains/apply')
      .set('Authorization', `Bearer ${cap2Token}`)
      .send({ fullName: 'Cap2 11.3.3', vehicleType: VehicleType.MOTORCYCLE })
      .expect(201);

    areaId = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/areas')
        .set('Authorization', `Bearer ${superToken}`)
        .send({ nameAr: 'منطقة ١١.٣.٣', nameEn: 'Area 11.3.3', centerLat: 30.65, centerLng: 31.15 })
        .expect(201)
    ).body.id;

    zoneId = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/zones')
        .set('Authorization', `Bearer ${superToken}`)
        .send({
          areaId,
          nameAr: 'نطاق ١١.٣.٣',
          nameEn: 'Zone 11.3.3',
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
        .send({ areaId, zoneId, nameAr: 'نقطة ١١.٣.٣', nameEn: 'Point 11.3.3', lat: 30.66, lng: 31.16 })
        .expect(201)
    ).body.id;

    rideRouteId = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/routes')
        .set('Authorization', `Bearer ${superToken}`)
        .send({ areaId, originZoneId: zoneId, destinationPointId: destPointId, serviceType: OrderType.RIDE, fareAmount: 40.0 })
        .expect(201)
    ).body.id;

    deliveryRouteId = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/routes')
        .set('Authorization', `Bearer ${superToken}`)
        .send({ areaId, originZoneId: zoneId, destinationPointId: destPointId, serviceType: OrderType.DELIVERY, fareAmount: 50.0 })
        .expect(201)
    ).body.id;

    await prisma.user.delete({ where: { id: superAdmin.id } });
  });

  afterEach(() => {
    rateLimitGuard.resetAll();
    for (const s of openSockets.splice(0)) {
      if (s.connected) s.disconnect();
    }
  });

  afterAll(async () => {
    const userIds = [cust1Id, cust2Id, cap1Id, cap2Id, locAdminId, ordAdminId].filter(Boolean);
    const orderIds = [...createdRideIds, ...createdDeliveryIds];
    if (userIds.length > 0) {
      await prisma.captainCurrentLocation.deleteMany({ where: { captainId: { in: userIds } } });
      await prisma.locationUpdate.deleteMany({ where: { captainId: { in: userIds } } });
      await prisma.captainActiveAssignment.deleteMany({ where: { captainId: { in: userIds } } });
    }
    if (orderIds.length > 0) {
      await prisma.outboxEvent.deleteMany({ where: { aggregateId: { in: orderIds } } });
    }
    if (createdRideIds.length > 0) {
      await prisma.captainOffer.deleteMany({ where: { rideOrderId: { in: createdRideIds } } });
      await prisma.rideOrder.deleteMany({ where: { id: { in: createdRideIds } } });
    }
    if (createdDeliveryIds.length > 0) {
      await prisma.captainOffer.deleteMany({ where: { deliveryOrderId: { in: createdDeliveryIds } } });
      await prisma.deliveryOrder.deleteMany({ where: { id: { in: createdDeliveryIds } } });
    }
    if (rideRouteId || deliveryRouteId) {
      await prisma.route.deleteMany({ where: { id: { in: [rideRouteId, deliveryRouteId].filter(Boolean) } } });
    }
    if (destPointId) await prisma.servicePoint.deleteMany({ where: { id: destPointId } });
    if (zoneId) await prisma.serviceZone.deleteMany({ where: { id: zoneId } });
    if (areaId) await prisma.serviceArea.deleteMany({ where: { id: areaId } });
    await prisma.otpChallenge.deleteMany({ where: { phone: { in: [cust1Phone, cust2Phone, cap1Phone, cap2Phone] } } });
    if (userIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { actorUserId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
    if (locRoleId || ordRoleId) {
      const rIds = [locRoleId, ordRoleId].filter(Boolean);
      await prisma.adminRolePermission.deleteMany({ where: { roleId: { in: rIds } } });
      await prisma.adminRole.deleteMany({ where: { id: { in: rIds } } });
    }
    await app.close();
  });

  it('enforces room authorization, separation of monitoring permissions, limits, post-commit broadcasts, and staleness lifecycle', async () => {
    const ride = (
      await request(app.getHttpServer())
        .post('/api/v1/orders/rides')
        .set('Authorization', `Bearer ${cust1Token}`)
        .send({ pickupLat: 30.65, pickupLng: 31.15, destinationPointId: destPointId })
        .expect(201)
    ).body;
    createdRideIds.push(ride.id);

    await request(app.getHttpServer())
      .post(`/api/v1/captain/orders/offers/RIDE/${ride.id}/accept`)
      .set('Authorization', `Bearer ${cap1Token}`)
      .expect(200);

    const sCust1 = await connectRealtime(baseUrl, cust1Token);
    const sCust2 = await connectRealtime(baseUrl, cust2Token);
    const sCap1 = await connectRealtime(baseUrl, cap1Token);
    const sCap2 = await connectRealtime(baseUrl, cap2Token);
    const sLocAdmin = await connectRealtime(baseUrl, locAdminToken);
    const sOrdAdmin = await connectRealtime(baseUrl, ordAdminToken);
    openSockets.push(sCust1, sCust2, sCap1, sCap2, sLocAdmin, sOrdAdmin);

    expect(await emitWithAck(sCust1, 'join_order_location', { orderType: 'RIDE', orderId: ride.id })).toEqual({
      ok: true,
      room: `location:order:RIDE:${ride.id}`,
    });
    expect(await emitWithAck(sCust2, 'join_order_location', { orderType: 'RIDE', orderId: ride.id })).toEqual({
      ok: false,
      code: 'FORBIDDEN_LOCATION_ROOM',
    });
    expect(await emitWithAck(sCust2, 'join_order_location', { orderType: 'RIDE', orderId: randomUUID() })).toEqual({
      ok: false,
      code: 'FORBIDDEN_LOCATION_ROOM',
    });
    expect(await emitWithAck(sCap1, 'join_order_location', { orderType: 'RIDE', orderId: ride.id })).toEqual({
      ok: true,
      room: `location:order:RIDE:${ride.id}`,
    });
    expect(await emitWithAck(sCap2, 'join_order_location', { orderType: 'RIDE', orderId: ride.id })).toEqual({
      ok: false,
      code: 'FORBIDDEN_LOCATION_ROOM',
    });

    // Admin permission separation: monitoring:orders:read CANNOT join location rooms
    expect(await emitWithAck(sOrdAdmin, 'join_monitoring')).toEqual({ ok: true, room: 'admin:monitoring' });
    expect(await emitWithAck(sOrdAdmin, 'join_admin_locations')).toEqual({
      ok: false,
      code: 'FORBIDDEN_LOCATION_PERMISSION',
    });
    expect(await emitWithAck(sOrdAdmin, 'join_order_location', { orderType: 'RIDE', orderId: ride.id })).toEqual({
      ok: false,
      code: 'FORBIDDEN_LOCATION_PERMISSION',
    });
    expect(await emitWithAck(sLocAdmin, 'join_admin_locations')).toEqual({ ok: true, room: 'admin:locations' });
    expect(await emitWithAck(sLocAdmin, 'join_admin_locations')).toEqual({ ok: true, room: 'admin:locations' });

    await emitWithAck(sOrdAdmin, 'join_order', { orderType: 'RIDE', orderId: ride.id });
    const leakedEvents: unknown[] = [];
    sOrdAdmin.on('captain.location_updated', (p) => leakedEvents.push(p));
    sCust2.on('captain.location_updated', (p) => leakedEvents.push(p));

    const session1 = randomUUID();
    const session0 = randomUUID();
    const custLocPromise = waitForEvent<Record<string, unknown>>(sCust1, 'captain.location_updated');
    const adminLocPromise = waitForEvent<Record<string, unknown>>(sLocAdmin, 'captain.location_updated');

    await request(app.getHttpServer())
      .post('/api/v1/tracking/locations/batch')
      .set('Authorization', `Bearer ${cap1Token}`)
      .send({
        orderType: 'RIDE',
        orderId: ride.id,
        trackingSessionId: session1,
        points: [
          {
            locationSequence: 1,
            latitude: 30.651,
            longitude: 31.151,
            accuracyMeters: 10,
            speedMps: 5,
            capturedAt: new Date(Date.now() - 2000).toISOString(),
          },
          {
            locationSequence: 2,
            latitude: 30.652,
            longitude: 31.152,
            accuracyMeters: 90,
            capturedAt: new Date(Date.now() - 1000).toISOString(),
          },
        ],
      })
      .expect(200);

    const custEvt = await custLocPromise;
    const adminEvt = await adminLocPromise;
    expect(custEvt.eventName).toBe('captain.location_updated');
    expect(custEvt.version).toBe('1.0');
    expect(custEvt.sequence).toBe(1);
    expect((custEvt.payload as Record<string, unknown>).latitude).toBe(30.651);
    expect((custEvt.payload as Record<string, unknown>).freshnessStatus).toBe('FRESH');
    expect(adminEvt.eventId).toBe(custEvt.eventId);
    expect(leakedEvents).toHaveLength(0);

    // Duplicate, old buffered (>45s), and older session must NOT broadcast
    const unexpected: unknown[] = [];
    const onUnexpected = (p: unknown) => unexpected.push(p);
    sCust1.on('captain.location_updated', onUnexpected);

    await request(app.getHttpServer())
      .post('/api/v1/tracking/locations/batch')
      .set('Authorization', `Bearer ${cap1Token}`)
      .send({
        orderType: 'RIDE',
        orderId: ride.id,
        trackingSessionId: session1,
        points: [{ locationSequence: 1, latitude: 30.651, longitude: 31.151, accuracyMeters: 10, capturedAt: new Date(Date.now() - 2000).toISOString() }],
      })
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/tracking/locations/batch')
      .set('Authorization', `Bearer ${cap1Token}`)
      .send({
        orderType: 'RIDE',
        orderId: ride.id,
        trackingSessionId: session1,
        points: [{ locationSequence: 3, latitude: 30.653, longitude: 31.153, accuracyMeters: 10, isBuffered: true, capturedAt: new Date(Date.now() - 120_000).toISOString() }],
      })
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/tracking/locations/batch')
      .set('Authorization', `Bearer ${cap1Token}`)
      .send({
        orderType: 'RIDE',
        orderId: ride.id,
        trackingSessionId: session0,
        points: [{ locationSequence: 10, latitude: 30.649, longitude: 31.149, accuracyMeters: 10, capturedAt: new Date(Date.now() - 10_000).toISOString() }],
      })
      .expect(200);

    await new Promise((r) => setTimeout(r, 150));
    sCust1.off('captain.location_updated', onUnexpected);
    expect(unexpected).toHaveLength(0);

    // STALE transition broadcast without new GPS upload
    const currentRow = await prisma.captainCurrentLocation.findFirstOrThrow({ where: { orderId: ride.id } });
    const stalePromise = waitForEvent<Record<string, unknown>>(sCust1, 'captain.location_stale');
    await stalenessSvc.evaluateStaleness(new Date(currentRow.receivedAt.getTime() + 46_000));
    const staleEvt = await stalePromise;
    expect(staleEvt.eventName).toBe('captain.location_stale');
    expect((staleEvt.payload as Record<string, unknown>).freshnessStatus).toBe('STALE');

    // Fresh recovery broadcast
    const recPromise = waitForEvent<Record<string, unknown>>(sCust1, 'captain.location_recovered');
    await request(app.getHttpServer())
      .post('/api/v1/tracking/locations/batch')
      .set('Authorization', `Bearer ${cap1Token}`)
      .send({
        orderType: 'RIDE',
        orderId: ride.id,
        trackingSessionId: session1,
        points: [{ locationSequence: 4, latitude: 30.654, longitude: 31.154, accuracyMeters: 10, speedMps: 4, capturedAt: new Date().toISOString() }],
      })
      .expect(200);
    const recEvt = await recPromise;
    expect(recEvt.eventName).toBe('captain.location_recovered');
    expect((recEvt.payload as Record<string, unknown>).freshnessStatus).toBe('FRESH');

    // Terminal order eviction + post-cancel rejection
    gateway.evictOrderLocationRoom(OrderType.RIDE, ride.id);
    await request(app.getHttpServer())
      .post(`/api/v1/orders/RIDE/${ride.id}/cancel`)
      .set('Authorization', `Bearer ${cust1Token}`)
      .set('Idempotency-Key', `p1133-cancel-${runId}`)
      .send({ reason: 'Done' })
      .expect(200);
    expect(await emitWithAck(sCust1, 'join_order_location', { orderType: 'RIDE', orderId: ride.id })).toEqual({
      ok: false,
      code: 'ORDER_NOT_ACTIVE',
    });
  });

  it('enforces session revocation, admin suspension, and live permission revocation on location rooms', async () => {
    const deliv = (
      await request(app.getHttpServer())
        .post('/api/v1/orders/deliveries')
        .set('Authorization', `Bearer ${cust1Token}`)
        .send({
          pickupLat: 30.65,
          pickupLng: 31.15,
          destinationPointId: destPointId,
          vehicleType: VehicleType.MOTORCYCLE,
          deliveryDescription: 'Parcel 11.3.3',
          senderName: 'Sender',
          senderPhone: cust1Phone,
          receiverName: 'Receiver',
          receiverPhone: '+201099112244',
          payer: 'SENDER',
        })
        .expect(201)
    ).body;
    createdDeliveryIds.push(deliv.id);

    await request(app.getHttpServer())
      .post(`/api/v1/captain/orders/offers/DELIVERY/${deliv.id}/accept`)
      .set('Authorization', `Bearer ${cap1Token}`)
      .expect(200);

    const sCust1 = await connectRealtime(baseUrl, cust1Token);
    const sLocAdmin = await connectRealtime(baseUrl, locAdminToken);
    openSockets.push(sCust1, sLocAdmin);

    expect(await emitWithAck(sCust1, 'join_order_location', { orderType: 'DELIVERY', orderId: deliv.id })).toEqual({
      ok: true,
      room: `location:order:DELIVERY:${deliv.id}`,
    });
    expect(await emitWithAck(sLocAdmin, 'join_admin_locations')).toEqual({ ok: true, room: 'admin:locations' });

    // Logout revokes customer location access immediately
    const custErr = waitForEvent<{ code: string }>(sCust1, 'realtime:error');
    await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .send({ refreshToken: cust1Refresh })
      .expect(200);
    expect((await custErr).code).toBe('LOGOUT');

    // Revoking monitoring:locations:read in DB evicts admin from admin:locations before next broadcast
    const adminErr = waitForEvent<{ code: string }>(sLocAdmin, 'realtime:error');
    await prisma.adminRolePermission.deleteMany({ where: { roleId: locRoleId } });
    const leakedAdmin: unknown[] = [];
    sLocAdmin.on('captain.location_updated', (p) => leakedAdmin.push(p));

    await request(app.getHttpServer())
      .post('/api/v1/tracking/locations/batch')
      .set('Authorization', `Bearer ${cap1Token}`)
      .send({
        orderType: 'DELIVERY',
        orderId: deliv.id,
        trackingSessionId: randomUUID(),
        points: [{ locationSequence: 1, latitude: 30.655, longitude: 31.155, accuracyMeters: 10, capturedAt: new Date().toISOString() }],
      })
      .expect(200);

    expect((await adminErr).code).toBe('FORBIDDEN_LOCATION_PERMISSION');
    expect(leakedAdmin).toHaveLength(0);

    // Suspended customer cannot reconnect to location rooms
    await prisma.user.update({ where: { id: cust2Id }, data: { status: 'SUSPENDED' } });
    await expect(connectRealtime(baseUrl, cust2Token)).rejects.toThrow(/ACCOUNT_SUSPENDED_OR_MISSING/);

    // Release cap1 active assignment from deliv before next test
    await request(app.getHttpServer())
      .post(`/api/v1/orders/DELIVERY/${deliv.id}/cancel`)
      .set('Authorization', `Bearer ${cust1Token}`)
      .set('Idempotency-Key', `p1133-deliv-cleanup-${runId}`)
      .send({ reason: 'Cleanup delivery' })
      .expect(200);
  });

  it('evicts multi-socket admins subscribed only to location:order rooms on permission revocation and evicts via OutboxWorker on terminal order', async () => {
    // Re-grant monitoring:locations:read AND monitoring:orders:read to locRoleId for this test
    const locPerm = await prisma.adminPermission.findUniqueOrThrow({ where: { code: 'monitoring:locations:read' } });
    const ordPerm = await prisma.adminPermission.findUniqueOrThrow({ where: { code: 'monitoring:orders:read' } });
    await prisma.adminRolePermission.upsert({
      where: { roleId_permissionId: { roleId: locRoleId, permissionId: locPerm.id } },
      update: {},
      create: { roleId: locRoleId, permissionId: locPerm.id },
    });
    await prisma.adminRolePermission.upsert({
      where: { roleId_permissionId: { roleId: locRoleId, permissionId: ordPerm.id } },
      update: {},
      create: { roleId: locRoleId, permissionId: ordPerm.id },
    });

    // Log in customer again after earlier logout test
    const freshCust = await otpLogin(cust1Phone, 'CUSTOMER');
    cust1Token = freshCust.token;

    // Fresh active ride
    const ride = (
      await request(app.getHttpServer())
        .post('/api/v1/orders/rides')
        .set('Authorization', `Bearer ${cust1Token}`)
        .send({ pickupLat: 30.65, pickupLng: 31.15, destinationPointId: destPointId })
        .expect(201)
    ).body;
    createdRideIds.push(ride.id);

    await request(app.getHttpServer())
      .post(`/api/v1/captain/orders/offers/RIDE/${ride.id}/accept`)
      .set('Authorization', `Bearer ${cap1Token}`)
      .expect(200);

    const sCust = await connectRealtime(baseUrl, cust1Token);
    const sCap = await connectRealtime(baseUrl, cap1Token);
    // Two concurrent sockets for the same admin:
    // Socket 1 subscribed ONLY to location:order rooms (NO admin:locations!)
    // Socket 2 subscribed to admin:locations AND location:order room
    const sAdm1 = await connectRealtime(baseUrl, locAdminToken);
    const sAdm2 = await connectRealtime(baseUrl, locAdminToken);
    openSockets.push(sCust, sCap, sAdm1, sAdm2);

    expect(await emitWithAck(sCust, 'join_order_location', { orderType: 'RIDE', orderId: ride.id })).toEqual({
      ok: true,
      room: `location:order:RIDE:${ride.id}`,
    });
    expect(await emitWithAck(sCap, 'join_order_location', { orderType: 'RIDE', orderId: ride.id })).toEqual({
      ok: true,
      room: `location:order:RIDE:${ride.id}`,
    });
    expect(await emitWithAck(sAdm1, 'join_order_location', { orderType: 'RIDE', orderId: ride.id })).toEqual({
      ok: true,
      room: `location:order:RIDE:${ride.id}`,
    });
    expect(await emitWithAck(sAdm2, 'join_admin_locations')).toEqual({ ok: true, room: 'admin:locations' });
    expect(await emitWithAck(sAdm2, 'join_order_location', { orderType: 'RIDE', orderId: ride.id })).toEqual({
      ok: true,
      room: `location:order:RIDE:${ride.id}`,
    });

    // Also subscribe sAdm1 to non-location order room to verify non-location room is preserved
    expect(await emitWithAck(sAdm1, 'join_order', { orderType: 'RIDE', orderId: ride.id })).toEqual({
      ok: true,
      room: `order:RIDE:${ride.id}`,
    });

    // Revoke ONLY monitoring:locations:read while both admin sockets are active
    const adm1Err = waitForEvent<{ code: string }>(sAdm1, 'realtime:error');
    const adm2Err = waitForEvent<{ code: string }>(sAdm2, 'realtime:error');
    await prisma.adminRolePermission.deleteMany({ where: { roleId: locRoleId, permissionId: locPerm.id } });

    const leakedAdminEvents: unknown[] = [];
    for (const evt of ['captain.location_updated', 'captain.location_stale', 'captain.location_recovered']) {
      sAdm1.on(evt, (p) => leakedAdminEvents.push({ sock: 1, evt, p }));
      sAdm2.on(evt, (p) => leakedAdminEvents.push({ sock: 2, evt, p }));
    }

    // 1. captain.location_updated -> triggers multi-socket eviction; cust & cap still receive it
    const sessionId = randomUUID();
    const custUpdated = waitForEvent<Record<string, unknown>>(sCust, 'captain.location_updated');
    const capUpdated = waitForEvent<Record<string, unknown>>(sCap, 'captain.location_updated');
    await request(app.getHttpServer())
      .post('/api/v1/tracking/locations/batch')
      .set('Authorization', `Bearer ${cap1Token}`)
      .send({
        orderType: 'RIDE',
        orderId: ride.id,
        trackingSessionId: sessionId,
        points: [{ locationSequence: 1, latitude: 30.651, longitude: 31.151, accuracyMeters: 10, speedMps: 4, capturedAt: new Date().toISOString() }],
      })
      .expect(200);

    expect((await adm1Err).code).toBe('FORBIDDEN_LOCATION_PERMISSION');
    expect((await adm2Err).code).toBe('FORBIDDEN_LOCATION_PERMISSION');
    expect((await custUpdated).eventName).toBe('captain.location_updated');
    expect((await capUpdated).eventName).toBe('captain.location_updated');

    // 2. captain.location_stale -> cust & cap receive it, revoked admin sockets receive NOTHING
    const curRow = await prisma.captainCurrentLocation.findFirstOrThrow({ where: { orderId: ride.id } });
    const custStale = waitForEvent<Record<string, unknown>>(sCust, 'captain.location_stale');
    await stalenessSvc.evaluateStaleness(new Date(curRow.receivedAt.getTime() + 46_000));
    expect((await custStale).eventName).toBe('captain.location_stale');

    // 3. captain.location_recovered -> cust & cap receive it, revoked admin sockets receive NOTHING
    const custRec = waitForEvent<Record<string, unknown>>(sCust, 'captain.location_recovered');
    await request(app.getHttpServer())
      .post('/api/v1/tracking/locations/batch')
      .set('Authorization', `Bearer ${cap1Token}`)
      .send({
        orderType: 'RIDE',
        orderId: ride.id,
        trackingSessionId: sessionId,
        points: [{ locationSequence: 2, latitude: 30.652, longitude: 31.152, accuracyMeters: 10, speedMps: 4, capturedAt: new Date().toISOString() }],
      })
      .expect(200);
    expect((await custRec).eventName).toBe('captain.location_recovered');
    expect(leakedAdminEvents).toHaveLength(0);

    // 4. Actual OutboxWorker terminal-order publication triggers automatic location-room eviction
    // while sAdm1's non-location order room subscription remains intact
    const adm1OrderEvent = Promise.race([
      waitForEvent<Record<string, unknown>>(sAdm1, 'order.cancelled'),
      waitForEvent<Record<string, unknown>>(sAdm1, 'order.status_changed'),
    ]);
    await request(app.getHttpServer())
      .post(`/api/v1/orders/RIDE/${ride.id}/cancel`)
      .set('Authorization', `Bearer ${cust1Token}`)
      .set('Idempotency-Key', `p1133-outbox-evict-${runId}`)
      .send({ reason: 'Outbox eviction test' })
      .expect(200);

    for (let i = 0; i < 10; i += 1) {
      const res = await outboxWorker.processBatch(`p1133-evict-${i}`, 50);
      if (res.claimed === 0) break;
    }
    const orderEvt = await adm1OrderEvent;
    expect(['order.cancelled', 'order.status_changed']).toContain(orderEvt.eventName);
    expect(registry.getSocketLocationSubscriptions(sCust.id!).orderRooms).toEqual([]);
    expect(registry.getSocketLocationSubscriptions(sCap.id!).orderRooms).toEqual([]);
  }, 15_000);
});
