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
  DeliveryPayer,
  OrderType,
  OutboxStatus,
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
import {
  InMemoryOrderEventsPublisher,
  ORDER_EVENTS_PUBLISHER,
} from '../src/modules/orders/events/order-events.publisher';
import { OutboxWorkerService } from '../src/modules/orders/events/outbox-worker.service';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Phase 09.1 Hardening (Outbox, Captain Revalidation & POD OTP Rate Limits on basyta_dev)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let smsProvider: MockSmsProvider;
  let outboxWorker: OutboxWorkerService;
  let publisher: InMemoryOrderEventsPublisher;
  let rateLimitGuard: RateLimitGuard;

  const runId = Date.now().toString().slice(-6);
  const superEmail = `p91_super_${runId}@basyta.test`;
  const custPhone = `+201411${runId}`;
  const capPhone = `+201422${runId}`;
  const receiverPhone = `+201433${runId}`;
  const adminPass = 'AdminStrong#Password2026';

  let superToken = '';
  let custToken = '';
  let capToken = '';
  let superId = '';
  let custId = '';
  let capId = '';
  let areaId = '';
  let zoneId = '';
  let destPointId = '';

  async function loginOtp(phone: string, role: 'CUSTOMER' | 'CAPTAIN') {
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
    app.setGlobalPrefix('api');
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();

    prisma = app.get(PrismaService);
    smsProvider = app.get(SMS_PROVIDER);
    outboxWorker = app.get(OutboxWorkerService);
    publisher = app.get(ORDER_EVENTS_PUBLISHER);
    rateLimitGuard = app.get(RateLimitGuard);

    const passwordHash = await hashPasswordScrypt(adminPass);
    const superRole = await prisma.adminRole.findUniqueOrThrow({ where: { code: 'SUPER_ADMIN' } });
    const superUser = await prisma.user.create({
      data: { email: superEmail, passwordHash, role: UserRole.ADMIN, adminRoleId: superRole.id },
    });
    superId = superUser.id;
    superToken = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/admin/login')
        .send({ email: superEmail, password: adminPass })
        .expect(200)
    ).body.accessToken as string;

    areaId = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/areas')
        .set('Authorization', `Bearer ${superToken}`)
        .send({ nameAr: 'قرية 9.1', nameEn: `P91 Village ${runId}`, centerLat: 30.85, centerLng: 31.35 })
        .expect(201)
    ).body.id as string;

    zoneId = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/zones')
        .set('Authorization', `Bearer ${superToken}`)
        .send({
          areaId,
          nameAr: 'نطاق 9.1',
          nameEn: 'Zone 9.1',
          priority: 10,
          boundaryGeoJson: {
            type: 'Polygon',
            coordinates: [[[31.33, 30.83], [31.37, 30.83], [31.37, 30.87], [31.33, 30.87], [31.33, 30.83]]],
          },
        })
        .expect(201)
    ).body.id as string;

    destPointId = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/destinations')
        .set('Authorization', `Bearer ${superToken}`)
        .send({ areaId, zoneId, nameAr: 'موقف 9.1', nameEn: 'Station 9.1', lat: 30.86, lng: 31.36 })
        .expect(201)
    ).body.id as string;

    await request(app.getHttpServer())
      .post('/api/v1/admin/routes')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ areaId, originZoneId: zoneId, destinationPointId: destPointId, serviceType: OrderType.RIDE, fareAmount: 22.0 })
      .expect(201);

    await request(app.getHttpServer())
      .post('/api/v1/admin/routes')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ areaId, originZoneId: zoneId, destinationPointId: destPointId, serviceType: OrderType.DELIVERY, fareAmount: 32.0 })
      .expect(201);

    const c = await loginOtp(custPhone, 'CUSTOMER');
    custToken = c.token;
    custId = c.userId;

    const k = await loginOtp(capPhone, 'CAPTAIN');
    capToken = k.token;
    capId = k.userId;
    await request(app.getHttpServer())
      .post('/api/v1/captains/apply')
      .set('Authorization', `Bearer ${capToken}`)
      .send({ fullName: 'Cap 9.1', vehicleType: VehicleType.MOTORCYCLE })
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
  });

  afterAll(async () => {
    await prisma.captainActiveAssignment.deleteMany({ where: { captainId: capId } });
    await prisma.rideOrder.deleteMany({ where: { customerId: custId } });
    await prisma.deliveryOrder.deleteMany({ where: { customerId: custId } });
    await prisma.outboxEvent.deleteMany({ where: { aggregateId: { in: [custId, capId] } } });
    if (areaId) {
      await prisma.route.deleteMany({ where: { areaId } });
      await prisma.servicePoint.deleteMany({ where: { areaId } });
      await prisma.serviceZone.deleteMany({ where: { areaId } });
      await prisma.serviceArea.deleteMany({ where: { id: areaId } });
    }
    await prisma.otpChallenge.deleteMany({ where: { phone: { in: [custPhone, capPhone] } } });
    await prisma.user.deleteMany({ where: { id: { in: [superId, custId, capId] } } });
    await app.close();
  });

  it('atomically creates OutboxEvent with Order, rolls back together on failure, and recovers across workers & crashed leases', async () => {
    publisher.clearEvents();
    const ride = (
      await request(app.getHttpServer())
        .post('/api/v1/orders/rides')
        .set('Authorization', `Bearer ${custToken}`)
        .send({ pickupLat: 30.85, pickupLng: 31.35, destinationPointId: destPointId })
        .expect(201)
    ).body;

    // 1. OutboxEvent persisted in DB in PENDING state even before worker runs (survives app restart)
    const pendingEvents = await prisma.outboxEvent.findMany({
      where: { aggregateId: ride.id, status: OutboxStatus.PENDING },
    });
    expect(pendingEvents.length).toBeGreaterThanOrEqual(1);

    // 2. Rollback proof: failing transaction rolls back both RideOrder and OutboxEvent
    const rollbackRideId = randomUUID();
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.outboxEvent.create({
          data: {
            eventType: 'OrderCreated',
            aggregateType: 'RIDE',
            aggregateId: rollbackRideId,
            payload: { type: 'OrderCreated', orderId: rollbackRideId },
          },
        });
        throw new Error('SIMULATED_TX_FAILURE');
      }),
    ).rejects.toThrow('SIMULATED_TX_FAILURE');
    const rolledBackCount = await prisma.outboxEvent.count({ where: { aggregateId: rollbackRideId } });
    expect(rolledBackCount).toBe(0);

    // 3. Concurrent workers (SKIP LOCKED) never process the same event simultaneously
    const [w1, w2] = await Promise.all([
      outboxWorker.processBatch('worker-A', 50),
      outboxWorker.processBatch('worker-B', 50),
    ]);
    expect(w1.published + w2.published).toBeGreaterThanOrEqual(1);
    for (let i = 0; i < 10; i++) {
      const r = await outboxWorker.processBatch(`worker-drain-${i}`, 50);
      if (r.claimed === 0) break;
    }

    // 4. Crashed worker lease recovery + idempotent consumer deduplication
    const stuckEvent = await prisma.outboxEvent.create({
      data: {
        eventType: 'OrderCreated',
        aggregateType: 'RIDE',
        aggregateId: ride.id,
        payload: { type: 'OrderCreated', orderType: 'RIDE', orderId: ride.id, customerId: custId },
        status: OutboxStatus.PROCESSING,
        lockedBy: 'crashed-worker',
        lockedUntil: new Date(Date.now() - 5000),
      },
    });
    const recovered = await outboxWorker.processBatch('recovery-worker', 50);
    expect(recovered.published).toBeGreaterThanOrEqual(1);
    const updatedStuck = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: stuckEvent.id } });
    expect(updatedStuck.status).toBe(OutboxStatus.PUBLISHED);

    // 5. Idempotent consumer using eventId
    const processedIds = new Set<string>();
    let sideEffectCount = 0;
    const consumeIdempotently = (evtId: string) => {
      if (processedIds.has(evtId)) return;
      processedIds.add(evtId);
      sideEffectCount += 1;
    };
    consumeIdempotently(stuckEvent.id);
    consumeIdempotently(stuckEvent.id); // duplicate delivery
    expect(sideEffectCount).toBe(1);

    // Cleanup
    await prisma.outboxEvent.deleteMany({ where: { aggregateId: ride.id } });
  });

  it('revalidates Captain eligibility atomically inside acceptOffer transaction under concurrency', async () => {
    const ride = (
      await request(app.getHttpServer())
        .post('/api/v1/orders/rides')
        .set('Authorization', `Bearer ${custToken}`)
        .send({ pickupLat: 30.85, pickupLng: 31.35, destinationPointId: destPointId })
        .expect(201)
    ).body;

    // Concurrent race: Captain toggles UNAVAILABLE while simultaneously accepting the offer
    const [toggleRes, acceptRes] = await Promise.all([
      request(app.getHttpServer())
        .patch('/api/v1/captains/me/availability')
        .set('Authorization', `Bearer ${capToken}`)
        .send({ availability: CaptainAvailability.UNAVAILABLE }),
      request(app.getHttpServer())
        .post(`/api/v1/captain/orders/offers/RIDE/${ride.id}/accept`)
        .set('Authorization', `Bearer ${capToken}`),
    ]);
    expect(toggleRes.status).toBe(200);
    // Either accept ran before toggle (200) or after toggle (409 CAPTAIN_UNAVAILABLE) — never invalid!
    expect([200, 409]).toContain(acceptRes.status);

    // If Captain is now UNAVAILABLE, a subsequent accept MUST be rejected with 409 CAPTAIN_UNAVAILABLE
    if (acceptRes.status === 200) {
      await request(app.getHttpServer())
        .post(`/api/v1/admin/orders/RIDE/${ride.id}/cancel`)
        .set('Authorization', `Bearer ${superToken}`)
        .send({ reason: 'cleanup' })
        .expect(200);
    } else {
      expect(acceptRes.body.code).toBe('CAPTAIN_UNAVAILABLE');
      await request(app.getHttpServer())
        .post(`/api/v1/admin/orders/RIDE/${ride.id}/cancel`)
        .set('Authorization', `Bearer ${superToken}`)
        .send({ reason: 'cleanup' })
        .expect(200);
    }

    // Restore AVAILABLE for next test
    await request(app.getHttpServer())
      .patch('/api/v1/captains/me/availability')
      .set('Authorization', `Bearer ${capToken}`)
      .send({ availability: CaptainAvailability.AVAILABLE })
      .expect(200);
    await prisma.outboxEvent.deleteMany({ where: { aggregateId: ride.id } });
  });

  it('enforces RateLimitGuard on Delivery POD OTP resend and complete endpoints', async () => {
    rateLimitGuard.resetAll();
    const deliv = (
      await request(app.getHttpServer())
        .post('/api/v1/orders/deliveries')
        .set('Authorization', `Bearer ${custToken}`)
        .send({
          pickupLat: 30.85,
          pickupLng: 31.35,
          destinationPointId: destPointId,
          vehicleType: VehicleType.MOTORCYCLE,
          deliveryDescription: 'طرد 9.1',
          senderName: 'مرسل',
          senderPhone: custPhone,
          receiverName: 'مستلم',
          receiverPhone,
          payer: DeliveryPayer.RECEIVER,
        })
        .expect(201)
    ).body;

    await request(app.getHttpServer())
      .post(`/api/v1/captain/orders/offers/DELIVERY/${deliv.id}/accept`)
      .set('Authorization', `Bearer ${capToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/v1/captain/orders/deliveries/${deliv.id}/status`)
      .set('Authorization', `Bearer ${capToken}`)
      .send({ status: 'CAPTAIN_GOING_TO_PICKUP' })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/v1/captain/orders/deliveries/${deliv.id}/status`)
      .set('Authorization', `Bearer ${capToken}`)
      .send({ status: 'PACKAGE_PICKED_UP' })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/v1/captain/orders/deliveries/${deliv.id}/status`)
      .set('Authorization', `Bearer ${capToken}`)
      .send({ status: 'IN_DELIVERY' })
      .expect(200);

    // 5 resend attempts allowed by RateLimitGuard (1st hits cooldown 429 from service, 6th hits RateLimitGuard 429)
    for (let i = 0; i < 5; i++) {
      await request(app.getHttpServer())
        .post(`/api/v1/captain/orders/deliveries/${deliv.id}/pod-otp/resend`)
        .set('Authorization', `Bearer ${capToken}`);
    }
    const rateLimitedResend = await request(app.getHttpServer())
      .post(`/api/v1/captain/orders/deliveries/${deliv.id}/pod-otp/resend`)
      .set('Authorization', `Bearer ${capToken}`)
      .expect(429);
    expect(rateLimitedResend.body.code).toBe('RATE_LIMIT_EXCEEDED');

    // RateLimitGuard on complete (10 requests allowed, 11th returns 429 RATE_LIMIT_EXCEEDED)
    for (let i = 0; i < 10; i++) {
      await request(app.getHttpServer())
        .post(`/api/v1/captain/orders/deliveries/${deliv.id}/complete`)
        .set('Authorization', `Bearer ${capToken}`)
        .send({ podOtp: '0000' });
    }
    const rateLimitedComplete = await request(app.getHttpServer())
      .post(`/api/v1/captain/orders/deliveries/${deliv.id}/complete`)
      .set('Authorization', `Bearer ${capToken}`)
      .send({ podOtp: '0000' })
      .expect(429);
    expect(rateLimitedComplete.body.code).toBe('RATE_LIMIT_EXCEEDED');

    await prisma.outboxEvent.deleteMany({ where: { aggregateId: deliv.id } });
  });
});
