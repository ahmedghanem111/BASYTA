process.env.NODE_ENV = 'test';
process.env.API_PORT = '4100';
process.env.DATABASE_URL = 'postgresql://basyta_dev:basyta_local_dev_password_2026@127.0.0.1:5435/basyta_e2e?schema=public';
process.env.CORS_ORIGINS = 'http://localhost:5180';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-min-16-chars';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-min-16-chars';
process.env.OTP_HMAC_SECRET_CURRENT = 'test-hmac-secret-minimum-32-characters';

import { INestApplication, ValidationPipe, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { AppModule } = require('../src/app.module') as typeof import('../src/app.module');
import {
  BootstrapError,
  REQUIRED_SUPER_ADMIN_PERMISSIONS,
  bootstrapFirstSuperAdmin,
} from '../prisma/bootstrap-super-admin.lib';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Admin Bootstrap 1.0 (Isolated basyta_e2e Integration)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const createdEmail = `bootstrap_e2e_${Date.now()}@basyta.test`;
  const suppliedPassword = `TestBootstrap#${Date.now()}`;
  let createdUserId: string | null = null;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();

    prisma = app.get(PrismaService);

    const dbCheck = await prisma.$queryRaw<Array<{ db: string }>>`SELECT current_database() AS db`;
    expect(dbCheck[0]?.db).toBe('basyta_e2e');
  });

  afterAll(async () => {
    if (prisma && createdUserId) {
      await prisma.refreshSession.deleteMany({ where: { userId: createdUserId } });
      await prisma.auditLog.deleteMany({ where: { targetId: createdUserId } });
      await prisma.user.deleteMany({ where: { id: createdUserId } });
    }
    if (app) {
      await app.close();
    }
  });

  it('provisions first SUPER_ADMIN, blocks duplicate, authenticates via /auth/admin/login, and passes PermissionsGuard', async () => {
    const existingSuperAdmins = await prisma.user.findMany({
      where: { role: 'ADMIN', adminRole: { code: 'SUPER_ADMIN' } },
      select: { id: true },
    });
    expect(existingSuperAdmins).toHaveLength(0);

    const result = await bootstrapFirstSuperAdmin(prisma, {
      email: createdEmail,
      password: suppliedPassword,
    });
    createdUserId = result.userId;

    expect(result.roleCode).toBe('SUPER_ADMIN');
    expect(result.permissionCount).toBe(REQUIRED_SUPER_ADMIN_PERMISSIONS.length);

    // Duplicate bootstrap must fail closed
    await expect(
      bootstrapFirstSuperAdmin(prisma, {
        email: `dup_${createdEmail}`,
        password: suppliedPassword,
      }),
    ).rejects.toBeInstanceOf(BootstrapError);

    // Real login through existing /api/v1/auth/admin/login endpoint
    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/admin/login')
      .send({ email: createdEmail, password: suppliedPassword })
      .expect(200);

    expect(loginRes.body.accessToken).toEqual(expect.any(String));
    expect(loginRes.body.refreshToken).toEqual(expect.any(String));

    // Real guarded admin endpoints
    await request(app.getHttpServer())
      .get('/api/v1/admin/customers?page=1&limit=5')
      .set('Authorization', `Bearer ${loginRes.body.accessToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get('/api/v1/admin/captains?page=1&limit=5')
      .set('Authorization', `Bearer ${loginRes.body.accessToken}`)
      .expect(200);
  });
});
