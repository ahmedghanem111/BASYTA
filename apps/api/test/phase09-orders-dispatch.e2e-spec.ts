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
  Prisma,
  UserRole,
  VehicleType,
} from '@prisma/client';
import request from 'supertest';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { AppModule } = require('../src/app.module') as typeof import('../src/app.module');
import { hashPasswordScrypt } from '../src/common/crypto/crypto.util';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { MockSmsProvider, SMS_PROVIDER } from '../src/modules/auth/providers/sms.provider';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Phase 09 Orders & Dispatch Engine (Concurrency, Security & E2E on basyta_dev)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let smsProvider: MockSmsProvider;

  const runId = Date.now().toString().slice(-6);
  const superEmail = `p9_super_${runId}@basyta.test`;
  const cust1Phone = `+201311${runId}`;
  const cust2Phone = `+201322${runId}`;
  const cap1Phone = `+201333${runId}`;
  const cap2Phone = `+201344${runId}`;
  const unapprovedCapPhone = `+201355${runId}`;
  const receiverPhone = `+201366${runId}`;
  const adminPass = 'AdminStrong#Password2026';

  let superToken = '';
  let cust1Token = '';
  let cust2Token = '';
  let cap1Token = '';
  let cap2Token = '';
  let superId = '';
  let cust1Id = '';
  let cust2Id = '';
  let cap1Id = '';
  let cap2Id = '';
  let unapprovedCapId = '';

  let areaId = '';
  let zoneId = '';
  let destPointId = '';
  let rideRouteId = '';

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

    // Geography & Routes setup
    const areaRes = await request(app.getHttpServer())
      .post('/api/v1/admin/areas')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ nameAr: 'قرية 9', nameEn: `P9 Village ${runId}`, centerLat: 30.8, centerLng: 31.3 })
      .expect(201);
    areaId = areaRes.body.id as string;

    const zoneRes = await request(app.getHttpServer())
      .post('/api/v1/admin/zones')
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        areaId,
        nameAr: 'نطاق 9',
        nameEn: 'Zone 9',
        priority: 10,
        boundaryGeoJson: {
          type: 'Polygon',
          coordinates: [[[31.28, 30.78], [31.32, 30.78], [31.32, 30.82], [31.28, 30.82], [31.28, 30.78]]],
        },
      })
      .expect(201);
    zoneId = zoneRes.body.id as string;

    const destRes = await request(app.getHttpServer())
      .post('/api/v1/admin/destinations')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ areaId, zoneId, nameAr: 'موقف 9', nameEn: 'Station 9', lat: 30.81, lng: 31.31 })
      .expect(201);
    destPointId = destRes.body.id as string;

    rideRouteId = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/routes')
        .set('Authorization', `Bearer ${superToken}`)
        .send({ areaId, originZoneId: zoneId, destinationPointId: destPointId, serviceType: OrderType.RIDE, fareAmount: 20.0 })
        .expect(201)
    ).body.id as string;

    await request(app.getHttpServer())
      .post('/api/v1/admin/routes')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ areaId, originZoneId: zoneId, destinationPointId: destPointId, serviceType: OrderType.DELIVERY, fareAmount: 30.0 })
      .expect(201);

    // Customers & Captains
    const c1 = await loginOtp(cust1Phone, 'CUSTOMER');
    cust1Token = c1.token;
    cust1Id = c1.userId;

    const c2 = await loginOtp(cust2Phone, 'CUSTOMER');
    cust2Token = c2.token;
    cust2Id = c2.userId;

    const k1 = await loginOtp(cap1Phone, 'CAPTAIN');
    cap1Token = k1.token;
    cap1Id = k1.userId;
    await request(app.getHttpServer())
      .post('/api/v1/captains/apply')
      .set('Authorization', `Bearer ${cap1Token}`)
      .send({ fullName: 'Cap One', vehicleType: VehicleType.MOTORCYCLE })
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

    const k2 = await loginOtp(cap2Phone, 'CAPTAIN');
    cap2Token = k2.token;
    cap2Id = k2.userId;
    await request(app.getHttpServer())
      .post('/api/v1/captains/apply')
      .set('Authorization', `Bearer ${cap2Token}`)
      .send({ fullName: 'Cap Two', vehicleType: VehicleType.MOTORCYCLE })
      .expect(201);
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/captains/${cap2Id}/decision`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({ approvalStatus: CaptainApprovalStatus.APPROVED })
      .expect(200);
    await request(app.getHttpServer())
      .patch('/api/v1/captains/me/availability')
      .set('Authorization', `Bearer ${cap2Token}`)
      .send({ availability: CaptainAvailability.AVAILABLE })
      .expect(200);

    const ku = await loginOtp(unapprovedCapPhone, 'CAPTAIN');
    unapprovedCapId = ku.userId;
    await request(app.getHttpServer())
      .post('/api/v1/captains/apply')
      .set('Authorization', `Bearer ${ku.token}`)
      .send({ fullName: 'Unapproved', vehicleType: VehicleType.MOTORCYCLE })
      .expect(201);
  });

  afterAll(async () => {
    await prisma.captainActiveAssignment.deleteMany({ where: { captainId: { in: [cap1Id, cap2Id] } } });
    await prisma.rideOrder.deleteMany({ where: { customerId: { in: [cust1Id, cust2Id] } } });
    await prisma.deliveryOrder.deleteMany({ where: { customerId: { in: [cust1Id, cust2Id] } } });
    if (areaId) {
      await prisma.route.deleteMany({ where: { areaId } });
      await prisma.servicePoint.deleteMany({ where: { areaId } });
      await prisma.serviceZone.deleteMany({ where: { areaId } });
      await prisma.serviceArea.deleteMany({ where: { id: areaId } });
    }
    await prisma.otpChallenge.deleteMany({
      where: { phone: { in: [cust1Phone, cust2Phone, cap1Phone, cap2Phone, unapprovedCapPhone] } },
    });
    await prisma.user.deleteMany({
      where: { id: { in: [superId, cust1Id, cust2Id, cap1Id, cap2Id, unapprovedCapId] } },
    });
    await app.close();
  });

  it('creates Ride with immutable price snapshot, blocks fare manipulation & due-limit violation', async () => {
    // Reject fare manipulation
    await request(app.getHttpServer())
      .post('/api/v1/orders/rides')
      .set('Authorization', `Bearer ${cust1Token}`)
      .send({ pickupLat: 30.8, pickupLng: 31.3, destinationPointId: destPointId, fareAmount: 1 })
      .expect(400);

    // Reject out-of-zone pickup
    await request(app.getHttpServer())
      .post('/api/v1/orders/rides')
      .set('Authorization', `Bearer ${cust1Token}`)
      .send({ pickupLat: 30.1, pickupLng: 31.1, destinationPointId: destPointId })
      .expect(422);

    // Create ride idempotently
    const idemKey = `ride_idem_${runId}`;
    const res1 = await request(app.getHttpServer())
      .post('/api/v1/orders/rides')
      .set('Authorization', `Bearer ${cust1Token}`)
      .set('Idempotency-Key', idemKey)
      .send({ pickupLat: 30.8, pickupLng: 31.3, destinationPointId: destPointId })
      .expect(201);
    expect(res1.body.fareAmount).toBe('20');

    const res2 = await request(app.getHttpServer())
      .post('/api/v1/orders/rides')
      .set('Authorization', `Bearer ${cust1Token}`)
      .set('Idempotency-Key', idemKey)
      .send({ pickupLat: 30.8, pickupLng: 31.3, destinationPointId: destPointId })
      .expect(201);
    expect(res2.body.id).toBe(res1.body.id);

    // Change route price -> existing order snapshot must remain '20'
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/routes/${rideRouteId}`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({ fareAmount: 45 })
      .expect(200);

    const fetched = await request(app.getHttpServer())
      .get(`/api/v1/orders/RIDE/${res1.body.id}`)
      .set('Authorization', `Bearer ${cust1Token}`)
      .expect(200);
    expect(fetched.body.fareAmount).toBe('20');

    // IDOR: cust2 cannot view cust1's ride
    await request(app.getHttpServer())
      .get(`/api/v1/orders/RIDE/${res1.body.id}`)
      .set('Authorization', `Bearer ${cust2Token}`)
      .expect(403);

    // Unapproved captain never received an offer
    const unapprovedOffers = await prisma.captainOffer.count({
      where: { captainId: unapprovedCapId, rideOrderId: res1.body.id },
    });
    expect(unapprovedOffers).toBe(0);

    // Customer due limit exceeded blocks creation
    await prisma.customerProfile.update({
      where: { userId: cust2Id },
      data: { customerDueBalance: new Prisma.Decimal('150.00') },
    });
    await request(app.getHttpServer())
      .post('/api/v1/orders/rides')
      .set('Authorization', `Bearer ${cust2Token}`)
      .send({ pickupLat: 30.8, pickupLng: 31.3, destinationPointId: destPointId })
      .expect(422);
    await prisma.customerProfile.update({
      where: { userId: cust2Id },
      data: { customerDueBalance: new Prisma.Decimal('0.00') },
    });

    // Clean up ride via cancel for next concurrency tests
    await request(app.getHttpServer())
      .post(`/api/v1/orders/RIDE/${res1.body.id}/cancel`)
      .set('Authorization', `Bearer ${cust1Token}`)
      .send({ reason: 'cleanup' })
      .expect(200);
  });

  it('prevents race conditions: 2 captains accepting 1 order & 1 captain accepting 2 orders simultaneously', async () => {
    const ride = (
      await request(app.getHttpServer())
        .post('/api/v1/orders/rides')
        .set('Authorization', `Bearer ${cust1Token}`)
        .send({ pickupLat: 30.8, pickupLng: 31.3, destinationPointId: destPointId })
        .expect(201)
    ).body;

    // Two captains race to accept the same ride
    const [r1, r2] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/captain/orders/offers/RIDE/${ride.id}/accept`)
        .set('Authorization', `Bearer ${cap1Token}`),
      request(app.getHttpServer())
        .post(`/api/v1/captain/orders/offers/RIDE/${ride.id}/accept`)
        .set('Authorization', `Bearer ${cap2Token}`),
    ]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 409]);

    const winnerToken = r1.status === 200 ? cap1Token : cap2Token;
    const loserToken = r1.status === 200 ? cap2Token : cap1Token;

    // Idempotent retry by winning captain returns 200
    await request(app.getHttpServer())
      .post(`/api/v1/captain/orders/offers/RIDE/${ride.id}/accept`)
      .set('Authorization', `Bearer ${winnerToken}`)
      .expect(200);

    // Complete ride to release assignment
    await request(app.getHttpServer())
      .patch(`/api/v1/captain/orders/rides/${ride.id}/status`)
      .set('Authorization', `Bearer ${winnerToken}`)
      .send({ status: 'CAPTAIN_ARRIVING' })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/v1/captain/orders/rides/${ride.id}/status`)
      .set('Authorization', `Bearer ${winnerToken}`)
      .send({ status: 'IN_PROGRESS' })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/v1/captain/orders/rides/${ride.id}/status`)
      .set('Authorization', `Bearer ${winnerToken}`)
      .send({ status: 'COMPLETED' })
      .expect(200);

    // Now test 1 captain accepting 1 Ride and 1 Delivery simultaneously
    const ride2 = (
      await request(app.getHttpServer())
        .post('/api/v1/orders/rides')
        .set('Authorization', `Bearer ${cust1Token}`)
        .send({ pickupLat: 30.8, pickupLng: 31.3, destinationPointId: destPointId })
        .expect(201)
    ).body;
    const deliv = (
      await request(app.getHttpServer())
        .post('/api/v1/orders/deliveries')
        .set('Authorization', `Bearer ${cust2Token}`)
        .send({
          pickupLat: 30.8,
          pickupLng: 31.3,
          destinationPointId: destPointId,
          vehicleType: VehicleType.MOTORCYCLE,
          deliveryDescription: 'طرد اختبار',
          senderName: 'مرسل',
          senderPhone: cust2Phone,
          receiverName: 'مستلم',
          receiverPhone,
          payer: DeliveryPayer.RECEIVER,
        })
        .expect(201)
    ).body;

    const [a1, a2] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/captain/orders/offers/RIDE/${ride2.id}/accept`)
        .set('Authorization', `Bearer ${loserToken}`),
      request(app.getHttpServer())
        .post(`/api/v1/captain/orders/offers/DELIVERY/${deliv.id}/accept`)
        .set('Authorization', `Bearer ${loserToken}`),
    ]);
    expect([a1.status, a2.status].sort()).toEqual([200, 409]);

    // Cleanup via admin cancel
    await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/RIDE/${ride2.id}/cancel`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({ reason: 'test cleanup' })
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/DELIVERY/${deliv.id}/cancel`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({ reason: 'test cleanup' })
      .expect(200);
  });

  it('enforces expired offer rejection, Delivery POD OTP security & concurrency, and cancellation fee intent', async () => {
    const deliv = (
      await request(app.getHttpServer())
        .post('/api/v1/orders/deliveries')
        .set('Authorization', `Bearer ${cust1Token}`)
        .send({
          pickupLat: 30.8,
          pickupLng: 31.3,
          destinationPointId: destPointId,
          vehicleType: VehicleType.MOTORCYCLE,
          deliveryDescription: 'طلب مطعم',
          senderName: 'مرسل',
          senderPhone: cust1Phone,
          receiverName: 'مستلم',
          receiverPhone,
          payer: DeliveryPayer.SENDER,
        })
        .expect(201)
    ).body;

    // Force cap2 offer expired -> accept must fail with 409 OFFER_EXPIRED
    await prisma.captainOffer.updateMany({
      where: { captainId: cap2Id, deliveryOrderId: deliv.id },
      data: { expiresAt: new Date(Date.now() - 5000) },
    });
    const expRes = await request(app.getHttpServer())
      .post(`/api/v1/captain/orders/offers/DELIVERY/${deliv.id}/accept`)
      .set('Authorization', `Bearer ${cap2Token}`)
      .expect(409);
    expect(expRes.body.code).toBe('OFFER_EXPIRED');

    // cap1 accepts and moves through Delivery states
    await request(app.getHttpServer())
      .post(`/api/v1/captain/orders/offers/DELIVERY/${deliv.id}/accept`)
      .set('Authorization', `Bearer ${cap1Token}`)
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/v1/captain/orders/deliveries/${deliv.id}/status`)
      .set('Authorization', `Bearer ${cap1Token}`)
      .send({ status: 'CAPTAIN_GOING_TO_PICKUP' })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/v1/captain/orders/deliveries/${deliv.id}/status`)
      .set('Authorization', `Bearer ${cap1Token}`)
      .send({ status: 'PACKAGE_PICKED_UP' })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/v1/captain/orders/deliveries/${deliv.id}/status`)
      .set('Authorization', `Bearer ${cap1Token}`)
      .send({ status: 'IN_DELIVERY' })
      .expect(200);

    const podOtp = smsProvider.getLastOtpForTesting(receiverPhone)!;
    expect(podOtp).toMatch(/^\d{4}$/);

    // Verify no plaintext OTP stored in DB
    const otpRow = await prisma.deliveryProofOtp.findFirstOrThrow({
      where: { deliveryOrderId: deliv.id },
    });
    expect(otpRow.otpHmac).not.toBe(podOtp);

    // Wrong OTP rejected
    const wrongOtp = podOtp === '0000' ? '1111' : '0000';
    await request(app.getHttpServer())
      .post(`/api/v1/captain/orders/deliveries/${deliv.id}/complete`)
      .set('Authorization', `Bearer ${cap1Token}`)
      .send({ podOtp: wrongOtp })
      .expect(401);

    // Concurrent valid OTP completion -> strictly 1 succeeds, 1 fails
    const [c1, c2] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/captain/orders/deliveries/${deliv.id}/complete`)
        .set('Authorization', `Bearer ${cap1Token}`)
        .send({ podOtp }),
      request(app.getHttpServer())
        .post(`/api/v1/captain/orders/deliveries/${deliv.id}/complete`)
        .set('Authorization', `Bearer ${cap1Token}`)
        .send({ podOtp }),
    ]);
    const podStatuses = [c1.status, c2.status].sort();
    expect(podStatuses[0]).toBe(200);
    expect([400, 401]).toContain(podStatuses[1]);

    // Test cancellation fee preview + idempotent cancellation at CAPTAIN_ARRIVING
    const rideFee = (
      await request(app.getHttpServer())
        .post('/api/v1/orders/rides')
        .set('Authorization', `Bearer ${cust1Token}`)
        .send({ pickupLat: 30.8, pickupLng: 31.3, destinationPointId: destPointId })
        .expect(201)
    ).body;
    await request(app.getHttpServer())
      .post(`/api/v1/captain/orders/offers/RIDE/${rideFee.id}/accept`)
      .set('Authorization', `Bearer ${cap1Token}`)
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/v1/captain/orders/rides/${rideFee.id}/status`)
      .set('Authorization', `Bearer ${cap1Token}`)
      .send({ status: 'CAPTAIN_ARRIVING' })
      .expect(200);

    const preview = await request(app.getHttpServer())
      .get(`/api/v1/orders/RIDE/${rideFee.id}/cancellation-preview`)
      .set('Authorization', `Bearer ${cust1Token}`)
      .expect(200);
    expect(preview.body.isFree).toBe(false);
    expect(preview.body.feeAmount).toBe('10.00');

    const cancelKey = `cancel_idem_${runId}`;
    const [can1, can2] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/orders/RIDE/${rideFee.id}/cancel`)
        .set('Authorization', `Bearer ${cust1Token}`)
        .set('Idempotency-Key', cancelKey)
        .send({ reason: 'تأخر' }),
      request(app.getHttpServer())
        .post(`/api/v1/orders/RIDE/${rideFee.id}/cancel`)
        .set('Authorization', `Bearer ${cust1Token}`)
        .set('Idempotency-Key', cancelKey)
        .send({ reason: 'تأخر' }),
    ]);
    expect(can1.status).toBe(200);
    expect(can2.status).toBe(200);

    // Fee intent recorded once, and CustomerProfile.customerDueBalance untouched in Phase 09
    const cancelCount = await prisma.cancellation.count({ where: { rideOrderId: rideFee.id } });
    expect(cancelCount).toBe(1);
    const custProfile = await prisma.customerProfile.findUniqueOrThrow({ where: { userId: cust1Id } });
    expect(custProfile.customerDueBalance.toString()).toBe('0');
  });
});
