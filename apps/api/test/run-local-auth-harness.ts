import 'reflect-metadata';
import { ValidationPipe, VersioningType } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  CaptainApprovalStatus,
  CaptainAvailability,
  CaptainDocType,
  DocVerificationStatus,
  SupportedLang,
  UserRole,
  UserStatus,
  VehicleType,
} from '@prisma/client';
import helmet from 'helmet';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import type { MockSmsProvider } from '../src/modules/auth/providers/sms.provider';
import type { PrismaService } from '../src/prisma/prisma.service';

const ALLOWED_DB_HOST = '127.0.0.1';
const ALLOWED_DB_PORT = '5435';
const ALLOWED_DB_NAME = 'basyta_e2e';
const API_HOST = '127.0.0.1';
const API_PORT = 4100;
const INSPECTOR_HOST = '127.0.0.1';
const INSPECTOR_PORT = 4199;

const SEED_CAPTAIN_FIXTURE = {
  id: 'b1000000-0000-4000-8000-000000000001',
  phone: '+201100000201',
  email: 'seed-captain-01@seed.basyta.invalid',
  fullName: '[TEST] كابتن تجريبي 01 - كريم محمود',
  vehicleType: VehicleType.MOTORCYCLE,
  nationalId: '29999900000001',
} as const;

function loadRootEnvAndForceIsolatedE2eDatabase(): void {
  const rootEnvPath = path.resolve(__dirname, '../../../.env');
  if (fs.existsSync(rootEnvPath)) {
    const content = fs.readFileSync(rootEnvPath, 'utf8');
    for (const line of content.split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!match) continue;
      const key = match[1]!;
      const value = match[2]!.trim().replace(/^(['"])(.*)\1$/, '$2');
      if (!process.env[key]) {
        process.env[key] = value;
      }
    }
  }

  // Never allow the harness to fall back to basyta_dev. If DATABASE_URL came from
  // root .env targeting basyta_dev on 127.0.0.1:5435, explicitly rewrite to basyta_e2e.
  if (process.env.DATABASE_URL) {
    const parsed = new URL(process.env.DATABASE_URL);
    const dbName = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
    if (
      parsed.hostname === ALLOWED_DB_HOST &&
      parsed.port === ALLOWED_DB_PORT &&
      dbName === 'basyta_dev'
    ) {
      parsed.pathname = `/${ALLOWED_DB_NAME}`;
      process.env.DATABASE_URL = parsed.toString();
    }
  }
}

function assertStrictHarnessSafetyGuards(): void {
  if (process.env.NODE_ENV !== 'development') {
    throw new Error(
      `HARNESS_GUARD_ABORT: NODE_ENV must be "development" (received "${process.env.NODE_ENV ?? ''}").`,
    );
  }

  const rawDbUrl = process.env.DATABASE_URL;
  if (!rawDbUrl) {
    throw new Error('HARNESS_GUARD_ABORT: DATABASE_URL is required.');
  }

  let parsed: URL;
  try {
    parsed = new URL(rawDbUrl);
  } catch {
    throw new Error('HARNESS_GUARD_ABORT: DATABASE_URL is not a valid URL.');
  }

  const dbName = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
  if (parsed.hostname !== ALLOWED_DB_HOST) {
    throw new Error(
      `HARNESS_GUARD_ABORT: Refusing non-loopback database host "${parsed.hostname}". Expected "${ALLOWED_DB_HOST}".`,
    );
  }
  if (parsed.port !== ALLOWED_DB_PORT) {
    throw new Error(
      `HARNESS_GUARD_ABORT: Refusing unexpected database port "${parsed.port}". Expected "${ALLOWED_DB_PORT}".`,
    );
  }
  if (dbName !== ALLOWED_DB_NAME) {
    throw new Error(
      `HARNESS_GUARD_ABORT: Refusing database "${dbName}". Harness is restricted exclusively to "${ALLOWED_DB_NAME}".`,
    );
  }
}

function timingSafeMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function createLoopbackOtpInspectorServer(
  smsProvider: { getLastOtpForTesting(phone: string): string | undefined },
  perRunSecret: string,
): http.Server {
  return http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');

    if (req.method !== 'GET') {
      res.statusCode = 405;
      res.end(JSON.stringify({ error: 'METHOD_NOT_ALLOWED' }));
      return;
    }

    const providedSecret = String(req.headers['x-basyta-harness-secret'] ?? '');
    if (!providedSecret || !timingSafeMatch(providedSecret, perRunSecret)) {
      res.statusCode = 401;
      res.end(JSON.stringify({ error: 'UNAUTHORIZED' }));
      return;
    }

    const parsedUrl = new URL(req.url ?? '/', `http://${INSPECTOR_HOST}:${INSPECTOR_PORT}`);
    if (parsedUrl.pathname !== '/otp') {
      res.statusCode = 404;
      res.end(JSON.stringify({ error: 'NOT_FOUND' }));
      return;
    }

    const phone = parsedUrl.searchParams.get('phone')?.trim() ?? '';
    if (!/^\+201[0125]\d{8}$/.test(phone)) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: 'INVALID_PHONE' }));
      return;
    }

    const otp = smsProvider.getLastOtpForTesting(phone);
    if (!otp) {
      res.statusCode = 404;
      res.end(JSON.stringify({ found: false }));
      return;
    }

    res.statusCode = 200;
    res.end(JSON.stringify({ found: true, otp }));
  });
}

async function main(): Promise<void> {
  loadRootEnvAndForceIsolatedE2eDatabase();
  assertStrictHarnessSafetyGuards();

  // Load compiled NestJS modules from dist/ so full TypeScript decorator metadata
  // (design:paramtypes) is present even when launched via tsx.
  const distSrcDir = path.resolve(__dirname, '../dist/src');
  const distAppModulePath = path.join(distSrcDir, 'app.module.js');
  if (!fs.existsSync(distAppModulePath)) {
    throw new Error(
      `HARNESS_BUILD_MISSING: Compiled API output not found at ${distAppModulePath}. Run "pnpm --filter @basyta/api build" first.`,
    );
  }

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { AppModule } = require(distAppModulePath) as { AppModule: unknown };
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { AllExceptionsFilter } = require(
    path.join(distSrcDir, 'common/filters/all-exceptions.filter.js'),
  ) as { AllExceptionsFilter: new () => unknown };
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { LoggingInterceptor } = require(
    path.join(distSrcDir, 'common/interceptors/logging.interceptor.js'),
  ) as { LoggingInterceptor: new () => unknown };
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { SMS_PROVIDER } = require(
    path.join(distSrcDir, 'modules/auth/providers/sms.provider.js'),
  ) as { SMS_PROVIDER: symbol };
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { PrismaService } = require(path.join(distSrcDir, 'prisma/prisma.service.js')) as {
    PrismaService: new (...args: never[]) => PrismaService;
  };

  const seedOnly = process.argv.includes('--seed-only');
  const app = await NestFactory.create(AppModule as Parameters<typeof NestFactory.create>[0], {
    bufferLogs: true,
  });

  const prisma = app.get<PrismaService>(PrismaService);
  const rows = await prisma.$queryRaw<Array<{ db: string }>>`SELECT current_database() AS db`;
  const currentDb = rows[0]?.db;
  if (currentDb !== ALLOWED_DB_NAME) {
    await app.close();
    throw new Error(
      `HARNESS_DB_GATE_ABORT: Expected current_database()="${ALLOWED_DB_NAME}", got "${currentDb ?? 'unknown'}".`,
    );
  }

  await prisma.$transaction(async (tx) => {
    await tx.user.upsert({
      where: { id: SEED_CAPTAIN_FIXTURE.id },
      update: {
        role: UserRole.CAPTAIN,
        status: UserStatus.ACTIVE,
        email: SEED_CAPTAIN_FIXTURE.email,
        preferredLang: SupportedLang.ar,
      },
      create: {
        id: SEED_CAPTAIN_FIXTURE.id,
        phone: SEED_CAPTAIN_FIXTURE.phone,
        email: SEED_CAPTAIN_FIXTURE.email,
        role: UserRole.CAPTAIN,
        status: UserStatus.ACTIVE,
        preferredLang: SupportedLang.ar,
      },
    });

    await tx.captainNationalIdentity.upsert({
      where: { userId: SEED_CAPTAIN_FIXTURE.id },
      update: { nationalId: SEED_CAPTAIN_FIXTURE.nationalId },
      create: {
        userId: SEED_CAPTAIN_FIXTURE.id,
        nationalId: SEED_CAPTAIN_FIXTURE.nationalId,
      },
    });

    await tx.captainProfile.upsert({
      where: { userId: SEED_CAPTAIN_FIXTURE.id },
      update: {
        fullName: SEED_CAPTAIN_FIXTURE.fullName,
        vehicleType: SEED_CAPTAIN_FIXTURE.vehicleType,
        approvalStatus: CaptainApprovalStatus.APPROVED,
        availability: CaptainAvailability.UNAVAILABLE,
        nationalIdentityUserId: SEED_CAPTAIN_FIXTURE.id,
      },
      create: {
        userId: SEED_CAPTAIN_FIXTURE.id,
        fullName: SEED_CAPTAIN_FIXTURE.fullName,
        vehicleType: SEED_CAPTAIN_FIXTURE.vehicleType,
        approvalStatus: CaptainApprovalStatus.APPROVED,
        availability: CaptainAvailability.UNAVAILABLE,
        nationalIdentityUserId: SEED_CAPTAIN_FIXTURE.id,
      },
    });

    const requiredDocs: CaptainDocType[] = [
      CaptainDocType.NATIONAL_ID_FRONT,
      CaptainDocType.NATIONAL_ID_BACK,
      CaptainDocType.PERSONAL_PHOTO,
    ];
    for (const docType of requiredDocs) {
      const existingDoc = await tx.captainDocument.findFirst({
        where: { captainId: SEED_CAPTAIN_FIXTURE.id, docType },
        select: { id: true },
      });
      if (!existingDoc) {
        await tx.captainDocument.create({
          data: {
            captainId: SEED_CAPTAIN_FIXTURE.id,
            docType,
            storageKey: `private/captain-docs/${SEED_CAPTAIN_FIXTURE.id}/seed-${docType.toLowerCase()}.png`,
            verificationStatus: DocVerificationStatus.APPROVED,
          },
        });
      }
    }
  });

  if (seedOnly) {
    console.log(
      `[LOCAL_AUTH_HARNESS] Verified isolated DB=${ALLOWED_DB_NAME} and ensured seeded APPROVED test Captain fixture.`,
    );
    await app.close();
    return;
  }

  const smsProvider = app.get<MockSmsProvider>(SMS_PROVIDER);
  if (typeof smsProvider?.getLastOtpForTesting !== 'function') {
    await app.close();
    throw new Error('HARNESS_GUARD_ABORT: SMS_PROVIDER is not MockSmsProvider.');
  }
  const verifiedSmsProvider = smsProvider;

  app.use(helmet());
  app.setGlobalPrefix('api');
  app.enableVersioning({
    type: VersioningType.URI,
    defaultVersion: '1',
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter() as Parameters<typeof app.useGlobalFilters>[0]);
  app.useGlobalInterceptors(
    new LoggingInterceptor() as Parameters<typeof app.useGlobalInterceptors>[0],
  );
  app.enableShutdownHooks();

  const perRunSecret = randomBytes(32).toString('hex');
  const secretDir = path.resolve(__dirname, '../var/private-captain-applications');
  const secretFilePath = path.join(secretDir, '.local-auth-harness.secret');
  fs.mkdirSync(secretDir, { recursive: true });
  fs.writeFileSync(secretFilePath, perRunSecret, { encoding: 'utf8', mode: 0o600 });

  const inspectorServer = createLoopbackOtpInspectorServer(verifiedSmsProvider, perRunSecret);

  const cleanupSecretFile = () => {
    try {
      if (fs.existsSync(secretFilePath)) {
        fs.unlinkSync(secretFilePath);
      }
    } catch {
      // ignore cleanup error
    }
  };

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[LOCAL_AUTH_HARNESS] Shutting down (${signal})...`);
    cleanupSecretFile();
    await new Promise<void>((resolve) => inspectorServer.close(() => resolve()));
    await app.close();
    console.log('[LOCAL_AUTH_HARNESS] Clean shutdown complete.');
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('exit', cleanupSecretFile);

  try {
    await app.listen(API_PORT, API_HOST);
    await new Promise<void>((resolve, reject) => {
      inspectorServer.once('error', reject);
      inspectorServer.listen(INSPECTOR_PORT, INSPECTOR_HOST, () => resolve());
    });
  } catch (err) {
    cleanupSecretFile();
    await new Promise<void>((resolve) => inspectorServer.close(() => resolve()));
    await app.close();
    throw err;
  }

  console.log(
    `[LOCAL_AUTH_HARNESS] READY api=http://${API_HOST}:${API_PORT}/api/v1 db=${ALLOWED_DB_NAME}@${ALLOWED_DB_HOST}:${ALLOWED_DB_PORT}`,
  );
  console.log(
    `[LOCAL_AUTH_HARNESS] OTP inspector bound strictly to http://${INSPECTOR_HOST}:${INSPECTOR_PORT}/otp (secret stored in gitignored ${secretFilePath}; never logged).`,
  );
}

main().catch((err) => {
  console.error('[LOCAL_AUTH_HARNESS] Fatal startup error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
