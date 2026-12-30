import { spawn, spawnSync } from 'child_process';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient, UserRole, CaptainApprovalStatus, CaptainAvailability, VehicleType, OrderType } from '@prisma/client';
import { signJwtHs256, sha256Hex } from '../../api/src/common/crypto/crypto.util';

const REPO_ROOT = path.resolve(__dirname, '../../..');
const API_DIR = path.join(REPO_ROOT, 'apps/api');
const ANDROID_DIR = path.join(REPO_ROOT, 'apps/captain-mobile/android');
const ADB = path.join(process.env.LOCALAPPDATA ?? '', 'Android/Sdk/platform-tools/adb.exe');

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

async function main(): Promise<void> {
  const apiEnv = {
    ...loadEnvFile(path.join(REPO_ROOT, '.env')),
    ...loadEnvFile(path.join(API_DIR, '.env')),
    ...process.env,
  };
  const dbUrl =
    apiEnv.DATABASE_URL ??
    'postgresql://basyta_dev:basyta_local_dev_password_2026@127.0.0.1:5435/basyta_dev?schema=public';

  if (!dbUrl.includes(':5435/basyta_dev') || dbUrl.includes(':5432')) {
    throw new Error(`FORBIDDEN_DATABASE_TARGET: ${dbUrl}`);
  }

  const jwtSecret = apiEnv.JWT_ACCESS_SECRET ?? 'basyta-e2e-access-secret-min-16-chars';
  const jwtRefreshSecret = apiEnv.JWT_REFRESH_SECRET ?? 'basyta-e2e-refresh-secret-min-16-chars';
  const otpHmacSecret = apiEnv.OTP_HMAC_SECRET_CURRENT ?? 'basyta-e2e-hmac-secret-minimum-32-chars';

  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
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
    const failedBefore = await prisma.outboxEvent.count({ where: { status: 'FAILED' } });
    console.log(`[E2E] Pre-check basyta_dev FAILED outbox_events count = ${failedBefore}`);
    if (failedBefore !== 17) {
      throw new Error(`Expected 17 FAILED outbox_events before test, got ${failedBefore}`);
    }

    // Start NestJS API on port 4100
    apiProc = spawn('node', ['dist/src/main.js'], {
      cwd: API_DIR,
      env: {
        ...apiEnv,
        DATABASE_URL: dbUrl,
        API_PORT: '4100',
        NODE_ENV: 'development',
        JWT_ACCESS_SECRET: jwtSecret,
        JWT_REFRESH_SECRET: jwtRefreshSecret,
        OTP_HMAC_SECRET_CURRENT: otpHmacSecret,
        CORS_ORIGINS: apiEnv.CORS_ORIGINS ?? 'http://localhost:5180',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    apiProc.stdout?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      apiLogs.push(text);
    });
    apiProc.stderr?.on('data', (chunk: Buffer) => {
      apiLogs.push(chunk.toString('utf8'));
    });

    await waitForHealth('http://127.0.0.1:4100/api/v1');
    console.log('[E2E] NestJS API healthy on http://127.0.0.1:4100/api/v1');

    // Create isolated temporary fixtures
    const customer = await prisma.user.create({
      data: {
        phone: `+201099${Math.floor(100000 + Math.random() * 899999)}`,
        role: UserRole.CUSTOMER,
        customerProfile: {
          create: {
            fullName: `E2E Cust ${runId}`,
          },
        },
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
      const areaId = area.id;
      const zoneId = randomUUID();
      const destId = randomUUID();
      const routeId = randomUUID();
      await prisma.$executeRaw`
        INSERT INTO "service_zones" ("id", "area_id", "name_ar", "name_en", "boundary", "priority", "is_active", "created_at", "updated_at")
        VALUES (${zoneId}::uuid, ${areaId}::uuid, 'نطاق اختبار', ${`E2E Zone ${runId}`}, ST_GeomFromText('POLYGON((31.10 30.60, 31.20 30.60, 31.20 30.70, 31.10 30.70, 31.10 30.60))', 4326), 1, true, NOW(), NOW())
      `;
      await prisma.$executeRaw`
        INSERT INTO "service_points" ("id", "area_id", "zone_id", "name_ar", "name_en", "lat", "lng", "location", "is_active", "created_at", "updated_at")
        VALUES (${destId}::uuid, ${areaId}::uuid, ${zoneId}::uuid, 'وجهة اختبار', ${`E2E Dest ${runId}`}, 30.66, 31.16, ST_SetSRID(ST_MakePoint(31.16, 30.66), 4326), true, NOW(), NOW())
      `;
      await prisma.$executeRaw`
        INSERT INTO "routes" ("id", "area_id", "origin_zone_id", "destination_point_id", "service_type", "fare_amount", "is_active", "created_at", "updated_at")
        VALUES (${routeId}::uuid, ${areaId}::uuid, ${zoneId}::uuid, ${destId}::uuid, 'RIDE'::"OrderType", 25.00, true, NOW(), NOW())
      `;
      createdIds.zoneId = zoneId;
      createdIds.destId = destId;
      createdIds.routeId = routeId;
      route = { id: routeId, originZoneId: zoneId, destinationPointId: destId, fareAmount: 25 as never };
    }

    const rideId = randomUUID();
    const orderNumber = `E2E-${runId}`;
    await prisma.$executeRaw`
      INSERT INTO "ride_orders" (
        "id", "order_number", "customer_id", "captain_id", "route_id",
        "origin_zone_id", "destination_point_id", "pickup_lat", "pickup_lng",
        "pickup_location", "status", "fare_amount", "currency",
        "pricing_snapshot_at", "accepted_at", "created_at", "updated_at"
      ) VALUES (
        ${rideId}::uuid, ${orderNumber}, ${customer.id}::uuid, ${captain.id}::uuid, ${route.id}::uuid,
        ${route.originZoneId}::uuid, ${route.destinationPointId}::uuid, 30.65, 31.15,
        ST_SetSRID(ST_MakePoint(31.15, 30.65), 4326), 'ACCEPTED'::"RideStatus", 25.00, 'EGP',
        NOW(), NOW(), NOW(), NOW()
      )
    `;
    const ride = { id: rideId };
    createdIds.rideOrderId = ride.id;

    await prisma.captainActiveAssignment.create({
      data: {
        captainId: captain.id,
        orderType: OrderType.RIDE,
        orderId: ride.id,
      },
    });

    console.log(`[E2E] Created temporary RideOrder=${ride.id} Captain=${captain.id}`);

    // Install APKs & grant permissions on emulator
    const debugApk = path.join(ANDROID_DIR, 'app/build/outputs/apk/debug/app-debug.apk');
    const testApk = path.join(ANDROID_DIR, 'app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk');
    for (const apk of [debugApk, testApk]) {
      const res = runAdb(['install', '-r', '-t', apk]);
      if (res.status !== 0) {
        throw new Error(`adb install failed for ${apk}: ${res.stderr} ${res.stdout}`);
      }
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

    // Run True JS Runtime + Socket.IO Terminal E2E instrumentation test
    const instrRes = runAdb([
      'shell',
      'am',
      'instrument',
      '-w',
      '-e',
      'class',
      'com.basyta.captain.location.BasytaLocationServiceInstrumentedTest#trueJsRuntimeAndSocketIoTerminalE2E',
      '-e',
      'e2eCaptainToken',
      captainToken,
      '-e',
      'e2eCaptainId',
      captain.id,
      '-e',
      'e2eOrderId',
      ride.id,
      'com.basyta.captain.test/androidx.test.runner.AndroidJUnitRunner',
    ]);
    console.log('[E2E] Instrumentation output:\n' + instrRes.stdout + instrRes.stderr);
    if (instrRes.status !== 0 || !instrRes.stdout.includes('OK (1 test)')) {
      throw new Error('trueJsRuntimeAndSocketIoTerminalE2E failed');
    }

    // Verify DB state post-E2E
    const locCount = await prisma.locationUpdate.count({ where: { orderId: ride.id } });
    const rideAfter = await prisma.rideOrder.findUnique({ where: { id: ride.id }, select: { id: true, status: true, captainId: true } });
    const activeAfter = await prisma.captainActiveAssignment.findUnique({ where: { captainId: captain.id } });
    const outboxForOrder = await prisma.outboxEvent.findMany({
      where: { aggregateId: ride.id },
      select: { id: true, eventType: true, status: true },
    });
    console.log('[E2E_DB_VERIFY]', JSON.stringify({ locCount, rideAfter, activeAfter, outboxForOrder }));

    if (locCount < 1 || rideAfter?.status !== 'COMPLETED' || activeAfter !== null) {
      throw new Error('DB post-E2E verification failed');
    }

    // Capture relevant logcat lines (no coordinates or tokens)
    const logcatRes = runAdb(['logcat', '-d', '-s', 'BasytaLocationService:D', 'BasytaLocationModule:D', 'ReactNativeJS:D']);
    console.log('[E2E_LOGCAT_EXCERPT]\n' + logcatRes.stdout.split(/\r?\n/).slice(-30).join('\n'));

    // Also run the remaining BasytaLocationServiceInstrumentedTest suite
    const suiteRes = runAdb([
      'shell',
      'am',
      'instrument',
      '-w',
      '-e',
      'class',
      'com.basyta.captain.location.BasytaLocationServiceInstrumentedTest',
      'com.basyta.captain.test/androidx.test.runner.AndroidJUnitRunner',
    ]);
    console.log('[E2E] Full Instrumentation Suite:\n' + suiteRes.stdout + suiteRes.stderr);
    if (suiteRes.status !== 0 || suiteRes.stdout.includes('FAILURES!!!')) {
      throw new Error('Full BasytaLocationServiceInstrumentedTest suite failed');
    }

    console.log('[E2E_API_LOGS]\n' + apiLogs.join('').split(/\r?\n/).filter((l) => l.includes(ride.id) || l.includes('location_batch_ingested') || l.includes('OutboxWorker')).join('\n'));
  } finally {
    if (apiProc && !apiProc.killed) {
      apiProc.kill();
    }
    // Clean up ONLY records created by this E2E run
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

    const failedAfter = await prisma.outboxEvent.count({ where: { status: 'FAILED' } });
    console.log(`[E2E] Post-cleanup basyta_dev FAILED outbox_events count = ${failedAfter}`);
    await prisma.$disconnect();
    if (failedAfter !== 17) {
      throw new Error(`Outbox FAILED count changed from 17 to ${failedAfter}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
