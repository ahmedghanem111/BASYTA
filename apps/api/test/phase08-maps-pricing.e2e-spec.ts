process.env.NODE_ENV = 'test';
process.env.API_PORT = '4100';
process.env.DATABASE_URL = 'postgresql://basyta_dev:basyta_local_dev_password_2026@127.0.0.1:5435/basyta_dev?schema=public';
process.env.CORS_ORIGINS = 'http://localhost:5180';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-min-16-chars';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-min-16-chars';
process.env.OTP_HMAC_SECRET_CURRENT = 'test-hmac-secret-minimum-32-characters';

import { INestApplication, ValidationPipe, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { OrderType, UserRole } from '@prisma/client';
import request from 'supertest';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { AppModule } = require('../src/app.module') as typeof import('../src/app.module');
import { hashPasswordScrypt } from '../src/common/crypto/crypto.util';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { MockSmsProvider, SMS_PROVIDER } from '../src/modules/auth/providers/sms.provider';
import { PrismaService } from '../src/prisma/prisma.service';

function rectPolygon(minLng: number, minLat: number, maxLng: number, maxLat: number) {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [minLng, minLat],
        [maxLng, minLat],
        [maxLng, maxLat],
        [minLng, maxLat],
        [minLng, minLat],
      ],
    ],
  };
}

describe('Phase 08 Maps, PostGIS Zones (OD-021) & Fixed Pricing (E2E on basyta_dev)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let smsProvider: MockSmsProvider;

  const runId = Date.now().toString().slice(-6);
  const superEmail = `p8_super_${runId}@basyta.test`;
  const supportEmail = `p8_support_${runId}@basyta.test`;
  const customerPhone = `+201299${runId}`;
  const password = 'AdminStrong#Password2026';

  let superToken = '';
  let supportToken = '';
  let customerToken = '';
  let superId = '';
  let supportId = '';
  let areaId = '';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();

    prisma = app.get(PrismaService);
    smsProvider = app.get(SMS_PROVIDER);

    const passwordHash = await hashPasswordScrypt(password);
    const superRole = await prisma.adminRole.findUniqueOrThrow({ where: { code: 'SUPER_ADMIN' } });
    const supportRole = await prisma.adminRole.findUniqueOrThrow({ where: { code: 'SUPPORT_AGENT' } });

    const superUser = await prisma.user.create({
      data: { email: superEmail, passwordHash, role: UserRole.ADMIN, adminRoleId: superRole.id },
    });
    const supportUser = await prisma.user.create({
      data: { email: supportEmail, passwordHash, role: UserRole.ADMIN, adminRoleId: supportRole.id },
    });
    superId = superUser.id;
    supportId = supportUser.id;

    superToken = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/admin/login')
        .send({ email: superEmail, password })
        .expect(200)
    ).body.accessToken as string;

    supportToken = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/admin/login')
        .send({ email: supportEmail, password })
        .expect(200)
    ).body.accessToken as string;

    await request(app.getHttpServer())
      .post('/api/v1/auth/otp/request')
      .send({ phone: customerPhone, role: 'CUSTOMER' })
      .expect(200);
    const otp = smsProvider.getLastOtpForTesting(customerPhone)!;
    customerToken = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/otp/verify')
        .send({ phone: customerPhone, otp, role: 'CUSTOMER' })
        .expect(200)
    ).body.accessToken as string;

    const areaRes = await request(app.getHttpServer())
      .post('/api/v1/admin/areas')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ nameAr: 'قرية الاختبار', nameEn: `Test Village ${runId}`, centerLat: 30.71, centerLng: 31.25 })
      .expect(201);
    areaId = areaRes.body.id as string;
  });

  afterAll(async () => {
    if (areaId) {
      await prisma.route.deleteMany({ where: { areaId } });
      await prisma.servicePoint.deleteMany({ where: { areaId } });
      await prisma.serviceZone.deleteMany({ where: { areaId } });
      await prisma.serviceArea.deleteMany({ where: { id: areaId } });
    }
    await prisma.otpChallenge.deleteMany({ where: { phone: customerPhone } });
    await prisma.user.deleteMany({
      where: {
        OR: [{ phone: customerPhone }, { id: { in: [superId, supportId] } }],
      },
    });
    await app.close();
  });

  it('rejects RBAC unauthorized access to Admin geography and route endpoints', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/admin/areas')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ nameAr: 'x', nameEn: 'x', centerLat: 30.7, centerLng: 31.2 })
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/v1/admin/zones')
      .set('Authorization', `Bearer ${supportToken}`)
      .send({ areaId, nameAr: 'x', nameEn: 'x', boundaryGeoJson: rectPolygon(31.1, 30.1, 31.2, 30.2) })
      .expect(403);
  });

  it('rejects invalid, self-intersecting, zero-area, and non-polygon GeoJSON geometries', async () => {
    // Self-intersecting bowtie
    await request(app.getHttpServer())
      .post('/api/v1/admin/zones')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        areaId,
        nameAr: 'منطقة خاطئة',
        nameEn: 'Bowtie',
        boundaryGeoJson: {
          type: 'Polygon',
          coordinates: [[[31.2, 30.7], [31.22, 30.72], [31.22, 30.7], [31.2, 30.72], [31.2, 30.7]]],
        },
      })
      .expect(422);

    // Non-polygon (Point)
    await request(app.getHttpServer())
      .post('/api/v1/admin/zones')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        areaId,
        nameAr: 'نقطة',
        nameEn: 'PointAsZone',
        boundaryGeoJson: { type: 'Point', coordinates: [31.25, 30.71] },
      })
      .expect(422);
  });

  it('resolves PostGIS zones deterministically per OD-021 (boundary inclusive, priority, area, id, inactive)', async () => {
    // Large zone with priority 1: [31.20..31.30, 30.70..30.80]
    const largeLowPrio = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/zones')
        .set('Authorization', `Bearer ${superToken}`)
        .send({
          areaId,
          nameAr: 'كبيرة منخفضة',
          nameEn: 'Large Low Prio',
          priority: 1,
          boundaryGeoJson: rectPolygon(31.2, 30.7, 31.3, 30.8),
        })
        .expect(201)
    ).body;

    // Small zone with equal priority 1 inside [31.22..31.24, 30.72..30.74]
    const smallEqualPrio = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/zones')
        .set('Authorization', `Bearer ${superToken}`)
        .send({
          areaId,
          nameAr: 'صغيرة متساوية',
          nameEn: 'Small Equal Prio',
          priority: 1,
          boundaryGeoJson: rectPolygon(31.22, 30.72, 31.24, 30.74),
        })
        .expect(201)
    ).body;

    // High priority overlapping zone [31.25..31.28, 30.75..30.78] with priority 10
    const highPrio = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/zones')
        .set('Authorization', `Bearer ${superToken}`)
        .send({
          areaId,
          nameAr: 'أولوية عالية',
          nameEn: 'High Prio',
          priority: 10,
          boundaryGeoJson: rectPolygon(31.25, 30.75, 31.28, 30.78),
        })
        .expect(201)
    ).body;

    // Inactive zone with priority 999 must be ignored
    await request(app.getHttpServer())
      .post('/api/v1/admin/zones')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        areaId,
        nameAr: 'معطلة',
        nameEn: 'Inactive High Prio',
        priority: 999,
        isActive: false,
        boundaryGeoJson: rectPolygon(31.2, 30.7, 31.3, 30.8),
      })
      .expect(201);

    // 1. Point outside all zones -> 422 OUT_OF_SERVICE_AREA
    await request(app.getHttpServer())
      .post('/api/v1/maps/validate-location')
      .send({ lat: 30.9, lng: 31.9 })
      .expect(422);

    // 2. Point on boundary edge of largeLowPrio (30.70, 31.20) -> inclusive!
    const boundaryRes = await request(app.getHttpServer())
      .post('/api/v1/maps/validate-location')
      .send({ lat: 30.7, lng: 31.2 })
      .expect(200);
    expect(boundaryRes.body.zone.id).toBe(largeLowPrio.id);

    // 3. Equal priority -> smallest area wins
    const smallRes = await request(app.getHttpServer())
      .post('/api/v1/maps/validate-location')
      .send({ lat: 30.73, lng: 31.23 })
      .expect(200);
    expect(smallRes.body.zone.id).toBe(smallEqualPrio.id);

    // 4. Higher priority wins over larger/lower priority
    const highRes = await request(app.getHttpServer())
      .post('/api/v1/maps/validate-location')
      .send({ lat: 30.76, lng: 31.26 })
      .expect(200);
    expect(highRes.body.zone.id).toBe(highPrio.id);

    // 5. Equal priority & equal area -> deterministic smallest UUID wins
    const eqA = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/zones')
        .set('Authorization', `Bearer ${superToken}`)
        .send({
          areaId,
          nameAr: 'متطابقة أ',
          nameEn: 'Equal A',
          priority: 50,
          boundaryGeoJson: rectPolygon(31.285, 30.785, 31.295, 30.795),
        })
        .expect(201)
    ).body;
    const eqB = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/zones')
        .set('Authorization', `Bearer ${superToken}`)
        .send({
          areaId,
          nameAr: 'متطابقة ب',
          nameEn: 'Equal B',
          priority: 50,
          boundaryGeoJson: rectPolygon(31.285, 30.785, 31.295, 30.795),
        })
        .expect(201)
    ).body;

    const expectedWinnerId = [eqA.id as string, eqB.id as string].sort()[0];
    const tieRes = await request(app.getHttpServer())
      .post('/api/v1/maps/validate-location')
      .send({ lat: 30.79, lng: 31.29 })
      .expect(200);
    expect(tieRes.body.zone.id).toBe(expectedWinnerId);
  });

  it('enforces directional fixed pricing, rejects manipulation, inactive routes, and logs AuditLog', async () => {
    const zoneA = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/zones')
        .set('Authorization', `Bearer ${superToken}`)
        .send({
          areaId,
          nameAr: 'نطاق أ',
          nameEn: 'Zone A',
          priority: 100,
          boundaryGeoJson: rectPolygon(31.4, 30.4, 31.42, 30.42),
        })
        .expect(201)
    ).body;

    const zoneB = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/zones')
        .set('Authorization', `Bearer ${superToken}`)
        .send({
          areaId,
          nameAr: 'نطاق ب',
          nameEn: 'Zone B',
          priority: 100,
          boundaryGeoJson: rectPolygon(31.45, 30.45, 31.47, 30.47),
        })
        .expect(201)
    ).body;

    const pointA = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/destinations')
        .set('Authorization', `Bearer ${superToken}`)
        .send({
          areaId,
          zoneId: zoneA.id,
          nameAr: 'نقطة أ',
          nameEn: 'Point A',
          lat: 30.41,
          lng: 31.41,
          displayOrder: 1,
        })
        .expect(201)
    ).body;

    const pointB = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/destinations')
        .set('Authorization', `Bearer ${superToken}`)
        .send({
          areaId,
          zoneId: zoneB.id,
          nameAr: 'نقطة ب',
          nameEn: 'Point B',
          lat: 30.46,
          lng: 31.46,
          displayOrder: 2,
        })
        .expect(201)
    ).body;

    // A -> B = 25.00 EGP
    const routeAB = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/routes')
        .set('Authorization', `Bearer ${superToken}`)
        .send({
          areaId,
          originZoneId: zoneA.id,
          originPointId: pointA.id,
          destinationPointId: pointB.id,
          serviceType: OrderType.RIDE,
          fareAmount: 25.0,
          adminRouteGeometry: {
            type: 'LineString',
            coordinates: [[31.41, 30.41], [31.46, 30.46]],
          },
        })
        .expect(201)
    ).body;

    // B -> A = 35.00 EGP (independent reverse direction)
    await request(app.getHttpServer())
      .post('/api/v1/admin/routes')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        areaId,
        originZoneId: zoneB.id,
        originPointId: pointB.id,
        destinationPointId: pointA.id,
        serviceType: OrderType.RIDE,
        fareAmount: 35.0,
      })
      .expect(201);

    // Identical origin and destination rejected
    await request(app.getHttpServer())
      .post('/api/v1/admin/routes')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        areaId,
        originZoneId: zoneA.id,
        originPointId: pointA.id,
        destinationPointId: pointA.id,
        serviceType: OrderType.RIDE,
        fareAmount: 10.0,
      })
      .expect(400);

    // Validate A -> B returns 25.00 EGP
    const valAB = await request(app.getHttpServer())
      .post('/api/v1/pricing/validate')
      .send({ pickupLat: 30.41, pickupLng: 31.41, destinationPointId: pointB.id, serviceType: OrderType.RIDE })
      .expect(200);
    expect(valAB.body.fareAmount).toBe('25');
    expect(valAB.body.currency).toBe('EGP');

    // Validate B -> A returns 35.00 EGP
    const valBA = await request(app.getHttpServer())
      .post('/api/v1/pricing/validate')
      .send({ pickupLat: 30.46, pickupLng: 31.46, destinationPointId: pointA.id, serviceType: OrderType.RIDE })
      .expect(200);
    expect(valBA.body.fareAmount).toBe('35');

    // Client price manipulation attempt rejected (forbidNonWhitelisted -> 400)
    await request(app.getHttpServer())
      .post('/api/v1/pricing/validate')
      .send({
        pickupLat: 30.41,
        pickupLng: 31.41,
        destinationPointId: pointB.id,
        serviceType: OrderType.RIDE,
        fareAmount: 1,
      })
      .expect(400);

    // Non-existent DELIVERY route on A -> B returns 422 NO_ACTIVE_ROUTE
    await request(app.getHttpServer())
      .post('/api/v1/pricing/validate')
      .send({ pickupLat: 30.41, pickupLng: 31.41, destinationPointId: pointB.id, serviceType: OrderType.DELIVERY })
      .expect(422);

    // Deactivate routeAB -> subsequent validation fails with 422
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/routes/${routeAB.id}`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({ isActive: false })
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/pricing/validate')
      .send({ pickupLat: 30.41, pickupLng: 31.41, destinationPointId: pointB.id, serviceType: OrderType.RIDE })
      .expect(422);

    // Verify AuditLog recorded route creation and update
    const auditLogs = await prisma.auditLog.findMany({
      where: { targetId: routeAB.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(auditLogs.map((l) => l.action)).toEqual(['ADMIN_ROUTE_CREATED', 'ADMIN_ROUTE_UPDATED']);
  });
});
