import { spawn, spawnSync } from 'child_process';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as http from 'http';
import { createRequire } from 'module';
import * as path from 'path';
import { signJwtHs256, sha256Hex } from '../../api/src/common/crypto/crypto.util.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');
const API_DIR = path.join(REPO_ROOT, 'apps/api');
const ANDROID_DIR = path.join(REPO_ROOT, 'apps/captain-mobile/android');
const ANDROID_SDK_ROOT =
  process.env.ANDROID_HOME ||
  process.env.ANDROID_SDK_ROOT ||
  path.join(process.env.LOCALAPPDATA ?? '', 'Android/Sdk');
const ADB = fs.existsSync(path.join(ANDROID_SDK_ROOT, 'platform-tools/adb.exe'))
  ? path.join(ANDROID_SDK_ROOT, 'platform-tools/adb.exe')
  : 'adb';

const requireFromApi = createRequire(path.join(API_DIR, 'package.json'));
const {
  CaptainApprovalStatus,
  CaptainAvailability,
  OrderType,
  PrismaClient,
  UserRole,
  VehicleType,
} = requireFromApi('@prisma/client') as typeof import('@prisma/client');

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

function runAdbAsync(args: string[]): Promise<{ status: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(ADB, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('close', (code) => {
      resolve({ status: code ?? 1, stdout, stderr });
    });
  });
}

async function waitForHealth(baseUrl: string, timeoutMs = 45_000): Promise<void> {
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
  throw new Error('NestJS API failed to become healthy within 45s');
}

async function captureDevOutboxSnapshot(devUrl: string): Promise<OutboxSnapshotRow[]> {
  const devPrisma = new PrismaClient({ datasources: { db: { url: devUrl } } });
  try {
    return await devPrisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
      const rows = await tx.$queryRawUnsafe<Array<Record<string, unknown>>>(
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
        ORDER BY created_at ASC, id ASC`,
      );
      return rows as unknown as OutboxSnapshotRow[];
    });
  } finally {
    await devPrisma.$disconnect();
  }
}

async function main(): Promise<void> {
  const apiEnv = {
    ...loadEnvFile(path.join(REPO_ROOT, '.env')),
    ...loadEnvFile(path.join(API_DIR, '.env')),
  };

  const e2eDbUrl =
    process.env.E2E_DATABASE_URL ??
    'postgresql://basyta_dev:basyta_local_dev_password_2026@127.0.0.1:5435/basyta_e2e?schema=public';
  const devDbUrl =
    'postgresql://basyta_dev:basyta_local_dev_password_2026@127.0.0.1:5435/basyta_dev?schema=public';

  const parsedUrl = new URL(e2eDbUrl);
  if (parsedUrl.hostname !== '127.0.0.1' || parsedUrl.port !== '5435' || parsedUrl.pathname !== '/basyta_e2e') {
    throw new Error(`FORBIDDEN_E2E_TARGET: host=${parsedUrl.hostname} port=${parsedUrl.port} db=${parsedUrl.pathname}`);
  }

  const jwtSecret = apiEnv.JWT_ACCESS_SECRET ?? 'basyta-e2e-access-secret-min-16-chars';
  const jwtRefreshSecret = apiEnv.JWT_REFRESH_SECRET ?? 'basyta-e2e-refresh-secret-min-16-chars';
  const otpHmacSecret = apiEnv.OTP_HMAC_SECRET_CURRENT ?? 'basyta-e2e-hmac-secret-minimum-32-chars';

  const preSnapshot = await captureDevOutboxSnapshot(devDbUrl);
  console.log(`[E2E] Pre-snapshot basyta_dev FAILED count = ${preSnapshot.length}`);
  if (preSnapshot.length !== 17) {
    throw new Error(`Expected 17 FAILED rows in basyta_dev, got ${preSnapshot.length}`);
  }

  const prisma = new PrismaClient({ datasources: { db: { url: e2eDbUrl } } });
  const dbCheck = await prisma.$queryRawUnsafe<Array<{ db: string; port: number }>>(
    'SELECT current_database() AS db, inet_server_port() AS port',
  );
  console.log('[E2E_DB_GATE]', JSON.stringify({ targetHost: '127.0.0.1', targetPort: 5435, server: dbCheck[0] }));
  if (dbCheck[0]?.db !== 'basyta_e2e') {
    throw new Error(`Expected basyta_e2e, got ${dbCheck[0]?.db}`);
  }

  let uploadPaused503 = false;
  let force401ForToken: string | null = null;
  let blocked401Count = 0;

  const proxyServer = http.createServer(async (req, res) => {
    const reqPath = req.url ?? '/';
    if (req.method === 'POST' && reqPath === '/api/v1/__e2e_unpause_upload') {
      uploadPaused503 = false;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(chunk as Buffer);
    }
    const bodyBuf = Buffer.concat(chunks);

    const authHeader = req.headers.authorization ?? '';
    if (force401ForToken && authHeader === `Bearer ${force401ForToken}`) {
      if (reqPath.includes('/tracking/locations/batch')) {
        blocked401Count += 1;
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ statusCode: 401, message: 'Token expired (E2E injected)' }));
        return;
      }
    }

    if (uploadPaused503 && req.method === 'POST' && reqPath.includes('/tracking/locations/batch')) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ statusCode: 503, message: 'Upload temporarily paused for E2E buffer check' }));
      return;
    }

    const upstreamRes = await fetch(`http://127.0.0.1:4100${reqPath}`, {
      method: req.method,
      headers: {
        ...(req.headers['content-type'] ? { 'Content-Type': String(req.headers['content-type']) } : {}),
        ...(authHeader ? { Authorization: String(authHeader) } : {}),
      },
      body: bodyBuf.length > 0 && req.method !== 'GET' && req.method !== 'HEAD' ? bodyBuf : undefined,
    });
    const text = await upstreamRes.text();
    res.writeHead(upstreamRes.status, { 'Content-Type': upstreamRes.headers.get('content-type') ?? 'application/json' });
    res.end(text);
  });

  await new Promise<void>((resolve) => proxyServer.listen(4102, '127.0.0.1', resolve));
  console.log('[E2E] Proxy listening on 127.0.0.1:4102 -> 127.0.0.1:4100');

  const apiProc = spawn('node', ['dist/src/main.js'], {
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

  const runId = randomUUID().slice(0, 8);
  const created = {
    customerId: '',
    captainId: '',
    sessionId: '',
    areaId: '',
    zoneId: '',
    destId: '',
    routeId: '',
    rideIds: [] as string[],
  };

  try {
    await waitForHealth('http://127.0.0.1:4100/api/v1');
    console.log('[E2E] NestJS API healthy on 4100 (basyta_e2e)');

    const customer = await prisma.user.create({
      data: {
        phone: `+201077${Math.floor(100000 + Math.random() * 899999)}`,
        role: UserRole.CUSTOMER,
        customerProfile: { create: { fullName: `E2E6B Cust ${runId}` } },
      },
    });
    created.customerId = customer.id;

    const captain = await prisma.user.create({
      data: {
        phone: `+201066${Math.floor(100000 + Math.random() * 899999)}`,
        role: UserRole.CAPTAIN,
      },
    });
    created.captainId = captain.id;

    await prisma.captainProfile.create({
      data: {
        userId: captain.id,
        fullName: `E2E6B Cap ${runId}`,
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
    created.sessionId = session.id;

    const token1 = signJwtHs256({ sub: captain.id, role: UserRole.CAPTAIN, sid: session.id }, jwtSecret, 3600);
    const token2 = signJwtHs256({ sub: captain.id, role: UserRole.CAPTAIN, sid: session.id }, jwtSecret, 3600);

    const area = await prisma.serviceArea.create({
      data: {
        nameAr: 'منطقة اختبار',
        nameEn: `E2E6B Area ${runId}`,
        centerLat: 30.65,
        centerLng: 31.15,
      },
    });
    created.areaId = area.id;
    const zoneId = randomUUID();
    const destId = randomUUID();
    const routeId = randomUUID();
    created.zoneId = zoneId;
    created.destId = destId;
    created.routeId = routeId;

    await prisma.$executeRaw`
      INSERT INTO "service_zones" ("id", "area_id", "name_ar", "name_en", "boundary", "priority", "is_active", "created_at", "updated_at")
      VALUES (${zoneId}::uuid, ${area.id}::uuid, 'نطاق اختبار', ${`E2E6B Zone ${runId}`}, ST_GeomFromText('POLYGON((31.10 30.60, 31.20 30.60, 31.20 30.70, 31.10 30.70, 31.10 30.60))', 4326), 1, true, NOW(), NOW())
    `;
    await prisma.$executeRaw`
      INSERT INTO "service_points" ("id", "area_id", "zone_id", "name_ar", "name_en", "lat", "lng", "location", "is_active", "created_at", "updated_at")
      VALUES (${destId}::uuid, ${area.id}::uuid, ${zoneId}::uuid, 'وجهة اختبار', ${`E2E6B Dest ${runId}`}, 30.66, 31.16, ST_SetSRID(ST_MakePoint(31.16, 30.66), 4326), true, NOW(), NOW())
    `;
    await prisma.$executeRaw`
      INSERT INTO "routes" ("id", "area_id", "origin_zone_id", "destination_point_id", "service_type", "fare_amount", "is_active", "created_at", "updated_at")
      VALUES (${routeId}::uuid, ${area.id}::uuid, ${zoneId}::uuid, ${destId}::uuid, 'RIDE'::"OrderType", 25.00, true, NOW(), NOW())
    `;
    const route = { id: routeId, originZoneId: zoneId, destinationPointId: destId };

    const createRide = async (tag: string): Promise<string> => {
      const rideId = randomUUID();
      created.rideIds.push(rideId);
      await prisma.$executeRaw`
        INSERT INTO "ride_orders" (
          "id", "order_number", "customer_id", "captain_id", "route_id",
          "origin_zone_id", "destination_point_id", "pickup_lat", "pickup_lng",
          "pickup_location", "status", "fare_amount", "currency",
          "pricing_snapshot_at", "accepted_at", "created_at", "updated_at"
        ) VALUES (
          ${rideId}::uuid, ${`E2E6B-${tag}-${runId}`}, ${customer.id}::uuid, ${captain.id}::uuid, ${route.id}::uuid,
          ${route.originZoneId}::uuid, ${route.destinationPointId}::uuid, 30.65, 31.15,
          ST_SetSRID(ST_MakePoint(31.15, 30.65), 4326), 'ACCEPTED'::"RideStatus", 25.00, 'EGP',
          NOW(), NOW(), NOW(), NOW()
        )
      `;
      await prisma.captainActiveAssignment.upsert({
        where: { captainId: captain.id },
        update: { orderType: OrderType.RIDE, orderId: rideId },
        create: { captainId: captain.id, orderType: OrderType.RIDE, orderId: rideId },
      });
      return rideId;
    };

    const gradlew = process.platform === 'win32' ? 'gradlew.bat' : './gradlew';
    const buildRes = spawnSync(gradlew, ['assembleDebug', 'assembleDebugAndroidTest'], {
      cwd: ANDROID_DIR,
      shell: true,
      encoding: 'utf8',
    });
    if (buildRes.status !== 0) {
      throw new Error(`Gradle assemble failed:\n${buildRes.stdout}\n${buildRes.stderr}`);
    }
    const installRes = spawnSync(gradlew, ['installDebug', 'installDebugAndroidTest'], {
      cwd: ANDROID_DIR,
      shell: true,
      encoding: 'utf8',
    });
    if (installRes.status !== 0) {
      throw new Error(`Gradle install failed:\n${installRes.stdout}\n${installRes.stderr}`);
    }

    for (const perm of [
      'android.permission.ACCESS_FINE_LOCATION',
      'android.permission.ACCESS_COARSE_LOCATION',
      'android.permission.POST_NOTIFICATIONS',
    ]) {
      runAdb(['shell', 'pm', 'grant', 'com.basyta.captain', perm]);
    }
    runAdb(['reverse', 'tcp:4102', 'tcp:4102']);

    // TEST A: Runtime Location Permission Revocation (3-step real OS pm revoke -> verify -> pm grant -> flush)
    const rideA = await createRide('A');
    uploadPaused503 = true;
    runAdb(['logcat', '-c']);
    const testARes = await runAdbAsync([
      'shell', 'am', 'instrument', '-w',
      '-e', 'class', 'com.basyta.captain.location.BasytaPermissionRevocationInstrumentedTest#setupPermissionRevocationE2E',
      '-e', 'e2eCaptainToken', token1,
      '-e', 'e2eCaptainId', captain.id,
      '-e', 'e2eOrderId', rideA,
      '-e', 'e2eApiBaseUrl', 'http://127.0.0.1:4102/api/v1',
      'com.basyta.captain.test/androidx.test.runner.AndroidJUnitRunner',
    ]);
    console.log('[E2E_TEST_A_SETUP]\n' + testARes.stdout + testARes.stderr);
    if (testARes.status !== 0 || !testARes.stdout.includes('OK (1 test)')) {
      throw new Error('Test A setup failed');
    }

    // Real OS permission revocation via pm revoke
    runAdb(['shell', 'pm', 'revoke', 'com.basyta.captain', 'android.permission.ACCESS_FINE_LOCATION']);
    const testARevokedRes = await runAdbAsync([
      'shell', 'am', 'instrument', '-w',
      '-e', 'class', 'com.basyta.captain.location.BasytaPermissionRevocationInstrumentedTest#verifyRevokedStateE2E',
      '-e', 'e2eCaptainToken', token1,
      '-e', 'e2eCaptainId', captain.id,
      '-e', 'e2eOrderId', rideA,
      '-e', 'e2eApiBaseUrl', 'http://127.0.0.1:4102/api/v1',
      'com.basyta.captain.test/androidx.test.runner.AndroidJUnitRunner',
    ]);
    console.log('[E2E_TEST_A_REVOKED]\n' + testARevokedRes.stdout + testARevokedRes.stderr);
    if (testARevokedRes.status !== 0 || !testARevokedRes.stdout.includes('OK (1 test)')) {
      throw new Error('Test A verifyRevokedStateE2E failed');
    }

    // Restore OS permission and unpause batch upload -> verify recovery and flush
    runAdb(['shell', 'pm', 'grant', 'com.basyta.captain', 'android.permission.ACCESS_FINE_LOCATION']);
    uploadPaused503 = false;
    const testARestoredRes = await runAdbAsync([
      'shell', 'am', 'instrument', '-w',
      '-e', 'class', 'com.basyta.captain.location.BasytaPermissionRevocationInstrumentedTest#verifyPermissionRestoredAndFlushE2E',
      '-e', 'e2eCaptainToken', token1,
      '-e', 'e2eCaptainId', captain.id,
      '-e', 'e2eOrderId', rideA,
      '-e', 'e2eApiBaseUrl', 'http://127.0.0.1:4102/api/v1',
      'com.basyta.captain.test/androidx.test.runner.AndroidJUnitRunner',
    ]);
    console.log('[E2E_TEST_A_RESTORED]\n' + testARestoredRes.stdout + testARestoredRes.stderr);
    if (testARestoredRes.status !== 0 || !testARestoredRes.stdout.includes('OK (1 test)')) {
      throw new Error('Test A verifyPermissionRestoredAndFlushE2E failed');
    }
    const rowsA = await prisma.locationUpdate.findMany({ where: { orderId: rideA }, orderBy: { locationSequence: 'asc' } });
    const seqsA = rowsA.map((r) => r.locationSequence.toString());
    console.log('[E2E_TEST_A_DB]', seqsA);
    if (seqsA.length < 2 || seqsA[0] !== '1' || seqsA[1] !== '2') {
      throw new Error(`Expected >= 2 location rows starting with [1, 2] for Test A, got ${JSON.stringify(seqsA)}`);
    }

    // TEST B: Android Process Death and Recreation
    const rideB = await createRide('B');
    uploadPaused503 = true;
    const testBSetupRes = await runAdbAsync([
      'shell', 'am', 'instrument', '-w',
      '-e', 'class', 'com.basyta.captain.location.BasytaProcessDeathInstrumentedTest#processDeathSetupE2E',
      '-e', 'e2eCaptainToken', token1,
      '-e', 'e2eCaptainId', captain.id,
      '-e', 'e2eOrderId', rideB,
      '-e', 'e2eApiBaseUrl', 'http://127.0.0.1:4102/api/v1',
      'com.basyta.captain.test/androidx.test.runner.AndroidJUnitRunner',
    ]);
    console.log('[E2E_TEST_B_SETUP]\n' + testBSetupRes.stdout + testBSetupRes.stderr);
    if (testBSetupRes.status !== 0 || !testBSetupRes.stdout.includes('OK (1 test)')) {
      throw new Error('Test B processDeathSetupE2E failed');
    }
    const pidBefore = runAdb(['shell', 'pidof', 'com.basyta.captain']).stdout.trim();
    if (pidBefore) {
      runAdb(['shell', 'run-as', 'com.basyta.captain', 'kill', '-9', pidBefore]);
    }
    await new Promise((r) => setTimeout(r, 1500));
    const pidAfterKill = runAdb(['shell', 'pidof', 'com.basyta.captain']).stdout.trim();
    console.log('[E2E_TEST_B_PROCESS_DEATH]', JSON.stringify({ pidBefore, pidAfterKill }));

    uploadPaused503 = false;
    const testBVerifyRes = await runAdbAsync([
      'shell', 'am', 'instrument', '-w',
      '-e', 'class', 'com.basyta.captain.location.BasytaProcessDeathInstrumentedTest#processDeathVerifyE2E',
      '-e', 'e2eCaptainToken', token1,
      '-e', 'e2eCaptainId', captain.id,
      '-e', 'e2eOrderId', rideB,
      '-e', 'e2eApiBaseUrl', 'http://127.0.0.1:4102/api/v1',
      'com.basyta.captain.test/androidx.test.runner.AndroidJUnitRunner',
    ]);
    console.log('[E2E_TEST_B_VERIFY]\n' + testBVerifyRes.stdout + testBVerifyRes.stderr);
    if (testBVerifyRes.status !== 0 || !testBVerifyRes.stdout.includes('OK (1 test)')) {
      throw new Error('Test B processDeathVerifyE2E failed');
    }
    const rowsB = await prisma.locationUpdate.findMany({ where: { orderId: rideB }, orderBy: { locationSequence: 'asc' } });
    const seqsB = rowsB.map((r) => r.locationSequence.toString());
    console.log('[E2E_TEST_B_DB]', seqsB);
    if (seqsB.length < 2 || seqsB[0] !== '1' || seqsB[1] !== '2') {
      throw new Error(`Expected >= 2 location rows starting with [1, 2] for Test B, got ${JSON.stringify(seqsB)}`);
    }

    // TEST C: HTTP 401 / Authentication Expiration
    const rideC = await createRide('C');
    uploadPaused503 = false;
    force401ForToken = token1;
    blocked401Count = 0;
    const testCRes = await runAdbAsync([
      'shell', 'am', 'instrument', '-w',
      '-e', 'class', 'com.basyta.captain.location.BasytaLocationServiceInstrumentedTest#http401AuthExpirationE2E',
      '-e', 'e2eCaptainToken', token1,
      '-e', 'e2eFreshToken', token2,
      '-e', 'e2eCaptainId', captain.id,
      '-e', 'e2eOrderId', rideC,
      '-e', 'e2eApiBaseUrl', 'http://127.0.0.1:4102/api/v1',
      'com.basyta.captain.test/androidx.test.runner.AndroidJUnitRunner',
    ]);
    console.log('[E2E_TEST_C]\n' + testCRes.stdout + testCRes.stderr);
    console.log('[E2E_TEST_C_401_COUNT]', blocked401Count);
    if (testCRes.status !== 0 || !testCRes.stdout.includes('OK (1 test)') || blocked401Count < 1) {
      throw new Error(`Test C http401AuthExpirationE2E failed (blocked401Count=${blocked401Count})`);
    }
    const rowsC = await prisma.locationUpdate.findMany({ where: { orderId: rideC }, orderBy: { locationSequence: 'asc' } });
    const seqsC = rowsC.map((r) => r.locationSequence.toString());
    console.log('[E2E_TEST_C_DB]', seqsC);
    if (seqsC.length < 2 || seqsC[0] !== '1' || seqsC[1] !== '2') {
      throw new Error(`Expected >= 2 location rows starting with [1, 2] for Test C, got ${JSON.stringify(seqsC)}`);
    }
  } finally {
    proxyServer.close();
    apiProc.kill('SIGTERM');

    if (created.captainId) {
      await prisma.captainActiveAssignment.deleteMany({ where: { captainId: created.captainId } });
    }
    for (const rid of created.rideIds) {
      await prisma.locationUpdate.deleteMany({ where: { orderId: rid } });
      await prisma.captainCurrentLocation.deleteMany({ where: { orderId: rid } });
      await prisma.rideOrder.deleteMany({ where: { id: rid } });
    }
    if (created.routeId) await prisma.route.deleteMany({ where: { id: created.routeId } });
    if (created.destId) await prisma.servicePoint.deleteMany({ where: { id: created.destId } });
    if (created.zoneId) await prisma.serviceZone.deleteMany({ where: { id: created.zoneId } });
    if (created.areaId) await prisma.serviceArea.deleteMany({ where: { id: created.areaId } });
    if (created.sessionId) await prisma.refreshSession.deleteMany({ where: { id: created.sessionId } });
    if (created.captainId) {
      await prisma.captainProfile.deleteMany({ where: { userId: created.captainId } });
      await prisma.user.deleteMany({ where: { id: created.captainId } });
    }
    if (created.customerId) {
      await prisma.customerProfile.deleteMany({ where: { userId: created.customerId } });
      await prisma.user.deleteMany({ where: { id: created.customerId } });
    }

    const remainingLocations = await prisma.locationUpdate.count({ where: { orderId: { in: created.rideIds } } });
    console.log('[E2E_CLEANUP]', JSON.stringify({ remainingLocations }));
    await prisma.$disconnect();

    const postSnapshot = await captureDevOutboxSnapshot(devDbUrl);
    if (JSON.stringify(preSnapshot) !== JSON.stringify(postSnapshot)) {
      throw new Error('CRITICAL: basyta_dev 17-row FAILED outbox_events snapshot mismatch!');
    }
    console.log('[E2E_DEV_SNAPSHOT_VERIFIED] Exact 17-row 16-column equality confirmed.');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
