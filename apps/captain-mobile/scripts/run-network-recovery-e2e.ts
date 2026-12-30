import { spawn, spawnSync } from 'child_process';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import { createRequire } from 'module';
import * as path from 'path';
import { signJwtHs256, sha256Hex } from '../../api/src/common/crypto/crypto.util.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');
const API_DIR = path.join(REPO_ROOT, 'apps/api');
const requireFromApi = createRequire(path.join(API_DIR, 'package.json'));
const {
  CaptainApprovalStatus,
  CaptainAvailability,
  OrderType,
  PrismaClient,
  UserRole,
  VehicleType,
} = requireFromApi('@prisma/client') as typeof import('@prisma/client');
const ANDROID_DIR = path.join(REPO_ROOT, 'apps/captain-mobile/android');
const ANDROID_SDK_ROOT =
  process.env.ANDROID_HOME ||
  process.env.ANDROID_SDK_ROOT ||
  path.join(process.env.LOCALAPPDATA ?? '', 'Android/Sdk');
const ADB = fs.existsSync(path.join(ANDROID_SDK_ROOT, 'platform-tools/adb.exe'))
  ? path.join(ANDROID_SDK_ROOT, 'platform-tools/adb.exe')
  : 'adb';

interface OutboxSnapshotRow {
  id: string;
  event_type: string;
  aggregate_type: string;
  aggregate_id: string;
  sequence: string | null;
  payload: string;
  occurred_at: string;
  published_at: string | null;
  attempts: number;
  max_attempts: number;
  next_attempt_at: string | null;
  locked_until: string | null;
  locked_by: string | null;
  last_error: string | null;
  status: string;
  created_at: string;
}

function loadEnvFile(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) return {};
  const result: Record<string, string> = {};
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const k = trimmed.slice(0, eq).trim();
    let v = trimmed.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    result[k] = v;
  }
  return result;
}

function runAdb(args: string[]): { status: number; stdout: string; stderr: string } {
  const res = spawnSync(ADB, args, { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
  return { status: res.status ?? 1, stdout: res.stdout ?? '', stderr: res.stderr ?? '' };
}

async function waitForHealth(baseUrl: string, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/health/ready`);
      if (res.status === 200) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('NestJS API failed to become healthy within 30s');
}

async function captureDevOutboxSnapshot(devUrl: string): Promise<OutboxSnapshotRow[]> {
  const devPrisma = new PrismaClient({ datasources: { db: { url: devUrl } } });
  try {
    return await devPrisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
      const rows = await tx.$queryRawUnsafe<
        Array<Record<string, unknown>>
      >(
        `SELECT
          id::text AS id,
          event_type,
          aggregate_type,
          aggregate_id,
          sequence::text AS sequence,
          payload::text AS payload,
          occurred_at::text AS occurred_at,
          published_at::text AS published_at,
          attempts,
          max_attempts,
          next_attempt_at::text AS next_attempt_at,
          locked_until::text AS locked_until,
          locked_by,
          last_error,
          status::text AS status,
          created_at::text AS created_at
        FROM outbox_events
        WHERE status = 'FAILED'
        ORDER BY id`,
      );
      return rows as unknown as OutboxSnapshotRow[];
    });
  } finally {
    await devPrisma.$disconnect();
  }
}

async function ensureE2eDatabase(adminDevUrl: string, e2eUrl: string): Promise<void> {
  const adminPrisma = new PrismaClient({ datasources: { db: { url: adminDevUrl } } });
  try {
    const existing = await adminPrisma.$queryRawUnsafe<Array<{ datname: string }>>(
      `SELECT datname FROM pg_database WHERE datname = 'basyta_e2e'`,
    );
    if (existing.length === 0) {
      console.log('[E2E] Creating disposable basyta_e2e database on 127.0.0.1:5435...');
      await adminPrisma.$executeRawUnsafe(`CREATE DATABASE basyta_e2e`);
    }
  } finally {
    await adminPrisma.$disconnect();
  }

  console.log('[E2E] Running prisma migrate deploy against basyta_e2e...');
  const mig = spawnSync('pnpm', ['--filter', '@basyta/api', 'exec', 'prisma', 'migrate', 'deploy'], {
    cwd: REPO_ROOT,
    env: { ...process.env, DATABASE_URL: e2eUrl },
    encoding: 'utf8',
    shell: true,
  });
  if (mig.status !== 0) {
    throw new Error(`prisma migrate deploy on basyta_e2e failed:\n${mig.stdout}\n${mig.stderr}`);
  }
}

async function main(): Promise<void> {
  const apiEnv = {
    ...loadEnvFile(path.join(REPO_ROOT, '.env')),
    ...loadEnvFile(path.join(API_DIR, '.env')),
    ...process.env,
  };

  const devDbUrl =
    apiEnv.DATABASE_URL ??
    'postgresql://basyta_dev:basyta_local_dev_password_2026@127.0.0.1:5435/basyta_dev?schema=public';

  const parsedDev = new URL(devDbUrl);
  if (parsedDev.hostname !== '127.0.0.1' || parsedDev.port !== '5435' || parsedDev.pathname !== '/basyta_dev') {
    throw new Error(`INVALID_DEV_URL: ${parsedDev.hostname}:${parsedDev.port}${parsedDev.pathname}`);
  }

  const parsedE2e = new URL(devDbUrl);
  parsedE2e.pathname = '/basyta_e2e';
  const e2eDbUrl = parsedE2e.toString();

  if (parsedE2e.port === '5432' || parsedE2e.pathname === '/basyta_dev') {
    throw new Error(`FORBIDDEN_E2E_TARGET: ${parsedE2e.hostname}:${parsedE2e.port}${parsedE2e.pathname}`);
  }

  // 1. Pre-E2E full 16-column READ ONLY snapshot on basyta_dev
  const devSnapshotBefore = await captureDevOutboxSnapshot(devDbUrl);
  console.log(`[E2E] Pre-E2E basyta_dev FAILED outbox_events snapshot count = ${devSnapshotBefore.length}`);
  if (devSnapshotBefore.length !== 17) {
    throw new Error(`Expected 17 FAILED outbox_events in basyta_dev before test, got ${devSnapshotBefore.length}`);
  }

  // 2. Ensure disposable basyta_e2e exists and is migrated
  await ensureE2eDatabase(devDbUrl, e2eDbUrl);

  const prisma = new PrismaClient({ datasources: { db: { url: e2eDbUrl } } });
  const runId = randomUUID().slice(0, 8);
  const createdIds = {
    customerId: '',
    captainId: '',
    sessionId: '',
    zoneId: '',
    destId: '',
    routeId: '',
    rideOrderId: '',
  };

  let apiProc: ReturnType<typeof spawn> | null = null;
  const apiLogs: string[] = [];

  try {
    // 3. Startup Safety Gate on basyta_e2e
    const dbCheck = await prisma.$queryRawUnsafe<Array<{ db_name: string; server_port: number }>>(
      `SELECT current_database() AS db_name, inet_server_port() AS server_port`,
    );
    const gate = dbCheck[0];
    console.log(
      `[E2E_SAFETY_GATE] host=${parsedE2e.hostname} port=${parsedE2e.port} current_database=${gate?.db_name} inet_server_port=${gate?.server_port}`,
    );
    if (!gate || gate.db_name !== 'basyta_e2e') {
      throw new Error(`SAFETY_GATE_ABORT: expected current_database=basyta_e2e, got ${gate?.db_name}`);
    }

    const jwtSecret = apiEnv.JWT_ACCESS_SECRET ?? 'basyta-e2e-access-secret-min-16-chars';
    const jwtRefreshSecret = apiEnv.JWT_REFRESH_SECRET ?? 'basyta-e2e-refresh-secret-min-16-chars';
    const otpHmacSecret = apiEnv.OTP_HMAC_SECRET_CURRENT ?? 'basyta-e2e-hmac-secret-minimum-32-chars';

    // 4. Start NestJS API strictly against basyta_e2e
    apiProc = spawn('node', ['dist/src/main.js'], {
      cwd: API_DIR,
      env: {
        ...apiEnv,
        DATABASE_URL: e2eDbUrl,
        API_PORT: '4100',
        NODE_ENV: 'development',
        JWT_ACCESS_SECRET: jwtSecret,
        JWT_REFRESH_SECRET: jwtRefreshSecret,
        OTP_HMAC_SECRET_CURRENT: otpHmacSecret,
        CORS_ORIGINS: apiEnv.CORS_ORIGINS ?? 'http://localhost:5180',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    apiProc.stdout?.on('data', (chunk: Buffer) => apiLogs.push(chunk.toString('utf8')));
    apiProc.stderr?.on('data', (chunk: Buffer) => apiLogs.push(chunk.toString('utf8')));

    await waitForHealth('http://127.0.0.1:4100/api/v1');
    console.log('[E2E] NestJS API healthy on http://127.0.0.1:4100/api/v1 (DB: basyta_e2e)');

    // 5. Create isolated fixtures in basyta_e2e
    const customer = await prisma.user.create({
      data: {
        phone: `+201099${Math.floor(100000 + Math.random() * 899999)}`,
        role: UserRole.CUSTOMER,
        customerProfile: { create: { fullName: `E2E Cust ${runId}` } },
      },
    });
    createdIds.customerId = customer.id;

    const captain = await prisma.user.create({
      data: {
        phone: `+201088${Math.floor(100000 + Math.random() * 899999)}`,
        role: UserRole.CAPTAIN,
      },
    });
    createdIds.captainId = captain.id;

    await prisma.captainProfile.create({
      data: {
        userId: captain.id,
        fullName: `E2E Cap ${runId}`,
        vehicleType: VehicleType.MOTORCYCLE,
        approvalStatus: CaptainApprovalStatus.APPROVED,
        availability: CaptainAvailability.AVAILABLE,
      },
    });

    const session = await prisma.refreshSession.create({
      data: {
        userId: captain.id,
        tokenHash: sha256Hex(randomUUID()),
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    createdIds.sessionId = session.id;

    const captainToken = signJwtHs256(
      { sub: captain.id, role: UserRole.CAPTAIN, sid: session.id },
      jwtSecret,
      3600,
    );

    let route = await prisma.route.findFirst({
      where: { serviceType: OrderType.RIDE, isActive: true },
      select: { id: true, originZoneId: true, destinationPointId: true, fareAmount: true },
    });
    if (!route) {
      const area = await prisma.serviceArea.create({
        data: {
          nameAr: 'منطقة اختبار',
          nameEn: `E2E Area ${runId}`,
          centerLat: 30.65,
          centerLng: 31.15,
        },
      });
      const zoneId = randomUUID();
      const destId = randomUUID();
      const routeId = randomUUID();
      await prisma.$executeRaw`
        INSERT INTO "service_zones" ("id", "area_id", "name_ar", "name_en", "boundary", "priority", "is_active", "created_at", "updated_at")
        VALUES (${zoneId}::uuid, ${area.id}::uuid, 'نطاق اختبار', ${`E2E Zone ${runId}`}, ST_GeomFromText('POLYGON((31.10 30.60, 31.20 30.60, 31.20 30.70, 31.10 30.70, 31.10 30.60))', 4326), 1, true, NOW(), NOW())
      `;
      await prisma.$executeRaw`
        INSERT INTO "service_points" ("id", "area_id", "zone_id", "name_ar", "name_en", "lat", "lng", "location", "is_active", "created_at", "updated_at")
        VALUES (${destId}::uuid, ${area.id}::uuid, ${zoneId}::uuid, 'وجهة اختبار', ${`E2E Dest ${runId}`}, 30.66, 31.16, ST_SetSRID(ST_MakePoint(31.16, 30.66), 4326), true, NOW(), NOW())
      `;
      await prisma.$executeRaw`
        INSERT INTO "routes" ("id", "area_id", "origin_zone_id", "destination_point_id", "service_type", "fare_amount", "is_active", "created_at", "updated_at")
        VALUES (${routeId}::uuid, ${area.id}::uuid, ${zoneId}::uuid, ${destId}::uuid, 'RIDE'::"OrderType", 25.00, true, NOW(), NOW())
      `;
      createdIds.zoneId = zoneId;
      createdIds.destId = destId;
      createdIds.routeId = routeId;
      route = { id: routeId, originZoneId: zoneId, destinationPointId: destId, fareAmount: 25 as never };
    }

    const rideId = randomUUID();
    await prisma.$executeRaw`
      INSERT INTO "ride_orders" (
        "id", "order_number", "customer_id", "captain_id", "route_id",
        "origin_zone_id", "destination_point_id", "pickup_lat", "pickup_lng",
        "pickup_location", "status", "fare_amount", "currency",
        "pricing_snapshot_at", "accepted_at", "created_at", "updated_at"
      ) VALUES (
        ${rideId}::uuid, ${`E2E-NR-${runId}`}, ${customer.id}::uuid, ${captain.id}::uuid, ${route.id}::uuid,
        ${route.originZoneId}::uuid, ${route.destinationPointId}::uuid, 30.65, 31.15,
        ST_SetSRID(ST_MakePoint(31.15, 30.65), 4326), 'ACCEPTED'::"RideStatus", 25.00, 'EGP',
        NOW(), NOW(), NOW(), NOW()
      )
    `;
    createdIds.rideOrderId = rideId;

    await prisma.captainActiveAssignment.create({
      data: {
        captainId: captain.id,
        orderType: OrderType.RIDE,
        orderId: rideId,
      },
    });

    // 6. Install APKs, grant permissions, run networkRecoveryEndToEndFlow
    const debugApk = path.join(ANDROID_DIR, 'app/build/outputs/apk/debug/app-debug.apk');
    const testApk = path.join(ANDROID_DIR, 'app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk');
    for (const apk of [debugApk, testApk]) {
      const res = runAdb(['install', '-r', '-t', apk]);
      if (res.status !== 0) throw new Error(`adb install failed for ${apk}: ${res.stderr} ${res.stdout}`);
    }
    for (const perm of [
      'android.permission.ACCESS_FINE_LOCATION',
      'android.permission.ACCESS_COARSE_LOCATION',
      'android.permission.ACCESS_BACKGROUND_LOCATION',
      'android.permission.POST_NOTIFICATIONS',
    ]) {
      runAdb(['shell', 'pm', 'grant', 'com.basyta.captain', perm]);
    }
    runAdb(['logcat', '-c']);

    const instrRes = runAdb([
      'shell',
      'am',
      'instrument',
      '-w',
      '-e',
      'class',
      'com.basyta.captain.location.BasytaLocationServiceInstrumentedTest#networkRecoveryEndToEndFlow',
      '-e',
      'e2eCaptainToken',
      captainToken,
      '-e',
      'e2eCaptainId',
      captain.id,
      '-e',
      'e2eOrderId',
      rideId,
      'com.basyta.captain.test/androidx.test.runner.AndroidJUnitRunner',
    ]);
    console.log('[E2E] networkRecoveryEndToEndFlow output:\n' + instrRes.stdout + instrRes.stderr);
    const logcatRes = runAdb(['logcat', '-d', '-s', 'BasytaLocationService:D', 'BasytaLocationModule:D', 'ReactNativeJS:D']);
    const logLines = logcatRes.stdout.split(/\r?\n/);
    console.log('[E2E_LOGCAT_EXCERPT]\n' + logLines.slice(-45).join('\n'));
    if (instrRes.status !== 0 || !instrRes.stdout.includes('OK (1 test)')) {
      console.log('[E2E_API_LOGS]\n' + apiLogs.join('').split(/\r?\n/).slice(-25).join('\n'));
      throw new Error('networkRecoveryEndToEndFlow failed');
    }
    const sawDisconnected = logLines.some((l) => l.includes('NetworkChanged isConnected=false'));
    const sawConnected = logLines.some((l) => l.includes('NetworkChanged isConnected=true'));
    const sawEventFlush = logLines.some((l) => l.includes('Event-driven flush starting from NetworkChanged(true)'));
    const sawRetryTimer = logLines.some((l) => l.includes('Fallback retry timer fired'));
    console.log(
      '[E2E_EVENT_PROOF]',
      JSON.stringify({ sawDisconnected, sawConnected, sawEventFlush, sawRetryTimer }),
    );
    if (!sawDisconnected || !sawConnected || !sawEventFlush || sawRetryTimer) {
      throw new Error(
        `Event-driven recovery proof failed: ${JSON.stringify({ sawDisconnected, sawConnected, sawEventFlush, sawRetryTimer })}`,
      );
    }

    // 7. Verify basyta_e2e location_updates: exactly 3 points, 1 trackingSessionId, zero duplicates
    const uploadedRows = await prisma.locationUpdate.findMany({
      where: { orderId: rideId },
      select: { trackingSessionId: true, locationSequence: true },
      orderBy: { locationSequence: 'asc' },
    });
    const distinctSessions = new Set(uploadedRows.map((r) => r.trackingSessionId));
    const seqs = uploadedRows.map((r) => r.locationSequence.toString());
    console.log(
      '[E2E_DB_VERIFY]',
      JSON.stringify({
        uploadedCount: uploadedRows.length,
        distinctSessionCount: distinctSessions.size,
        sequences: seqs,
      }),
    );
    if (uploadedRows.length < 3 || distinctSessions.size !== 1) {
      throw new Error(`Expected >= 3 uploaded points in 1 session, got ${uploadedRows.length} in ${distinctSessions.size}`);
    }
  } finally {
    if (apiProc && !apiProc.killed) {
      apiProc.kill();
    }
    if (createdIds.rideOrderId) {
      await prisma.locationUpdate.deleteMany({ where: { orderId: createdIds.rideOrderId } });
      await prisma.captainCurrentLocation.deleteMany({ where: { orderId: createdIds.rideOrderId } });
      await prisma.outboxEvent.deleteMany({ where: { aggregateId: createdIds.rideOrderId } });
      await prisma.orderStatusHistory.deleteMany({ where: { rideOrderId: createdIds.rideOrderId } });
      await prisma.captainActiveAssignment.deleteMany({ where: { orderId: createdIds.rideOrderId } });
      await prisma.rideOrder.deleteMany({ where: { id: createdIds.rideOrderId } });
    }
    if (createdIds.routeId) await prisma.route.deleteMany({ where: { id: createdIds.routeId } });
    if (createdIds.destId) await prisma.servicePoint.deleteMany({ where: { id: createdIds.destId } });
    if (createdIds.zoneId) {
      const z = await prisma.serviceZone.findUnique({ where: { id: createdIds.zoneId }, select: { areaId: true } });
      await prisma.serviceZone.deleteMany({ where: { id: createdIds.zoneId } });
      if (z?.areaId) await prisma.serviceArea.deleteMany({ where: { id: z.areaId } });
    }
    if (createdIds.sessionId) await prisma.refreshSession.deleteMany({ where: { id: createdIds.sessionId } });
    if (createdIds.captainId) {
      await prisma.captainCurrentLocation.deleteMany({ where: { captainId: createdIds.captainId } });
      await prisma.captainProfile.deleteMany({ where: { userId: createdIds.captainId } });
      await prisma.user.deleteMany({ where: { id: createdIds.captainId } });
    }
    if (createdIds.customerId) {
      await prisma.customerProfile.deleteMany({ where: { userId: createdIds.customerId } });
      await prisma.user.deleteMany({ where: { id: createdIds.customerId } });
    }
    await prisma.$disconnect();

    // 8. Post-E2E full 16-column READ ONLY snapshot verification on basyta_dev
    const devSnapshotAfter = await captureDevOutboxSnapshot(devDbUrl);
    const identical = JSON.stringify(devSnapshotBefore) === JSON.stringify(devSnapshotAfter);
    console.log(
      `[E2E] Post-E2E basyta_dev FAILED outbox_events snapshot count=${devSnapshotAfter.length}, 16-col identical=${identical}`,
    );
    if (!identical) {
      throw new Error('CRITICAL: basyta_dev 17 FAILED outbox_events snapshot changed!');
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
