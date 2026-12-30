process.env.NODE_ENV = 'test';
process.env.API_PORT = '4100';
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5435/basyta_test';
process.env.CORS_ORIGINS = 'http://localhost:5180';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-min-16-chars';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-min-16-chars';
process.env.OTP_HMAC_SECRET_CURRENT = 'test-hmac-secret-minimum-32-characters';

import { INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { AppModule } = require('../src/app.module') as typeof import('../src/app.module');
import { PrismaService } from '../src/prisma/prisma.service';

describe('BASYTA API Health (e2e)', () => {
  let app: INestApplication | undefined;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue({
        onModuleInit: jest.fn(),
        onModuleDestroy: jest.fn(),
        checkDatabaseHealth: jest.fn().mockResolvedValue({ status: 'up', postgis: 'available' }),
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    await app.init();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('GET /api/v1/health/live returns 200 with correlation id header', async () => {
    const res = await request(app!.getHttpServer()).get('/api/v1/health/live').expect(200);
    expect(res.body.status).toBe('ok');
    expect(res.headers['x-correlation-id']).toBeDefined();
  });

  it('GET /api/v1/health/ready returns 200 when DB & PostGIS are healthy', async () => {
    const res = await request(app!.getHttpServer()).get('/api/v1/health/ready').expect(200);
    expect(res.body.database.postgis).toBe('available');
  });
});
