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
  LocationFreshnessStatus,
  OrderType,
  UserRole,
  VehicleType,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import request from 'supertest';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { AppModule } = require('../src/app.module') as typeof import('../src/app.module');
import { hashPasswordScrypt } from '../src/common/crypto/crypto.util';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { RateLimitGuard } from '../src/common/guards/rate-limit.guard';
import { MockSmsProvider, SMS_PROVIDER } from '../src/modules/auth/providers/sms.provider';
import { TrackingStalenessService } from '../src/modules/tracking/tracking-staleness.service';
import { TrackingIngestionService } from '../src/modules/tracking/tracking.service';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Phase 11.3.2 GPS Ingestion, Validation, Projection & Staleness (basyta_dev)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let smsProvider: MockSmsProvider;
  let rateLimitGuard: RateLimitGuard;
  let stalenessService: TrackingStalenessService;

  const runId = Date.now();
  const custPhone = `+201066${String(runId).slice(-6)}`;
  const capPhone = `+201067${String(runId).slice(-6)}`;
  const cap2Phone = `+201068${String(runId).slice(-6)}`;

  let adminOrdersOnlyToken: string;
  let adminLocToken: string;
  let adminOrdersOnlyId: string;
  let adminOrdersOnlyRoleId: string;
  let adminLocId: string;
  let custToken: string;
  let custId: string;
  let capToken: string;
  let capId: string;
  let cap2Token: string;
  let cap2Id: string;

  let areaId: string;
  let zoneId: string;
  let destPointId: string;
  let rideRouteId: string;
  let deliveryRouteId: string;

  async function otpLogin(phone: string, role: 'CUSTOMER' | 'CAPTAIN') {
    await request(app.getHttpServer()).post('/api/v1/auth/otp/request').send({ phone, role }).expect(200);
    const otp = smsProvider.getLastOtpForTesting(phone)!;
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/otp/verify')
      .send({ phone, otp, role })
      .expect(200);
    return { token: res.body.accessToken as string, userId: res.body.user.id as string };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1', prefix: 'api/v' });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();

    prisma = app.get(PrismaService);
    smsProvider = app.get(SMS_PROVIDER) as MockSmsProvider;
    rateLimitGuard = app.get(RateLimitGuard);
    stalenessService = app.get(TrackingStalenessService);
    rateLimitGuard.resetAll();

    // Ensure permissions & roles for Admin A (monitoring:orders:read ONLY) vs Admin B (SUPER_ADMIN + monitoring:locations:read)
    const ordPerm = await prisma.adminPermission.upsert({
      where: { code: 'monitoring:orders:read' },
      update: {},
      create: { code: 'monitoring:orders:read', description: 'Monitor active orders' },
    });
    const locPerm = await prisma.adminPermission.upsert({
      where: { code: 'monitoring:locations:read' },
      update: {},
      create: { code: 'monitoring:locations:read', description: 'Monitor active GPS locations' },
    });

    const ordRole = await prisma.adminRole.create({
      data: { code: `P1132_ORD_ONLY_${runId}`, nameAr: 'مراقبة الطلبات فقط', nameEn: 'P1132 Orders Only' },
    });
    adminOrdersOnlyRoleId = ordRole.id;
    await prisma.adminRolePermission.create({
      data: { roleId: adminOrdersOnlyRoleId, permissionId: ordPerm.id },
    });

    const superRole = await prisma.adminRole.findUniqueOrThrow({ where: { code: 'SUPER_ADMIN' } });
    await prisma.adminRolePermission.upsert({
      where: { roleId_permissionId: { roleId: superRole.id, permissionId: locPerm.id } },
      update: {},
      create: { roleId: superRole.id, permissionId: locPerm.id },
    });

    const pwHash = await hashPasswordScrypt('AdminPass#12345');
    const ordAdmin = await prisma.user.create({
      data: { email: `p1132-ord-${runId}@basyta.local`, role: UserRole.ADMIN, passwordHash: pwHash, adminRoleId: adminOrdersOnlyRoleId },
    });
    adminOrdersOnlyId = ordAdmin.id;

    const locAdmin = await prisma.user.create({
      data: { email: `p1132-loc-${runId}@basyta.local`, role: UserRole.ADMIN, passwordHash: pwHash, adminRoleId: superRole.id },
    });
    adminLocId = locAdmin.id;

    adminOrdersOnlyToken = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/admin/login')
        .send({ email: `p1132-ord-${runId}@basyta.local`, password: 'AdminPass#12345' })
        .expect(200)
    ).body.accessToken;

    adminLocToken = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/admin/login')
        .send({ email: `p1132-loc-${runId}@basyta.local`, password: 'AdminPass#12345' })
        .expect(200)
    ).body.accessToken;

    const cust = await otpLogin(custPhone, 'CUSTOMER');
    custToken = cust.token;
    custId = cust.userId;

    const cap = await otpLogin(capPhone, 'CAPTAIN');
    capToken = cap.token;
    capId = cap.userId;
    await request(app.getHttpServer())
      .post('/api/v1/captains/apply')
      .set('Authorization', `Bearer ${capToken}`)
      .send({ fullName: 'Cap 11.3.2', vehicleType: VehicleType.MOTORCYCLE })
      .expect(201);
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/captains/${capId}/decision`)
      .set('Authorization', `Bearer ${adminLocToken}`)
      .send({ approvalStatus: CaptainApprovalStatus.APPROVED })
      .expect(200);
    await request(app.getHttpServer())
      .patch('/api/v1/captains/me/availability')
      .set('Authorization', `Bearer ${capToken}`)
      .send({ availability: CaptainAvailability.AVAILABLE })
      .expect(200);

    // Unapproved captain 2
    const cap2 = await otpLogin(cap2Phone, 'CAPTAIN');
    cap2Token = cap2.token;
    cap2Id = cap2.userId;
    await request(app.getHttpServer())
      .post('/api/v1/captains/apply')
      .set('Authorization', `Bearer ${cap2Token}`)
      .send({ fullName: 'Unapproved Cap', vehicleType: VehicleType.MOTORCYCLE })
      .expect(201);

    areaId = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/areas')
        .set('Authorization', `Bearer ${adminLocToken}`)
        .send({ nameAr: 'منطقة ١١.٣.٢', nameEn: 'Area 11.3.2', centerLat: 30.65, centerLng: 31.15 })
        .expect(201)
    ).body.id;
    zoneId = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/zones')
        .set('Authorization', `Bearer ${adminLocToken}`)
        .send({
          areaId,
          nameAr: 'نطاق ١١.٣.٢',
          nameEn: 'Zone 11.3.2',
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
        .set('Authorization', `Bearer ${adminLocToken}`)
        .send({ areaId, zoneId, nameAr: 'نقطة ١١.٣.٢', nameEn: 'Point 11.3.2', lat: 30.66, lng: 31.16 })
        .expect(201)
    ).body.id;
    rideRouteId = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/routes')
        .set('Authorization', `Bearer ${adminLocToken}`)
        .send({ areaId, originZoneId: zoneId, destinationPointId: destPointId, serviceType: OrderType.RIDE, fareAmount: 40.0 })
        .expect(201)
    ).body.id;
    deliveryRouteId = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/routes')
        .set('Authorization', `Bearer ${adminLocToken}`)
        .send({ areaId, originZoneId: zoneId, destinationPointId: destPointId, serviceType: OrderType.DELIVERY, fareAmount: 25.0 })
        .expect(201)
    ).body.id;
  });

  afterAll(async () => {
    const userIds = [adminOrdersOnlyId, adminLocId, custId, capId, cap2Id].filter(Boolean);
    if (capId) {
      await prisma.captainCurrentLocation.deleteMany({ where: { captainId: capId } });
      await prisma.locationUpdate.deleteMany({ where: { captainId: capId } });
      await prisma.captainActiveAssignment.deleteMany({ where: { captainId: capId } });
    }
    if (custId) {
      await prisma.deliveryOrder.deleteMany({ where: { customerId: custId } });
      await prisma.rideOrder.deleteMany({ where: { customerId: custId } });
    }
    if (rideRouteId || deliveryRouteId) {
      await prisma.route.deleteMany({ where: { id: { in: [rideRouteId, deliveryRouteId].filter(Boolean) } } });
    }
    if (destPointId) await prisma.servicePoint.deleteMany({ where: { id: destPointId } });
    if (zoneId) await prisma.serviceZone.deleteMany({ where: { id: zoneId } });
    if (areaId) await prisma.serviceArea.deleteMany({ where: { id: areaId } });
    await prisma.otpChallenge.deleteMany({ where: { phone: { in: [custPhone, capPhone, cap2Phone] } } });
    if (userIds.length > 0) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    if (adminOrdersOnlyRoleId) {
      await prisma.adminRolePermission.deleteMany({ where: { roleId: adminOrdersOnlyRoleId } });
      await prisma.adminRole.deleteMany({ where: { id: adminOrdersOnlyRoleId } });
    }
    await app.close();
  });

  it('enforces validation, payload caps, partial acceptance, idempotency, projection ordering, RBAC, and staleness on active ride', async () => {
    const ride = (
      await request(app.getHttpServer())
        .post('/api/v1/orders/rides')
        .set('Authorization', `Bearer ${custToken}`)
        .send({ pickupLat: 30.65, pickupLng: 31.15, destinationPointId: destPointId })
        .expect(201)
    ).body;

    // Authorization checks
    await request(app.getHttpServer())
      .post('/api/v1/tracking/locations/batch')
      .send({ orderType: 'RIDE', orderId: ride.id, trackingSessionId: randomUUID(), points: [] })
      .expect(401);
    await request(app.getHttpServer())
      .post('/api/v1/tracking/locations/batch')
      .set('Authorization', `Bearer ${custToken}`)
      .send({ orderType: 'RIDE', orderId: ride.id, trackingSessionId: randomUUID(), points: [{}] })
      .expect(403);
    await request(app.getHttpServer())
      .post('/api/v1/tracking/locations/batch')
      .set('Authorization', `Bearer ${cap2Token}`)
      .send({ orderType: 'RIDE', orderId: ride.id, trackingSessionId: randomUUID(), points: [{}] })
      .expect(403);

    // Accept ride
    await request(app.getHttpServer())
      .post(`/api/v1/captain/orders/offers/RIDE/${ride.id}/accept`)
      .set('Authorization', `Bearer ${capToken}`)
      .expect(200);

    const session1 = randomUUID();
    const session2 = randomUUID();
    const now = Date.now();
    const iso = (offsetSec: number) => new Date(now + offsetSec * 1000).toISOString();

    // Batch > 50 points rejected
    await request(app.getHttpServer())
      .post('/api/v1/tracking/locations/batch')
      .set('Authorization', `Bearer ${capToken}`)
      .send({
        orderType: 'RIDE',
        orderId: ride.id,
        trackingSessionId: session1,
        points: Array.from({ length: 51 }, (_, i) => ({
          locationSequence: i + 1,
          latitude: 30.65,
          longitude: 31.15,
          accuracyMeters: 10,
          capturedAt: iso(-5),
        })),
      })
      .expect(400);

    // Payload > 64 KB rejected (413)
    await request(app.getHttpServer())
      .post('/api/v1/tracking/locations/batch')
      .set('Authorization', `Bearer ${capToken}`)
      .send({
        orderType: 'RIDE',
        orderId: ride.id,
        trackingSessionId: session1,
        points: [{ locationSequence: 1, latitude: 30.65, longitude: 31.15, accuracyMeters: 10, capturedAt: iso(-5), pad: 'x'.repeat(70_000) }],
      })
      .expect(413);

    // Partial batch acceptance: 1 valid, 1 >75m accuracy, 1 >1800s old (POINT_TOO_OLD), 1 invalid lat
    const partialRes = (
      await request(app.getHttpServer())
        .post('/api/v1/tracking/locations/batch')
        .set('Authorization', `Bearer ${capToken}`)
        .send({
          orderType: 'RIDE',
          orderId: ride.id,
          trackingSessionId: session1,
          points: [
            { locationSequence: 1, latitude: 30.651, longitude: 31.151, accuracyMeters: 12, speedMps: 4, capturedAt: iso(-10) },
            { locationSequence: 2, latitude: 30.652, longitude: 31.152, accuracyMeters: 80, capturedAt: iso(-8) },
            { locationSequence: 3, latitude: 30.653, longitude: 31.153, accuracyMeters: 12, capturedAt: iso(-1900) },
            { locationSequence: 4, latitude: 95, longitude: 31.154, accuracyMeters: 12, capturedAt: iso(-5) },
          ],
        })
        .expect(200)
    ).body;
    expect(partialRes.acceptedCount).toBe(1);
    expect(partialRes.rejectedCount).toBe(3);
    expect(partialRes.rejectedReasons.map((r: { code: string }) => r.code)).toEqual([
      'ACCURACY_EXCEEDED',
      'POINT_TOO_OLD',
      'INVALID_COORDINATES',
    ]);

    // Old buffered point with ALREADY-USED sequence=1 MUST return POINT_TOO_OLD (age check runs BEFORE idempotency!)
    const oldDupRes = (
      await request(app.getHttpServer())
        .post('/api/v1/tracking/locations/batch')
        .set('Authorization', `Bearer ${capToken}`)
        .send({
          orderType: 'RIDE',
          orderId: ride.id,
          trackingSessionId: session1,
          points: [{ locationSequence: 1, latitude: 30.651, longitude: 31.151, accuracyMeters: 12, capturedAt: iso(-1900) }],
        })
        .expect(200)
    ).body;
    expect(oldDupRes.acceptedCount).toBe(0);
    expect(oldDupRes.duplicateCount).toBe(0);
    expect(oldDupRes.rejectedReasons[0].code).toBe('POINT_TOO_OLD');

    // Concurrent duplicate submissions of seq=2 -> exactly 1 accepted, 1 duplicate
    const [dupA, dupB] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/tracking/locations/batch')
        .set('Authorization', `Bearer ${capToken}`)
        .send({
          orderType: 'RIDE',
          orderId: ride.id,
          trackingSessionId: session1,
          points: [{ locationSequence: 2, latitude: 30.655, longitude: 31.155, accuracyMeters: 10, capturedAt: iso(-3) }],
        })
        .expect(200),
      request(app.getHttpServer())
        .post('/api/v1/tracking/locations/batch')
        .set('Authorization', `Bearer ${capToken}`)
        .send({
          orderType: 'RIDE',
          orderId: ride.id,
          trackingSessionId: session1,
          points: [{ locationSequence: 2, latitude: 30.655, longitude: 31.155, accuracyMeters: 10, capturedAt: iso(-3) }],
        })
        .expect(200),
    ]);
    expect(dupA.body.acceptedCount + dupB.body.acceptedCount).toBe(1);
    expect(dupA.body.duplicateCount + dupB.body.duplicateCount).toBe(1);

    // New trackingSessionId (session2) accepted; older session1 point cannot overwrite session2 projection
    await request(app.getHttpServer())
      .post('/api/v1/tracking/locations/batch')
      .set('Authorization', `Bearer ${capToken}`)
      .send({
        orderType: 'RIDE',
        orderId: ride.id,
        trackingSessionId: session2,
        points: [{ locationSequence: 1, latitude: 30.656, longitude: 31.156, accuracyMeters: 9, capturedAt: iso(-1) }],
      })
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/tracking/locations/batch')
      .set('Authorization', `Bearer ${capToken}`)
      .send({
        orderType: 'RIDE',
        orderId: ride.id,
        trackingSessionId: session1,
        points: [{ locationSequence: 3, latitude: 30.640, longitude: 31.140, accuracyMeters: 9, capturedAt: iso(-2) }],
      })
      .expect(200);

    const snapCust = (
      await request(app.getHttpServer())
        .get(`/api/v1/tracking/orders/RIDE/${ride.id}/location`)
        .set('Authorization', `Bearer ${custToken}`)
        .expect(200)
    ).body;
    expect(snapCust.freshness).toBe(LocationFreshnessStatus.FRESH);
    expect(snapCust.location.trackingSessionId).toBe(session2);
    expect(snapCust.location.latitude).toBeCloseTo(30.656, 5);

    // Admin RBAC separation: monitoring:orders:read ONLY -> 403 on GPS endpoints!
    await request(app.getHttpServer())
      .get('/api/v1/admin/tracking/active-locations')
      .set('Authorization', `Bearer ${adminOrdersOnlyToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/admin/tracking/orders/RIDE/${ride.id}/history`)
      .set('Authorization', `Bearer ${adminOrdersOnlyToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/tracking/orders/RIDE/${ride.id}/location`)
      .set('Authorization', `Bearer ${adminOrdersOnlyToken}`)
      .expect(403);

    // Admin WITH monitoring:locations:read -> 200 & audited
    await request(app.getHttpServer())
      .get('/api/v1/admin/tracking/active-locations')
      .set('Authorization', `Bearer ${adminLocToken}`)
      .expect(200);
    const histRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/tracking/orders/RIDE/${ride.id}/history`)
      .set('Authorization', `Bearer ${adminLocToken}`)
      .expect(200);
    expect(histRes.body.items.length).toBeGreaterThanOrEqual(4);

    // Staleness evaluation (clock + 46s -> STALE; captain availability untouched)
    const sweep = await stalenessService.evaluateStaleness(new Date(Date.now() + 46_000));
    expect(sweep.transitionedCount).toBeGreaterThanOrEqual(1);
    const capProfileAfterStale = await prisma.captainProfile.findUniqueOrThrow({ where: { userId: capId } });
    expect(capProfileAfterStale.availability).toBe(CaptainAvailability.AVAILABLE);

    // Fresh point restores FRESH
    await request(app.getHttpServer())
      .post('/api/v1/tracking/locations/batch')
      .set('Authorization', `Bearer ${capToken}`)
      .send({
        orderType: 'RIDE',
        orderId: ride.id,
        trackingSessionId: session2,
        points: [{ locationSequence: 2, latitude: 30.657, longitude: 31.157, accuracyMeters: 8, capturedAt: new Date().toISOString() }],
      })
      .expect(200);
    const restored = await prisma.captainCurrentLocation.findUniqueOrThrow({ where: { captainId: capId } });
    expect(restored.freshnessStatus).toBe(LocationFreshnessStatus.FRESH);

    // Complete ride -> subsequent GPS upload rejected with 409 ORDER_NOT_ACTIVE
    await request(app.getHttpServer())
      .patch(`/api/v1/captain/orders/rides/${ride.id}/status`)
      .set('Authorization', `Bearer ${capToken}`)
      .send({ status: 'CAPTAIN_ARRIVING' })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/v1/captain/orders/rides/${ride.id}/status`)
      .set('Authorization', `Bearer ${capToken}`)
      .send({ status: 'IN_PROGRESS' })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/v1/captain/orders/rides/${ride.id}/status`)
      .set('Authorization', `Bearer ${capToken}`)
      .send({ status: 'COMPLETED' })
      .expect(200);

    const postComplete = await request(app.getHttpServer())
      .post('/api/v1/tracking/locations/batch')
      .set('Authorization', `Bearer ${capToken}`)
      .send({
        orderType: 'RIDE',
        orderId: ride.id,
        trackingSessionId: session2,
        points: [{ locationSequence: 3, latitude: 30.658, longitude: 31.158, accuracyMeters: 8, capturedAt: new Date().toISOString() }],
      })
      .expect(409);
    expect(postComplete.body.code).toBe('ORDER_NOT_ACTIVE');
  }, 25_000);

  it('supports active delivery GPS ingestion and rejects GPS after delivery cancellation / completion', async () => {
    const deliv = (
      await request(app.getHttpServer())
        .post('/api/v1/orders/deliveries')
        .set('Authorization', `Bearer ${custToken}`)
        .send({
          pickupLat: 30.65,
          pickupLng: 31.15,
          destinationPointId: destPointId,
          vehicleType: VehicleType.MOTORCYCLE,
          deliveryDescription: 'Parcel 11.3.2',
          senderName: 'Sender',
          senderPhone: custPhone,
          receiverName: 'Receiver',
          receiverPhone: '+201099112233',
          payer: 'SENDER',
        })
        .expect(201)
    ).body;

    await request(app.getHttpServer())
      .post(`/api/v1/captain/orders/offers/DELIVERY/${deliv.id}/accept`)
      .set('Authorization', `Bearer ${capToken}`)
      .expect(200);

    const delivSession = randomUUID();
    const okRes = (
      await request(app.getHttpServer())
        .post('/api/v1/tracking/locations/batch')
        .set('Authorization', `Bearer ${capToken}`)
        .send({
          orderType: 'DELIVERY',
          orderId: deliv.id,
          trackingSessionId: delivSession,
          points: [{ locationSequence: 1, latitude: 30.651, longitude: 31.151, accuracyMeters: 10, capturedAt: new Date().toISOString() }],
        })
        .expect(200)
    ).body;
    expect(okRes.acceptedCount).toBe(1);

    // Cancel delivery -> post-cancel GPS rejected with 409 ORDER_NOT_ACTIVE
    await request(app.getHttpServer())
      .post(`/api/v1/orders/DELIVERY/${deliv.id}/cancel`)
      .set('Authorization', `Bearer ${custToken}`)
      .set('Idempotency-Key', `p1132-cancel-${runId}`)
      .send({ reason: 'Cancelled before pickup' })
      .expect(200);

    const postCancel = await request(app.getHttpServer())
      .post('/api/v1/tracking/locations/batch')
      .set('Authorization', `Bearer ${capToken}`)
      .send({
        orderType: 'DELIVERY',
        orderId: deliv.id,
        trackingSessionId: delivSession,
        points: [{ locationSequence: 2, latitude: 30.652, longitude: 31.152, accuracyMeters: 10, capturedAt: new Date().toISOString() }],
      })
      .expect(409);
    expect(postCancel.body.code).toBe('ORDER_NOT_ACTIVE');
  });

  it('caps location_max_buffered_age_seconds at 1800s, transitions FRESH->STALE without new uploads, and persists movement state across requests', async () => {
    const ride = (
      await request(app.getHttpServer())
        .post('/api/v1/orders/rides')
        .set('Authorization', `Bearer ${custToken}`)
        .send({ pickupLat: 30.65, pickupLng: 31.15, destinationPointId: destPointId })
        .expect(201)
    ).body;

    await request(app.getHttpServer())
      .post(`/api/v1/captain/orders/offers/RIDE/${ride.id}/accept`)
      .set('Authorization', `Bearer ${capToken}`)
      .expect(200);

    // 1. Even if platform_settings has 1801 or 86400, >1800s old point is rejected with POINT_TOO_OLD
    const prevSetting = await prisma.platformSetting.findUnique({
      where: { key: 'location_max_buffered_age_seconds' },
    });
    try {
      for (const excessive of [1801, 86400]) {
        await prisma.platformSetting.upsert({
          where: { key: 'location_max_buffered_age_seconds' },
          create: {
            key: 'location_max_buffered_age_seconds',
            valueJson: excessive,
            description: 'Max buffered GPS point age in seconds',
          },
          update: { valueJson: excessive },
        });
        const sessionCap = randomUUID();
        const oldRes = (
          await request(app.getHttpServer())
            .post('/api/v1/tracking/locations/batch')
            .set('Authorization', `Bearer ${capToken}`)
            .send({
              orderType: 'RIDE',
              orderId: ride.id,
              trackingSessionId: sessionCap,
              points: [
                {
                  locationSequence: 1,
                  latitude: 30.651,
                  longitude: 31.151,
                  accuracyMeters: 10,
                  capturedAt: new Date(Date.now() - 1805 * 1000).toISOString(),
                },
              ],
            })
            .expect(200)
        ).body;
        expect(oldRes.acceptedCount).toBe(0);
        expect(oldRes.rejectedCount).toBe(1);
        expect(oldRes.rejectedReasons[0].code).toBe('POINT_TOO_OLD');
      }
    } finally {
      if (prevSetting) {
        await prisma.platformSetting.update({
          where: { key: 'location_max_buffered_age_seconds' },
          data: { valueJson: prevSetting.valueJson as never },
        });
      } else {
        await prisma.platformSetting.deleteMany({ where: { key: 'location_max_buffered_age_seconds' } });
      }
    }

    // Exact 1800s boundary check via validatePoint (no wall-clock drift)
    const ingestionSvc = app.get(TrackingIngestionService) as unknown as {
      validatePoint: (raw: Record<string, unknown>, receivedAt: Date, maxAcc: number, maxAge: number) => Record<string, unknown>;
    };
    const fixedNow = new Date('2026-12-23T12:00:00.000Z');
    const exact1800 = ingestionSvc.validatePoint(
      {
        locationSequence: 99,
        latitude: 30.651,
        longitude: 31.151,
        accuracyMeters: 10,
        capturedAt: new Date(fixedNow.getTime() - 1800 * 1000).toISOString(),
      },
      fixedNow,
      75,
      1800,
    );
    expect(exact1800.code).toBeUndefined();
    const over1800 = ingestionSvc.validatePoint(
      {
        locationSequence: 99,
        latitude: 30.651,
        longitude: 31.151,
        accuracyMeters: 10,
        capturedAt: new Date(fixedNow.getTime() - 1800 * 1000 - 1).toISOString(),
      },
      fixedNow,
      75,
      1800,
    );
    expect(over1800.code).toBe('POINT_TOO_OLD');

    // 2. Movement classification state durability across separate single-point HTTP requests
    const sessionDur = randomUUID();
    const baseMs = Date.now() - 30_000;
    const atOffset = (sec: number) => new Date(baseMs + sec * 1000).toISOString();

    const r1 = (
      await request(app.getHttpServer())
        .post('/api/v1/tracking/locations/batch')
        .set('Authorization', `Bearer ${capToken}`)
        .send({
          orderType: 'RIDE',
          orderId: ride.id,
          trackingSessionId: sessionDur,
          points: [{ locationSequence: 1, latitude: 30.651, longitude: 31.151, accuracyMeters: 10, speedMps: 4.5, capturedAt: atOffset(0) }],
        })
        .expect(200)
    ).body;
    expect(r1.movementClassification).toBe('MOVING');
    expect(r1.recommendedIntervalSeconds).toBe(10);

    // 1st stationary fix (at +12s) -> still MOVING, consecutiveStationaryFixes = 1 persisted in DB
    const r2 = (
      await request(app.getHttpServer())
        .post('/api/v1/tracking/locations/batch')
        .set('Authorization', `Bearer ${capToken}`)
        .send({
          orderType: 'RIDE',
          orderId: ride.id,
          trackingSessionId: sessionDur,
          points: [{ locationSequence: 2, latitude: 30.651005, longitude: 31.151, accuracyMeters: 10, speedMps: 0.3, capturedAt: atOffset(12) }],
        })
        .expect(200)
    ).body;
    expect(r2.movementClassification).toBe('MOVING');

    // 2nd stationary fix (at +25s, dwell >= 20s) -> transitions to STATIONARY (30s) across separate HTTP requests!
    const r3 = (
      await request(app.getHttpServer())
        .post('/api/v1/tracking/locations/batch')
        .set('Authorization', `Bearer ${capToken}`)
        .send({
          orderType: 'RIDE',
          orderId: ride.id,
          trackingSessionId: sessionDur,
          points: [{ locationSequence: 3, latitude: 30.651006, longitude: 31.151, accuracyMeters: 10, speedMps: 0.2, capturedAt: atOffset(25) }],
        })
        .expect(200)
    ).body;
    expect(r3.movementClassification).toBe('STATIONARY');
    expect(r3.recommendedIntervalSeconds).toBe(30);

    // Verify persisted movement state in PostgreSQL
    const persisted = await prisma.captainCurrentLocation.findFirstOrThrow({ where: { orderId: ride.id } });
    expect(persisted.movementState).toBe('STATIONARY');
    expect(persisted.consecutiveStationaryFixes).toBe(0);
    expect(persisted.movementStateEnteredAt?.toISOString()).toBe(atOffset(25));

    // Concurrent requests for same captain serialize cleanly
    const [c1, c2] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/tracking/locations/batch')
        .set('Authorization', `Bearer ${capToken}`)
        .send({
          orderType: 'RIDE',
          orderId: ride.id,
          trackingSessionId: sessionDur,
          points: [{ locationSequence: 4, latitude: 30.651007, longitude: 31.151, accuracyMeters: 10, speedMps: 0.2, capturedAt: atOffset(27) }],
        }),
      request(app.getHttpServer())
        .post('/api/v1/tracking/locations/batch')
        .set('Authorization', `Bearer ${capToken}`)
        .send({
          orderType: 'RIDE',
          orderId: ride.id,
          trackingSessionId: sessionDur,
          points: [{ locationSequence: 5, latitude: 30.651008, longitude: 31.151, accuracyMeters: 10, speedMps: 0.2, capturedAt: atOffset(29) }],
        }),
    ]);
    expect(c1.status).toBe(200);
    expect(c2.status).toBe(200);

    // 3. Staleness transition without new GPS upload (controlled clock)
    const stalenessSvc = app.get(TrackingStalenessService);
    const beforeSweep = await prisma.captainCurrentLocation.findFirstOrThrow({ where: { orderId: ride.id } });
    expect(beforeSweep.freshnessStatus).toBe('FRESH');

    const sweepRes = await stalenessSvc.evaluateStaleness(new Date(beforeSweep.receivedAt.getTime() + 46_000));
    expect(sweepRes.transitionedCount).toBeGreaterThanOrEqual(1);

    const afterSweep = await prisma.captainCurrentLocation.findFirstOrThrow({ where: { orderId: ride.id } });
    expect(afterSweep.freshnessStatus).toBe('STALE');
    expect(afterSweep.staleSince).not.toBeNull();

    // Captain availability and active session remain untouched
    const capProfile = await prisma.captainProfile.findUniqueOrThrow({ where: { userId: beforeSweep.captainId } });
    expect(capProfile.availability).not.toBe('UNAVAILABLE');

    // Fresh valid point restores FRESH
    const restoreRes = (
      await request(app.getHttpServer())
        .post('/api/v1/tracking/locations/batch')
        .set('Authorization', `Bearer ${capToken}`)
        .send({
          orderType: 'RIDE',
          orderId: ride.id,
          trackingSessionId: sessionDur,
          points: [{ locationSequence: 6, latitude: 30.6512, longitude: 31.1512, accuracyMeters: 10, speedMps: 4, capturedAt: new Date().toISOString() }],
        })
        .expect(200)
    ).body;
    expect(restoreRes.projectionUpdated).toBe(true);
    const restored = await prisma.captainCurrentLocation.findFirstOrThrow({ where: { orderId: ride.id } });
    expect(restored.freshnessStatus).toBe('FRESH');
    expect(restored.staleSince).toBeNull();
  });
});
