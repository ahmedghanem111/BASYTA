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
  UserRole,
  VehicleType,
} from '@prisma/client';
import request from 'supertest';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { AppModule } = require('../src/app.module') as typeof import('../src/app.module');
import { hashPasswordScrypt } from '../src/common/crypto/crypto.util';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { RateLimitGuard } from '../src/common/guards/rate-limit.guard';
import { MockSmsProvider, SMS_PROVIDER } from '../src/modules/auth/providers/sms.provider';
import { OutboxWorkerService } from '../src/modules/orders/events/outbox-worker.service';
import { SettlementsService } from '../src/modules/settlements/settlements.service';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Phase 10 Financial Engine (E2E, Accounting & Concurrency on basyta_dev)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let smsProvider: MockSmsProvider;
  let outboxWorker: OutboxWorkerService;
  let settlementsService: SettlementsService;
  let rateLimitGuard: RateLimitGuard;

  const runId = Date.now().toString().slice(-6);
  const superEmail = `p10_super_${runId}@basyta.test`;
  const supportEmail = `p10_support_${runId}@basyta.test`;
  const custPhone = `+201611${runId}`;
  const capPhone = `+201622${runId}`;
  const cap2Phone = `+201633${runId}`;
  const adminPass = 'AdminStrong#Password2026';

  let superToken = '';
  let supportToken = '';
  let custToken = '';
  let capToken = '';
  let cap2Token = '';
  let superId = '';
  let supportId = '';
  let custId = '';
  let capId = '';
  let cap2Id = '';
  let areaId = '';
  let zoneId = '';
  let destPointId = '';
  let rideRouteId = '';
  let delivRouteId = '';

  async function otpLogin(phone: string, role: 'CUSTOMER' | 'CAPTAIN'): Promise<string> {
    rateLimitGuard.resetAll();
    await request(app.getHttpServer()).post('/api/v1/auth/otp/request').send({ phone, role }).expect(200);
    const otp = smsProvider.getLastOtpForTesting(phone)!;
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/otp/verify')
      .send({ phone, otp, role })
      .expect(200);
    return res.body.accessToken as string;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();

    prisma = app.get(PrismaService);
    smsProvider = app.get(SMS_PROVIDER);
    outboxWorker = app.get(OutboxWorkerService);
    settlementsService = app.get(SettlementsService);
    rateLimitGuard = app.get(RateLimitGuard);

    const passwordHash = await hashPasswordScrypt(adminPass);
    const superRole = await prisma.adminRole.findUniqueOrThrow({ where: { code: 'SUPER_ADMIN' } });
    const supportRole = await prisma.adminRole.findUniqueOrThrow({ where: { code: 'SUPPORT_AGENT' } });

    const [superUser, supportUser] = await Promise.all([
      prisma.user.create({
        data: { email: superEmail, passwordHash, role: UserRole.ADMIN, adminRoleId: superRole.id },
      }),
      prisma.user.create({
        data: { email: supportEmail, passwordHash, role: UserRole.ADMIN, adminRoleId: supportRole.id },
      }),
    ]);
    superId = superUser.id;
    supportId = supportUser.id;

    superToken = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/admin/login')
        .send({ email: superEmail, password: adminPass })
        .expect(200)
    ).body.accessToken;

    supportToken = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/admin/login')
        .send({ email: supportEmail, password: adminPass })
        .expect(200)
    ).body.accessToken;

    custToken = await otpLogin(custPhone, 'CUSTOMER');
    capToken = await otpLogin(capPhone, 'CAPTAIN');
    cap2Token = await otpLogin(cap2Phone, 'CAPTAIN');

    custId = (await request(app.getHttpServer()).get('/api/v1/users/me').set('Authorization', `Bearer ${custToken}`).expect(200)).body.id;

    await request(app.getHttpServer())
      .post('/api/v1/captains/apply')
      .set('Authorization', `Bearer ${capToken}`)
      .send({ fullName: 'Captain P10 One', vehicleType: VehicleType.MOTORCYCLE })
      .expect(201);
    capId = (await request(app.getHttpServer()).get('/api/v1/captains/me').set('Authorization', `Bearer ${capToken}`).expect(200)).body.userId;

    await request(app.getHttpServer())
      .post('/api/v1/captains/apply')
      .set('Authorization', `Bearer ${cap2Token}`)
      .send({ fullName: 'Captain P10 Two', vehicleType: VehicleType.MOTORCYCLE })
      .expect(201);
    cap2Id = (await request(app.getHttpServer()).get('/api/v1/captains/me').set('Authorization', `Bearer ${cap2Token}`).expect(200)).body.userId;

    for (const id of [capId, cap2Id]) {
      await request(app.getHttpServer())
        .patch(`/api/v1/admin/captains/${id}/decision`)
        .set('Authorization', `Bearer ${superToken}`)
        .send({ approvalStatus: CaptainApprovalStatus.APPROVED })
        .expect(200);
    }
    await request(app.getHttpServer())
      .patch('/api/v1/captains/me/availability')
      .set('Authorization', `Bearer ${capToken}`)
      .send({ availability: CaptainAvailability.AVAILABLE })
      .expect(200);

    // Geography + Fixed Routes (100 EGP Ride, 50 EGP Delivery)
    areaId = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/areas')
        .set('Authorization', `Bearer ${superToken}`)
        .send({ nameAr: 'منطقة ١٠', nameEn: 'Area 10', centerLat: 30.95, centerLng: 31.45 })
        .expect(201)
    ).body.id;

    zoneId = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/zones')
        .set('Authorization', `Bearer ${superToken}`)
        .send({
          areaId,
          nameAr: 'نطاق ١٠',
          nameEn: 'Zone 10',
          priority: 10,
          boundaryGeoJson: {
            type: 'Polygon',
            coordinates: [[[31.40, 30.90], [31.50, 30.90], [31.50, 31.00], [31.40, 31.00], [31.40, 30.90]]],
          },
        })
        .expect(201)
    ).body.id;

    destPointId = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/destinations')
        .set('Authorization', `Bearer ${superToken}`)
        .send({ areaId, zoneId, nameAr: 'السوق ١٠', nameEn: 'Market 10', lat: 30.96, lng: 31.46 })
        .expect(201)
    ).body.id;

    rideRouteId = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/routes')
        .set('Authorization', `Bearer ${superToken}`)
        .send({ areaId, originZoneId: zoneId, destinationPointId: destPointId, serviceType: OrderType.RIDE, fareAmount: 100.0 })
        .expect(201)
    ).body.id;

    delivRouteId = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/routes')
        .set('Authorization', `Bearer ${superToken}`)
        .send({ areaId, originZoneId: zoneId, destinationPointId: destPointId, serviceType: OrderType.DELIVERY, fareAmount: 50.0 })
        .expect(201)
    ).body.id;
  });

  afterAll(async () => {
    // Restore captain_debt_threshold to unconfigured
    await prisma.platformSetting.update({
      where: { key: 'captain_debt_threshold' },
      data: { valueJson: { amount: null, currency: 'EGP', configured: false } },
    });

    const capIds = [capId, cap2Id].filter(Boolean);
    const userIds = [superId, supportId, custId, capId, cap2Id].filter(Boolean);
    const routeIds = [rideRouteId, delivRouteId].filter(Boolean);

    if (capIds.length > 0) {
      await prisma.settlementObjection.deleteMany({ where: { captainId: { in: capIds } } });
      await prisma.settlementItem.deleteMany({ where: { settlementPeriod: { captainId: { in: capIds } } } });
      await prisma.settlementPeriod.deleteMany({ where: { captainId: { in: capIds } } });
      await prisma.paymentAllocation.deleteMany({ where: { payment: { captainId: { in: capIds } } } });
      await prisma.captainPayment.deleteMany({ where: { captainId: { in: capIds } } });
      await prisma.commissionSnapshot.deleteMany({ where: { captainId: { in: capIds } } });
      await prisma.captainWalletProjection.deleteMany({ where: { captainId: { in: capIds } } });
      await prisma.captainActiveAssignment.deleteMany({ where: { captainId: { in: capIds } } });
    }
    if (custId) {
      await prisma.cancellationFeeRecord.deleteMany({ where: { customerId: custId } });
      await prisma.customerFinancialProjection.deleteMany({ where: { customerId: custId } });
      await prisma.deliveryOrder.deleteMany({ where: { customerId: custId } });
      await prisma.rideOrder.deleteMany({ where: { customerId: custId } });
    }
    if (capIds.length > 0 || custId) {
      await prisma.journalLine.deleteMany({
        where: {
          OR: [
            ...(capIds.length > 0 ? [{ captainId: { in: capIds } }] : []),
            ...(custId ? [{ customerId: custId }] : []),
          ],
        },
      });
    }
    if (superId) {
      await prisma.journalEntry.deleteMany({ where: { transaction: { createdByUserId: superId } } });
    }
    await prisma.journalEntry.deleteMany({ where: { lines: { none: {} } } });
    await prisma.financialTransaction.deleteMany({ where: { journalEntries: { none: {} } } });

    if (routeIds.length > 0) await prisma.route.deleteMany({ where: { id: { in: routeIds } } });
    if (destPointId) await prisma.servicePoint.deleteMany({ where: { id: destPointId } });
    if (zoneId) await prisma.serviceZone.deleteMany({ where: { id: zoneId } });
    if (areaId) await prisma.serviceArea.deleteMany({ where: { id: areaId } });
    await prisma.otpChallenge.deleteMany({ where: { phone: { in: [custPhone, capPhone, cap2Phone] } } });
    if (userIds.length > 0) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('posts double-entry commissions on ride & delivery completion, enforces idempotency, and handles cancellation fee assessment & collection', async () => {
    // 1. Complete 100 EGP Ride
    const ride = (
      await request(app.getHttpServer())
        .post('/api/v1/orders/rides')
        .set('Authorization', `Bearer ${custToken}`)
        .send({ pickupLat: 30.95, pickupLng: 31.45, destinationPointId: destPointId })
        .expect(201)
    ).body;

    await request(app.getHttpServer())
      .post(`/api/v1/captain/orders/offers/RIDE/${ride.id}/accept`)
      .set('Authorization', `Bearer ${capToken}`)
      .expect(200);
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

    // Run OutboxWorker until drained (respecting HoL blocking), plus extra batch -> must post commission exactly once
    for (let i = 0; i < 15; i++) {
      const r = await outboxWorker.processBatch(`p10-w1-${i}`, 50);
      if (r.claimed === 0) break;
    }
    await outboxWorker.processBatch('p10-w2', 50);

    const rideSnaps = await prisma.commissionSnapshot.findMany({ where: { rideOrderId: ride.id } });
    expect(rideSnaps).toHaveLength(1);
    expect(rideSnaps[0].commissionAmount.toFixed(2)).toBe('10.00');
    expect(rideSnaps[0].captainNetAmount.toFixed(2)).toBe('90.00');

    // Wallet must separate directCashCollected (100.00) from heldByPlatform (0.00) and debt (10.00)
    const w1 = (
      await request(app.getHttpServer())
        .get('/api/v1/captain/wallet')
        .set('Authorization', `Bearer ${capToken}`)
        .expect(200)
    ).body;
    expect(w1.economicEntitlements).toBe('90.00');
    expect(w1.directCashCollected).toBe('100.00');
    expect(w1.heldByPlatform).toBe('0.00');
    expect(w1.platformDebt).toBe('10.00');
    expect(w1.netBalance).toBe('-10.00');

    // 2. Complete 50 EGP Delivery (commission on 50.00 delivery fee only -> 5.00 EGP)
    const deliv = (
      await request(app.getHttpServer())
        .post('/api/v1/orders/deliveries')
        .set('Authorization', `Bearer ${custToken}`)
        .send({
          pickupLat: 30.95,
          pickupLng: 31.45,
          destinationPointId: destPointId,
          vehicleType: VehicleType.MOTORCYCLE,
          deliveryDescription: 'Groceries worth 800 EGP',
          senderName: 'Ali',
          senderPhone: custPhone,
          receiverName: 'Mona',
          receiverPhone: '+201099887766',
          payer: DeliveryPayer.SENDER,
        })
        .expect(201)
    ).body;

    await request(app.getHttpServer())
      .post(`/api/v1/captain/orders/offers/DELIVERY/${deliv.id}/accept`)
      .set('Authorization', `Bearer ${capToken}`)
      .expect(200);
    for (const next of ['CAPTAIN_GOING_TO_PICKUP', 'PACKAGE_PICKED_UP', 'IN_DELIVERY']) {
      await request(app.getHttpServer())
        .patch(`/api/v1/captain/orders/deliveries/${deliv.id}/status`)
        .set('Authorization', `Bearer ${capToken}`)
        .send({ status: next })
        .expect(200);
    }
    const podOtp = smsProvider.getLastOtpForTesting('+201099887766')!;
    await request(app.getHttpServer())
      .post(`/api/v1/captain/orders/deliveries/${deliv.id}/complete`)
      .set('Authorization', `Bearer ${capToken}`)
      .send({ podOtp })
      .expect(200);

    for (let i = 0; i < 15; i++) {
      const r = await outboxWorker.processBatch(`p10-w3-${i}`, 50);
      if (r.claimed === 0) break;
    }

    const w2 = (
      await request(app.getHttpServer())
        .get('/api/v1/captain/wallet')
        .set('Authorization', `Bearer ${capToken}`)
        .expect(200)
    ).body;
    expect(w2.economicEntitlements).toBe('135.00'); // 90 + 45
    expect(w2.directCashCollected).toBe('150.00'); // 100 + 50
    expect(w2.platformDebt).toBe('15.00'); // 10 + 5

    // 3. Cancellation Fee (10.00 EGP -> 7.00 Captain / 3.00 Platform)
    const rideCancel = (
      await request(app.getHttpServer())
        .post('/api/v1/orders/rides')
        .set('Authorization', `Bearer ${custToken}`)
        .send({ pickupLat: 30.95, pickupLng: 31.45, destinationPointId: destPointId })
        .expect(201)
    ).body;
    await request(app.getHttpServer())
      .post(`/api/v1/captain/orders/offers/RIDE/${rideCancel.id}/accept`)
      .set('Authorization', `Bearer ${capToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/v1/captain/orders/rides/${rideCancel.id}/status`)
      .set('Authorization', `Bearer ${capToken}`)
      .send({ status: 'CAPTAIN_ARRIVING' })
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/v1/orders/RIDE/${rideCancel.id}/cancel`)
      .set('Authorization', `Bearer ${custToken}`)
      .set('Idempotency-Key', `p10-cancel-${runId}`)
      .send({ reason: 'Changed mind' })
      .expect(200);

    for (let i = 0; i < 15; i++) {
      const r = await outboxWorker.processBatch(`p10-w4-${i}`, 50);
      if (r.claimed === 0) break;
    }

    const feeRecord = await prisma.cancellationFeeRecord.findFirstOrThrow({ where: { orderId: rideCancel.id } });
    expect(feeRecord.captainAmount.toFixed(2)).toBe('7.00');
    expect(feeRecord.platformAmount.toFixed(2)).toBe('3.00');

    const custProfile = await prisma.customerProfile.findUniqueOrThrow({ where: { userId: custId } });
    expect(custProfile.customerDueBalance.toFixed(2)).toBe('10.00');

    // Before collection, heldByPlatform is STILL 0.00
    const wBeforeCollect = await prisma.captainWalletProjection.findUniqueOrThrow({ where: { captainId: capId } });
    expect(wBeforeCollect.heldByPlatform.toFixed(2)).toBe('0.00');

    // Collect cancellation fee -> customer debt cleared, 7.00 moves to heldByPlatform
    await request(app.getHttpServer())
      .post(`/api/v1/admin/financial/cancellation-fees/${feeRecord.id}/collect`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({ method: 'CASH_HANDOVER', idempotencyKey: `collect-${feeRecord.id}` })
      .expect(201);

    const custAfterCollect = await prisma.customerProfile.findUniqueOrThrow({ where: { userId: custId } });
    expect(custAfterCollect.customerDueBalance.toFixed(2)).toBe('0.00');

    const wAfterCollect = await prisma.captainWalletProjection.findUniqueOrThrow({ where: { captainId: capId } });
    expect(wAfterCollect.heldByPlatform.toFixed(2)).toBe('7.00');
  }, 20_000);

  it('enforces Captain financial restriction, concurrent payment confirmation idempotency, FIFO allocation, and reactivation', async () => {
    // Configure threshold = 12.00 EGP (captain currently has 15.00 EGP debt -> restricted!)
    await request(app.getHttpServer())
      .patch('/api/v1/admin/financial/settings/captain_debt_threshold')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ amount: 12.0 })
      .expect(200);

    const restrictedRide = (
      await request(app.getHttpServer())
        .post('/api/v1/orders/rides')
        .set('Authorization', `Bearer ${custToken}`)
        .send({ pickupLat: 30.95, pickupLng: 31.45, destinationPointId: destPointId })
        .expect(201)
    ).body;

    // Captain cannot accept new order while debt > threshold
    const blockedAccept = await request(app.getHttpServer())
      .post(`/api/v1/captain/orders/offers/RIDE/${restrictedRide.id}/accept`)
      .set('Authorization', `Bearer ${capToken}`)
      .expect(403);
    expect(blockedAccept.body.code).toBe('CAPTAIN_FINANCIAL_RESTRICTION');

    // Captain submits partial 5.00 EGP bank transfer -> PENDING, debt still 15.00
    const payRes = await request(app.getHttpServer())
      .post('/api/v1/captain/payments')
      .set('Authorization', `Bearer ${capToken}`)
      .send({
        amount: '5.00',
        method: 'BANK_TRANSFER',
        reference: `NBE-${runId}`,
        idempotencyKey: `cap-pay-${runId}`,
      })
      .expect(201);
    const paymentId = payRes.body.payment.id as string;

    // Concurrent admin confirmation attempts -> exactly 1 succeeds, 1 gets 409 PAYMENT_ALREADY_CONFIRMED
    const [c1, c2] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/admin/payments/${paymentId}/confirm`)
        .set('Authorization', `Bearer ${superToken}`)
        .send({ idempotencyKey: `conf-a-${paymentId}` }),
      request(app.getHttpServer())
        .post(`/api/v1/admin/payments/${paymentId}/confirm`)
        .set('Authorization', `Bearer ${superToken}`)
        .send({ idempotencyKey: `conf-b-${paymentId}` }),
    ]);
    expect([c1.status, c2.status].sort()).toEqual([201, 409]);

    // Debt reduced to 10.00 <= 12.00 -> Captain is reactivated and can accept the ride!
    const wReactivated = (
      await request(app.getHttpServer())
        .get('/api/v1/captain/wallet')
        .set('Authorization', `Bearer ${capToken}`)
        .expect(200)
    ).body;
    expect(wReactivated.platformDebt).toBe('10.00');
    expect(wReactivated.financialRestricted).toBe(false);

    await request(app.getHttpServer())
      .post(`/api/v1/captain/orders/offers/RIDE/${restrictedRide.id}/accept`)
      .set('Authorization', `Bearer ${capToken}`)
      .expect(200);

    // Clean up active assignment by cancelling as admin (free cancellation)
    await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/RIDE/${restrictedRide.id}/cancel`)
      .set('Authorization', `Bearer ${superToken}`)
      .set('Idempotency-Key', `adm-cancel-${runId}`)
      .send({ reason: 'Test cleanup' })
      .expect(200);
  });

  it('runs weekly settlement, blocks closing on open objections, resolves with adjustment, reverses entry, and enforces RBAC', async () => {
    // RBAC negative checks
    await request(app.getHttpServer())
      .get('/api/v1/admin/financial/overview')
      .set('Authorization', `Bearer ${capToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/v1/admin/financial/overview')
      .set('Authorization', `Bearer ${supportToken}`)
      .expect(403);

    // Generate weekly settlements
    const genRes = await request(app.getHttpServer())
      .post('/api/v1/admin/settlements/generate')
      .set('Authorization', `Bearer ${superToken}`)
      .expect(201);
    expect(genRes.body.totalPeriods).toBeGreaterThanOrEqual(1);

    const listRes = await request(app.getHttpServer())
      .get('/api/v1/captain/settlements')
      .set('Authorization', `Bearer ${capToken}`)
      .expect(200);
    const settlementId = listRes.body.items[0].id as string;

    // Horizontal isolation: Captain 2 cannot read Captain 1's settlement
    await request(app.getHttpServer())
      .get(`/api/v1/captain/settlements/${settlementId}`)
      .set('Authorization', `Bearer ${cap2Token}`)
      .expect(403);

    // Captain submits objection
    const objRes = await request(app.getHttpServer())
      .post(`/api/v1/captain/settlements/${settlementId}/objections`)
      .set('Authorization', `Bearer ${capToken}`)
      .send({ reason: 'Commission calculation check needed' })
      .expect(201);
    const objectionId = objRes.body.id as string;

    // Approval blocked while objection is open
    const blockedApprove = await request(app.getHttpServer())
      .post(`/api/v1/admin/settlements/${settlementId}/approve`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({})
      .expect(409);
    expect(blockedApprove.body.code).toBe('SETTLEMENT_OBJECTION_OPEN');

    // Resolve objection with 2.00 EGP adjustment
    await request(app.getHttpServer())
      .post(`/api/v1/admin/settlements/objections/${objectionId}/resolve`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({
        decision: 'ACCEPTED',
        decisionReason: 'Approved goodwill adjustment',
        adjustmentAmount: '2.00',
        idempotencyKey: `obj-res-${objectionId}`,
      })
      .expect(201);

    // Now approval & closing succeed
    await request(app.getHttpServer())
      .post(`/api/v1/admin/settlements/${settlementId}/approve`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({ approvalNotes: 'All objections resolved' })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/v1/admin/settlements/${settlementId}/close`)
      .set('Authorization', `Bearer ${superToken}`)
      .expect(201);

    // Financial reversal test: record a cash handover of 20.00 and reverse it
    const cashPay = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/payments/cash-handover')
        .set('Authorization', `Bearer ${superToken}`)
        .send({ captainId: capId, amount: '20.00', idempotencyKey: `cash-rev-${runId}` })
        .expect(201)
    ).body;
    const txId = cashPay.payment.financialTransactionId as string;

    await request(app.getHttpServer())
      .post('/api/v1/admin/financial/reversals')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ transactionId: txId, reason: 'Recorded wrong amount', idempotencyKey: `rev-1-${runId}` })
      .expect(201);

    // Re-reversing same transaction must be rejected
    await request(app.getHttpServer())
      .post('/api/v1/admin/financial/reversals')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ transactionId: txId, reason: 'Duplicate reversal', idempotencyKey: `rev-2-${runId}` })
      .expect(409);
  });

  it('Phase 10.9: enforces customer debt limit inside order tx under concurrency and initializes missing projections safely', async () => {
    // 1. Delete projection row to prove missing-row initialization under concurrency is safe when below limit
    await prisma.customerFinancialProjection.deleteMany({ where: { customerId: custId } });

    const [ok1, ok2] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/orders/rides')
        .set('Authorization', `Bearer ${custToken}`)
        .send({ pickupLat: 30.95, pickupLng: 31.45, destinationPointId: destPointId }),
      request(app.getHttpServer())
        .post('/api/v1/orders/deliveries')
        .set('Authorization', `Bearer ${custToken}`)
        .send({
          pickupLat: 30.95,
          pickupLng: 31.45,
          destinationPointId: destPointId,
          vehicleType: VehicleType.MOTORCYCLE,
          deliveryDescription: 'Concurrent init test',
          senderName: 'Ali',
          senderPhone: custPhone,
          receiverName: 'Mona',
          receiverPhone: '+201099887766',
          payer: DeliveryPayer.SENDER,
        }),
    ]);
    expect(ok1.status).toBe(201);
    expect(ok2.status).toBe(201);

    const proj = await prisma.customerFinancialProjection.findUnique({ where: { customerId: custId } });
    expect(proj).not.toBeNull();

    // 2. Set customer debt to exactly 100.00 (at limit) -> concurrent ride + ride + delivery all blocked (422)
    await prisma.customerProfile.update({
      where: { userId: custId },
      data: { customerDueBalance: '100.00' },
    });

    const [r1, r2, d1] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/orders/rides')
        .set('Authorization', `Bearer ${custToken}`)
        .send({ pickupLat: 30.95, pickupLng: 31.45, destinationPointId: destPointId }),
      request(app.getHttpServer())
        .post('/api/v1/orders/rides')
        .set('Authorization', `Bearer ${custToken}`)
        .send({ pickupLat: 30.95, pickupLng: 31.45, destinationPointId: destPointId }),
      request(app.getHttpServer())
        .post('/api/v1/orders/deliveries')
        .set('Authorization', `Bearer ${custToken}`)
        .send({
          pickupLat: 30.95,
          pickupLng: 31.45,
          destinationPointId: destPointId,
          vehicleType: VehicleType.MOTORCYCLE,
          deliveryDescription: 'Blocked debt test',
          senderName: 'Ali',
          senderPhone: custPhone,
          receiverName: 'Mona',
          receiverPhone: '+201099887766',
          payer: DeliveryPayer.SENDER,
        }),
    ]);

    expect(r1.status).toBe(422);
    expect(r1.body.code).toBe('CUSTOMER_DUE_LIMIT_EXCEEDED');
    expect(r2.status).toBe(422);
    expect(d1.status).toBe(422);

    // Restore customer due balance to 0.00
    await prisma.customerProfile.update({
      where: { userId: custId },
      data: { customerDueBalance: '0.00' },
    });
  });

  it('Phase 10.9: reverses payment allocations immutably, restores FIFO eligibility, handles concurrent settlement generation & rate limits', async () => {
    rateLimitGuard.resetAll();

    // Current captain debt from earlier tests is 10.00 EGP (15.00 - 5.00 partial);
    // record a 5.00 EGP cash handover, confirm, then reverse it concurrently
    const payA = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/payments/cash-handover')
        .set('Authorization', `Bearer ${superToken}`)
        .send({ captainId: capId, amount: '5.00', idempotencyKey: `p109-cash-${runId}` })
        .expect(201)
    ).body;
    const payATxId = payA.payment.financialTransactionId as string;
    const payAId = payA.payment.id as string;

    const allocsBefore = await prisma.paymentAllocation.findMany({ where: { paymentId: payAId } });
    expect(allocsBefore.length).toBeGreaterThanOrEqual(1);
    expect(allocsBefore.every((a) => a.reversedAt === null)).toBe(true);

    // Concurrent reversal attempts -> exactly 1 succeeds, 1 gets 409
    const [rev1, rev2] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/admin/financial/reversals')
        .set('Authorization', `Bearer ${superToken}`)
        .send({ transactionId: payATxId, reason: 'Incorrectly posted handover', idempotencyKey: `p109-rev1-${runId}` }),
      request(app.getHttpServer())
        .post('/api/v1/admin/financial/reversals')
        .set('Authorization', `Bearer ${superToken}`)
        .send({ transactionId: payATxId, reason: 'Duplicate reversal race', idempotencyKey: `p109-rev2-${runId}` }),
    ]);
    expect([rev1.status, rev2.status].sort()).toEqual([201, 409]);

    const reversedPayment = await prisma.captainPayment.findUniqueOrThrow({ where: { id: payAId } });
    expect(reversedPayment.status).toBe('REVERSED');

    const allocsAfter = await prisma.paymentAllocation.findMany({ where: { paymentId: payAId } });
    expect(allocsAfter.every((a) => a.reversedAt !== null && a.reversalTransactionId !== null)).toBe(true);

    // New payment after reversal MUST allocate via FIFO to the restored liability
    const payB = (
      await request(app.getHttpServer())
        .post('/api/v1/admin/payments/cash-handover')
        .set('Authorization', `Bearer ${superToken}`)
        .send({ captainId: capId, amount: '5.00', idempotencyKey: `p109-cash-b-${runId}` })
        .expect(201)
    ).body;
    expect(Number(payB.payment.allocatedAmount)).toBe(5);

    // Concurrent weekly settlement generation for the same period must never throw or duplicate
    const bounds = {
      periodKey: `P109-CONC-${runId}`,
      periodStart: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
      periodEnd: new Date(),
      reviewDeadlineAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    };
    const [s1, s2] = await Promise.all([
      settlementsService.generateWeeklySettlements(bounds),
      settlementsService.generateWeeklySettlements(bounds),
    ]);
    expect(s1.totalPeriods).toBeGreaterThanOrEqual(1);
    expect(s2.totalPeriods).toBeGreaterThanOrEqual(1);
    const periodCount = await prisma.settlementPeriod.count({
      where: { captainId: capId, periodKey: bounds.periodKey },
    });
    expect(periodCount).toBe(1);

    // RateLimitGuard on Captain payment submission: max 10/min, 11th -> 429 with Retry-After, isolated per captain
    rateLimitGuard.resetAll();
    for (let i = 0; i < 10; i++) {
      await request(app.getHttpServer())
        .post('/api/v1/captain/payments')
        .set('Authorization', `Bearer ${capToken}`)
        .send({
          amount: '1.00',
          method: 'BANK_TRANSFER',
          reference: `RL-${runId}-${i}`,
          idempotencyKey: `rl-${runId}-${i}`,
        })
        .expect(201);
    }
    const rlBlocked = await request(app.getHttpServer())
      .post('/api/v1/captain/payments')
      .set('Authorization', `Bearer ${capToken}`)
      .send({
        amount: '1.00',
        method: 'BANK_TRANSFER',
        reference: `RL-${runId}-11`,
        idempotencyKey: `rl-${runId}-11`,
      })
      .expect(429);
    expect(rlBlocked.body.code).toBe('RATE_LIMIT_EXCEEDED');
    expect(rlBlocked.headers['retry-after']).toBeDefined();

    // Captain 2 is isolated and succeeds immediately
    await request(app.getHttpServer())
      .post('/api/v1/captain/payments')
      .set('Authorization', `Bearer ${cap2Token}`)
      .send({
        amount: '1.00',
        method: 'BANK_TRANSFER',
        reference: `RL2-${runId}`,
        idempotencyKey: `rl2-${runId}`,
      })
      .expect(201);
  });
});
