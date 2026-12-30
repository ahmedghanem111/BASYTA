import 'reflect-metadata';
import { ValidationPipe, VersioningType } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  CaptainApprovalStatus,
  CaptainAvailability,
  OrderType,
  UserRole,
  VehicleType,
} from '@prisma/client';
import { execFileSync, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

// Load root .env
const rootEnvPath = path.resolve(__dirname, '../../../.env');
for (const line of fs.readFileSync(rootEnvPath, 'utf8').split(/\r?\n/)) {
  const match = line.match(/^([^#=]+)=(.*)$/);
  if (match) {
    process.env[match[1]!.trim()] = match[2].trim();
  }
}

import { AppModule } from '../src/app.module';
import { hashPasswordScrypt } from '../src/common/crypto/crypto.util';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { LoggingInterceptor } from '../src/common/interceptors/logging.interceptor';
import { MockSmsProvider, SMS_PROVIDER } from '../src/modules/auth/providers/sms.provider';
import { PrismaService } from '../src/prisma/prisma.service';

async function apiJson<T>(url: string, init?: RequestInit): Promise<{ status: number; body: T }> {
  const res = await fetch(url, init);
  const text = await res.text();
  const body = (text ? JSON.parse(text) : {}) as T;
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} on ${url}: ${text}`);
  }
  return { status: res.status, body };
}

async function main() {
  const app = await NestFactory.create(AppModule, { bufferLogs: false });
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalInterceptors(new LoggingInterceptor());
  await app.listen(4100, '0.0.0.0');
  console.log('[E2E_HOST] NestJS API listening on 0.0.0.0:4100');

  const prisma = app.get(PrismaService);
  const smsProvider = app.get(SMS_PROVIDER) as MockSmsProvider;
  const runId = String(Date.now()).slice(-6);
  const custPhone = `+201098${runId}`;
  const capPhone = `+201099${runId}`;
  const adminEmail = `e2e-admin-${runId}@basyta.local`;
  const base = 'http://127.0.0.1:4100/api/v1';

  let adminId = '';
  let custId = '';
  let capId = '';
  let areaId = '';
  let zoneId = '';
  let destId = '';
  let routeId = '';
  let orderId = '';

  try {
    const preFailed = await prisma.outboxEvent.count({ where: { status: 'FAILED' } });
    console.log(`[E2E_DB] Pre-test FAILED outbox_events count = ${preFailed}`);

    const superRole = await prisma.adminRole.findFirst({ where: { code: 'SUPER_ADMIN' } });
    if (!superRole) throw new Error('SUPER_ADMIN role not seeded');
    const adminUser = await prisma.user.create({
      data: {
        role: UserRole.ADMIN,
        email: adminEmail,
        passwordHash: await hashPasswordScrypt('AdminPass#12345'),
        adminRoleId: superRole.id,
      },
    });
    adminId = adminUser.id;
    const adminLogin = await apiJson<{ accessToken: string }>(`${base}/auth/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: adminEmail, password: 'AdminPass#12345' }),
    });
    const adminToken = adminLogin.body.accessToken;

    async function otpLogin(phone: string, role: 'CUSTOMER' | 'CAPTAIN') {
      await apiJson(`${base}/auth/otp/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, role }),
      });
      const otp = smsProvider.getLastOtpForTesting(phone);
      if (!otp) throw new Error('Missing OTP in MockSmsProvider');
      const ver = await apiJson<{ accessToken: string; user: { id: string } }>(`${base}/auth/otp/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, otp, role }),
      });
      return { token: ver.body.accessToken, userId: ver.body.user.id };
    }

    const custAuth = await otpLogin(custPhone, 'CUSTOMER');
    custId = custAuth.userId;
    const capAuth = await otpLogin(capPhone, 'CAPTAIN');
    capId = capAuth.userId;

    await apiJson(`${base}/captains/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${capAuth.token}` },
      body: JSON.stringify({ fullName: 'E2E Live Captain', vehicleType: VehicleType.MOTORCYCLE }),
    });
    await apiJson(`${base}/admin/captains/${capId}/decision`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ approvalStatus: CaptainApprovalStatus.APPROVED }),
    });
    await apiJson(`${base}/captains/me/availability`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${capAuth.token}` },
      body: JSON.stringify({ availability: CaptainAvailability.AVAILABLE }),
    });

    areaId = (
      await apiJson<{ id: string }>(`${base}/admin/areas`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ nameAr: 'منطقة اختبار', nameEn: 'E2E Test Area', centerLat: 30.65, centerLng: 31.15 }),
      })
    ).body.id;

    zoneId = (
      await apiJson<{ id: string }>(`${base}/admin/zones`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          areaId,
          nameAr: 'نطاق اختبار',
          nameEn: 'E2E Zone',
          priority: 10,
          boundaryGeoJson: {
            type: 'Polygon',
            coordinates: [[[31.10, 30.60], [31.20, 30.60], [31.20, 30.70], [31.10, 30.70], [31.10, 30.60]]],
          },
        }),
      })
    ).body.id;

    destId = (
      await apiJson<{ id: string }>(`${base}/admin/destinations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ areaId, zoneId, nameAr: 'نقطة اختبار', nameEn: 'E2E Point', lat: 30.66, lng: 31.16 }),
      })
    ).body.id;

    routeId = (
      await apiJson<{ id: string }>(`${base}/admin/routes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          areaId,
          originZoneId: zoneId,
          destinationPointId: destId,
          serviceType: OrderType.RIDE,
          fareAmount: 30.0,
        }),
      })
    ).body.id;

    const createdOrder = await apiJson<{ id: string }>(`${base}/orders/rides`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${custAuth.token}`,
        'idempotency-key': `e2e-create-${runId}`,
      },
      body: JSON.stringify({
        pickupLat: 30.65,
        pickupLng: 31.15,
        destinationPointId: destId,
      }),
    });
    orderId = createdOrder.body.id;
    console.log(`[E2E_API] Created RideOrder ${orderId}`);

    const offerExists = await prisma.captainOffer.findFirst({
      where: { orderType: OrderType.RIDE, rideOrderId: orderId, captainId: capId },
    });
    if (!offerExists) {
      await prisma.captainOffer.create({
        data: {
          orderType: OrderType.RIDE,
          rideOrderId: orderId,
          captainId: capId,
          status: 'PENDING',
          expiresAt: new Date(Date.now() + 90_000),
        },
      });
    }

    await apiJson(`${base}/captain/orders/offers/RIDE/${orderId}/accept`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${capAuth.token}` },
    });
    console.log(`[E2E_API] Captain ${capId} accepted RideOrder ${orderId}`);

    const adb = 'C:\\Users\\Ahmed Galal\\AppData\\Local\\Android\\Sdk\\platform-tools\\adb.exe';
    execFileSync(adb, ['wait-for-device'], { stdio: 'inherit', timeout: 30_000 });
    const instrOut = await new Promise<string>((resolve, reject) => {
      const child = spawn(
        adb,
        [
          'shell',
          'am',
          'instrument',
          '-w',
          '-r',
          '-e',
          'class',
          'com.basyta.captain.location.BasytaLocationServiceInstrumentedTest#liveEmulatorToNestJsEndToEndFlow',
          '-e',
          'e2eCaptainToken',
          capAuth.token,
          '-e',
          'e2eCaptainId',
          capId,
          '-e',
          'e2eOrderId',
          orderId,
          'com.basyta.captain.test/androidx.test.runner.AndroidJUnitRunner',
        ],
        { stdio: ['ignore', 'pipe', 'pipe'] },
      );
      let out = '';
      let err = '';
      child.stdout.on('data', (d) => {
        out += d.toString();
      });
      child.stderr.on('data', (d) => {
        err += d.toString();
      });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code === 0) resolve(out);
        else reject(new Error(`adb instrument exited ${code}: ${out}\n${err}`));
      });
    });
    console.log('[E2E_ANDROID_INSTRUMENTATION]\n' + instrOut);

    const locCount = await prisma.locationUpdate.count({ where: { orderId } });
    const rideRow = await prisma.rideOrder.findUnique({ where: { id: orderId }, select: { id: true, status: true, captainId: true } });
    const activeAssign = await prisma.captainActiveAssignment.findUnique({ where: { captainId: capId } });
    const postFailed = await prisma.outboxEvent.count({ where: { status: 'FAILED' } });

    console.log(
      `[E2E_DB_VERIFY] location_updates=${locCount}, ride=${JSON.stringify(rideRow)}, activeAssignment=${JSON.stringify(activeAssign)}, FAILED_outbox=${postFailed}`,
    );
    if (locCount !== 1 || rideRow?.status !== 'COMPLETED' || activeAssign !== null || postFailed !== preFailed) {
      throw new Error('E2E DB verification failed!');
    }
  } catch (err) {
    console.error('[E2E_TRY_ERROR]', err);
    throw err;
  } finally {
    if (orderId) {
      await prisma.locationUpdate.deleteMany({ where: { orderId } });
      await prisma.captainCurrentLocation.deleteMany({ where: { orderId } });
      await prisma.outboxEvent.deleteMany({ where: { aggregateId: orderId, status: { not: 'FAILED' } } });
      await prisma.orderStatusHistory.deleteMany({ where: { rideOrderId: orderId } });
      await prisma.captainOffer.deleteMany({ where: { rideOrderId: orderId } });
      await prisma.captainActiveAssignment.deleteMany({ where: { orderId } });
      await prisma.rideOrder.deleteMany({ where: { id: orderId } });
    }
    if (routeId) await prisma.route.deleteMany({ where: { id: routeId } });
    if (destId) await prisma.servicePoint.deleteMany({ where: { id: destId } });
    if (zoneId) await prisma.serviceZone.deleteMany({ where: { id: zoneId } });
    if (areaId) await prisma.serviceArea.deleteMany({ where: { id: areaId } });
    const uids = [adminId, custId, capId].filter(Boolean);
    if (uids.length > 0) {
      await prisma.auditLog.deleteMany({ where: { actorUserId: { in: uids } } });
      await prisma.refreshSession.deleteMany({ where: { userId: { in: uids } } });
      await prisma.captainProfile.deleteMany({ where: { userId: { in: uids } } });
      await prisma.customerProfile.deleteMany({ where: { userId: { in: uids } } });
      await prisma.user.deleteMany({ where: { id: { in: uids } } });
    }
    await app.close();
  }
}

main().catch((err) => {
  console.error('[E2E_HOST_FAILED]', err);
  process.exit(1);
});
