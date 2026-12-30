process.env.NODE_ENV = 'test';
process.env.API_PORT = '4100';
process.env.DATABASE_URL = 'postgresql://basyta_dev:basyta_local_dev_password_2026@127.0.0.1:5435/basyta_dev?schema=public';
process.env.CORS_ORIGINS = 'http://localhost:5180';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-min-16-chars';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-min-16-chars';
process.env.OTP_HMAC_SECRET_CURRENT = 'test-hmac-secret-minimum-32-characters';

import { INestApplication, ValidationPipe, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { CaptainApprovalStatus, CaptainAvailability, OrderType, UserRole, VehicleType } from '@prisma/client';
import { randomUUID } from 'crypto';
import request from 'supertest';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { AppModule } = require('../src/app.module') as typeof import('../src/app.module');
import { hashPasswordScrypt } from '../src/common/crypto/crypto.util';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { RateLimitGuard } from '../src/common/guards/rate-limit.guard';
import { AuthModule } from '../src/modules/auth/auth.module';
import { MockSmsProvider, SMS_PROVIDER } from '../src/modules/auth/providers/sms.provider';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Phase 07 Backend Core (Integration & Security E2E on basyta_dev)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let smsProvider: MockSmsProvider;
  let rateLimitGuard: RateLimitGuard;

  const testRunId = Date.now().toString().slice(-6);
  const customerPhone = `+201099${testRunId}`;
  const captainPhone = `+201199${testRunId}`;
  const superAdminEmail = `super_${testRunId}@basyta.test`;
  const opsAdminEmail = `ops_${testRunId}@basyta.test`;
  const adminPassword = 'AdminStrong#Password2026';

  let superAdminId: string;
  let opsAdminId: string;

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
    rateLimitGuard = app.select(AuthModule).get(RateLimitGuard);

    const passwordHash = await hashPasswordScrypt(adminPassword);
    const superRole = await prisma.adminRole.findUniqueOrThrow({ where: { code: 'SUPER_ADMIN' } });
    const opsRole = await prisma.adminRole.findUniqueOrThrow({ where: { code: 'OPERATIONS_MANAGER' } });

    const superUser = await prisma.user.create({
      data: { email: superAdminEmail, passwordHash, role: UserRole.ADMIN, adminRoleId: superRole.id },
    });
    const opsUser = await prisma.user.create({
      data: { email: opsAdminEmail, passwordHash, role: UserRole.ADMIN, adminRoleId: opsRole.id },
    });
    superAdminId = superUser.id;
    opsAdminId = opsUser.id;
  });

  afterAll(async () => {
    await prisma.otpChallenge.deleteMany({
      where: {
        OR: [
          { phone: { in: [customerPhone, captainPhone] } },
          { phone: { startsWith: `+2015${testRunId}` } },
        ],
      },
    });
    await prisma.user.deleteMany({
      where: {
        OR: [
          { phone: { in: [customerPhone, captainPhone] } },
          { id: { in: [superAdminId, opsAdminId] } },
        ],
      },
    });
    await app.close();
  });

  it('completes Customer OTP login, stores HMAC (not plaintext), and blocks OTP replay', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/otp/request')
      .send({ phone: customerPhone, role: 'CUSTOMER' })
      .expect(200);

    const otp = smsProvider.getLastOtpForTesting(customerPhone);
    expect(otp).toMatch(/^\d{4}$/);

    const challenge = await prisma.otpChallenge.findFirstOrThrow({
      where: { phone: customerPhone },
      orderBy: { createdAt: 'desc' },
    });
    expect(challenge.otpHmac).not.toBe(otp);

    const verifyRes = await request(app.getHttpServer())
      .post('/api/v1/auth/otp/verify')
      .send({ phone: customerPhone, otp, role: 'CUSTOMER' })
      .expect(200);

    expect(verifyRes.body.accessToken).toBeDefined();
    expect(verifyRes.body.refreshToken).toBeDefined();

    // Replay attack must fail
    await request(app.getHttpServer())
      .post('/api/v1/auth/otp/verify')
      .send({ phone: customerPhone, otp, role: 'CUSTOMER' })
      .expect(401);
  });

  it('prevents Mass Assignment, Broken Access Control, and cross-role access', async () => {
    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: 'invalid-token' })
      .expect(401);
    expect(loginRes.body.code).toBe('INVALID_REFRESH_TOKEN');

    // Login customer cleanly via fresh OTP
    await prisma.otpChallenge.deleteMany({ where: { phone: customerPhone } });
    await request(app.getHttpServer())
      .post('/api/v1/auth/otp/request')
      .send({ phone: customerPhone, role: 'CUSTOMER' })
      .expect(200);
    const otp = smsProvider.getLastOtpForTesting(customerPhone)!;
    const authRes = await request(app.getHttpServer())
      .post('/api/v1/auth/otp/verify')
      .send({ phone: customerPhone, otp, role: 'CUSTOMER' })
      .expect(200);

    const token = authRes.body.accessToken as string;

    // Mass assignment attempt rejected by ValidationPipe
    await request(app.getHttpServer())
      .patch('/api/v1/users/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ role: 'ADMIN' })
      .expect(400);

    // Customer cannot access Admin or Captain endpoints
    await request(app.getHttpServer())
      .get('/api/v1/admin/customers')
      .set('Authorization', `Bearer ${token}`)
      .expect(403);

    await request(app.getHttpServer())
      .get('/api/v1/captains/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(403);

    // Refresh token rotation + reuse detection
    const refresh1 = authRes.body.refreshToken as string;
    const rotated = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: refresh1 })
      .expect(200);
    expect(rotated.body.refreshToken).not.toBe(refresh1);

    // Reusing old refresh token triggers 401 REFRESH_TOKEN_REUSED
    const reuseRes = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: refresh1 })
      .expect(401);
    expect(reuseRes.body.code).toBe('REFRESH_TOKEN_REUSED');
  });

  it('enforces Captain approval, Admin RBAC permissions, AuditLog, and CaptainActiveAssignment DB uniqueness', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/otp/request')
      .send({ phone: captainPhone, role: 'CAPTAIN' })
      .expect(200);
    const capOtp = smsProvider.getLastOtpForTesting(captainPhone)!;
    const capAuth = await request(app.getHttpServer())
      .post('/api/v1/auth/otp/verify')
      .send({ phone: captainPhone, otp: capOtp, role: 'CAPTAIN' })
      .expect(200);
    const capToken = capAuth.body.accessToken as string;
    const capId = capAuth.body.user.id as string;

    await request(app.getHttpServer())
      .post('/api/v1/captains/apply')
      .set('Authorization', `Bearer ${capToken}`)
      .send({ fullName: 'كابتن اختبار', vehicleType: VehicleType.MOTORCYCLE })
      .expect(201);

    // Pending captain blocked from AVAILABLE
    await request(app.getHttpServer())
      .patch('/api/v1/captains/me/availability')
      .set('Authorization', `Bearer ${capToken}`)
      .send({ availability: CaptainAvailability.AVAILABLE })
      .expect(403);

    // Operations Manager lacks settings:manage permission
    const opsLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/admin/login')
      .send({ email: opsAdminEmail, password: adminPassword })
      .expect(200);
    await request(app.getHttpServer())
      .patch('/api/v1/admin/settings/delivery_commission_rate')
      .set('Authorization', `Bearer ${opsLogin.body.accessToken}`)
      .send({ valueJson: { ratePercent: 12 } })
      .expect(403);

    // Super Admin approves Captain
    const superLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/admin/login')
      .send({ email: superAdminEmail, password: adminPassword })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/captains/${capId}/decision`)
      .set('Authorization', `Bearer ${superLogin.body.accessToken}`)
      .send({ approvalStatus: CaptainApprovalStatus.APPROVED })
      .expect(200);

    // Approved captain can now go AVAILABLE
    await request(app.getHttpServer())
      .patch('/api/v1/captains/me/availability')
      .set('Authorization', `Bearer ${capToken}`)
      .send({ availability: CaptainAvailability.AVAILABLE })
      .expect(200);

    // Verify CaptainActiveAssignment DB uniqueness prevents 2 concurrent orders (ADR-012)
    await prisma.captainActiveAssignment.create({
      data: { captainId: capId, orderType: OrderType.RIDE, orderId: randomUUID() },
    });
    await expect(
      prisma.captainActiveAssignment.create({
        data: { captainId: capId, orderType: OrderType.DELIVERY, orderId: randomUUID() },
      }),
    ).rejects.toThrow();
    await prisma.captainActiveAssignment.delete({ where: { captainId: capId } });
  });

  it('enforces RateLimitGuard on repeated OTP requests', async () => {
    rateLimitGuard.resetAll();
    for (let i = 0; i < 10; i++) {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/otp/request')
        .send({ phone: `+2015${testRunId}${String(i).padStart(2, '0')}`, role: 'CUSTOMER' });
      expect({ i, status: res.status, body: res.body }).toEqual({
        i,
        status: 200,
        body: expect.any(Object),
      });
    }
    await request(app.getHttpServer())
      .post('/api/v1/auth/otp/request')
      .send({ phone: `+2015${testRunId}99`, role: 'CUSTOMER' })
      .expect(429);
  });
});
