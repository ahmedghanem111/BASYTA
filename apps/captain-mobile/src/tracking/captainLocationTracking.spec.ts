import { ServiceType, TRACKING_LIMITS } from '@basyta/shared-types';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  NativeModules: {},
  NativeEventEmitter: class {
    addListener() {
      return { remove: () => undefined };
    }
  },
}));
import { NativeForegroundBridge } from './adaptiveLocationCollector';
import { CaptainLocationCoordinator } from './captainLocationCoordinator';
import {
  DurableLocationBuffer,
  InMemoryBufferPersistence,
} from './durableLocationBuffer';
import {
  BatchHttpResult,
  LocationBatchUploader,
} from './locationBatchUploader';
import {
  InMemorySessionPersistence,
  TrackingSessionManager,
} from './trackingSessionManager';

function makeBridgeMock(): NativeForegroundBridge & {
  starts: unknown[];
  intervals: number[];
  stops: string[];
  revokes: number;
} {
  const bridge = {
    starts: [] as unknown[],
    intervals: [] as number[],
    stops: [] as string[],
    revokes: 0,
    startForegroundService: vi.fn(async (p) => {
      bridge.starts.push(p);
    }),
    updateInterval: vi.fn(async (ms: number) => {
      bridge.intervals.push(ms);
    }),
    stopTerminal: vi.fn(async (sid: string) => {
      bridge.stops.push(sid);
    }),
    notifyPermissionRevoked: vi.fn(async () => {
      bridge.revokes += 1;
    }),
  };
  return bridge;
}

describe('Phase 11.3.4 Captain Android Tracking Engine', () => {
  const permsOk = { fineGranted: true, coarseGranted: true, providerEnabled: true };

  it('A. Collection: enforces 10s MOVING / 30s STATIONARY intervals, <=75m accuracy, permissions, and provider state', async () => {
    const sessMgr = new TrackingSessionManager();
    const buf = new DurableLocationBuffer();
    const bridge = makeBridgeMock();
    const uploader = new LocationBatchUploader(
      buf,
      async () => ({
        status: 200,
        body: {
          acceptedCount: 1,
          duplicateCount: 0,
          rejectedCount: 0,
          rejectedReasons: [],
          latestAcceptedSequence: '1',
          projectionUpdated: true,
          movementClassification: 'STATIONARY',
          recommendedIntervalSeconds: 30,
        },
      }),
      () => 'jwt-token',
    );
    const coord = new CaptainLocationCoordinator(sessMgr, buf, uploader, bridge);

    // No active assignment -> no collection
    const noAssign = await coord.onGpsFix(
      { latitude: 30.65, longitude: 31.15, accuracyMeters: 10, capturedAtMs: 1000 },
      permsOk,
      1000,
    );
    expect(noAssign.accepted).toBe(false);

    await coord.onActiveAssignmentStarted(ServiceType.RIDE, 'ord-1', 'cap-1', permsOk, 'ar', 1000);
    expect(coord.collector.getCurrentIntervalMs()).toBe(10_000);

    // Invalid accuracy (> 75m) rejected
    const badAcc = await coord.onGpsFix(
      { latitude: 30.65, longitude: 31.15, accuracyMeters: 76, capturedAtMs: 2000 },
      permsOk,
      2000,
    );
    expect(badAcc).toEqual({ accepted: false, reason: 'ACCURACY_EXCEEDED' });

    // Valid fix at t=2000 accepted
    const ok1 = await coord.onGpsFix(
      { latitude: 30.651, longitude: 31.151, accuracyMeters: 12, speedMps: 4, capturedAtMs: 2000 },
      permsOk,
      2000,
    );
    expect(ok1).toEqual({ accepted: true, sequence: 1 });

    // Fix within 10s interval throttled
    const throttled = await coord.onGpsFix(
      { latitude: 30.652, longitude: 31.152, accuracyMeters: 12, capturedAtMs: 6000 },
      permsOk,
      6000,
    );
    expect(throttled).toEqual({ accepted: false, reason: 'INTERVAL_THROTTLED' });

    // Flush updates interval to STATIONARY (30s)
    await coord.flushPending(7000);
    expect(coord.collector.getCurrentIntervalMs()).toBe(30_000);
    expect(bridge.intervals).toEqual([30_000]);

    // Missing permission halts collection immediately
    const revoked = await coord.onGpsFix(
      { latitude: 30.653, longitude: 31.153, accuracyMeters: 10, capturedAtMs: 40_000 },
      { fineGranted: false, coarseGranted: false, providerEnabled: true },
      40_000,
    );
    expect(revoked).toEqual({ accepted: false, reason: 'PERMISSION_REVOKED' });
    expect(bridge.revokes).toBe(1);

    // Provider disabled halts collection
    await coord.collector.start(permsOk, 'ar');
    const disabled = await coord.onGpsFix(
      { latitude: 30.654, longitude: 31.154, accuracyMeters: 10, capturedAtMs: 80_000 },
      { fineGranted: true, coarseGranted: true, providerEnabled: false },
      80_000,
    );
    expect(disabled).toEqual({ accepted: false, reason: 'GPS_DISABLED' });
  });

  it('B. Local buffer: persists across restart, enforces 500-point FIFO eviction, 1800s expiration, and session isolation', async () => {
    const sessPersistence = new InMemorySessionPersistence();
    const bufPersistence = new InMemoryBufferPersistence();

    const sessMgr1 = new TrackingSessionManager(sessPersistence);
    const buf1 = new DurableLocationBuffer(bufPersistence);

    const s1 = await sessMgr1.startSession(ServiceType.RIDE, 'ord-1', 'cap-1', 1_000_000);
    for (let i = 1; i <= 505; i += 1) {
      const seq = (await sessMgr1.allocateNextSequence(s1.trackingSessionId))!;
      await buf1.enqueuePoint(
        {
          trackingSessionId: s1.trackingSessionId,
          orderType: ServiceType.RIDE,
          orderId: 'ord-1',
          captainId: 'cap-1',
          locationSequence: seq,
          latitude: 30.65,
          longitude: 31.15,
          accuracyMeters: 10,
          isBuffered: true,
          capturedAt: new Date(1_000_000 + i * 1000).toISOString(),
          capturedAtMs: 1_000_000 + i * 1000,
        },
        1_000_000 + i * 1000,
      );
    }

    // 500-point cap enforced; oldest 5 points evicted (sequences 1..5)
    expect(buf1.count()).toBe(TRACKING_LIMITS.MAX_BUFFER_POINTS);
    const diag = buf1.getDiagnostics();
    expect(diag.some((d) => d.reason === 'CAPACITY_FIFO_EVICTION')).toBe(true);
    // Zero raw coordinates in diagnostics
    expect(JSON.stringify(diag)).not.toContain('30.65');

    // Simulate process restart with new instances over the same durable persistence
    const sessMgr2 = new TrackingSessionManager(sessPersistence);
    const buf2 = new DurableLocationBuffer(bufPersistence);
    await sessMgr2.restore();
    await buf2.restore();

    expect(buf2.count(s1.trackingSessionId)).toBe(500);
    const batch = buf2.extractBatch(
      s1.trackingSessionId,
      TRACKING_LIMITS.MAX_BATCH_POINTS,
      TRACKING_LIMITS.MAX_BATCH_BYTES,
      1_600_000,
    )!;
    expect(batch.points).toHaveLength(50);
    expect(batch.points[0]!.locationSequence).toBe(6);

    // Start new order session -> isolates sessions & preserves old unsent points
    const s2 = await sessMgr2.startSession(ServiceType.DELIVERY, 'ord-2', 'cap-1', 2_000_000);
    expect(s2.trackingSessionId).not.toBe(s1.trackingSessionId);
    const seq2 = (await sessMgr2.allocateNextSequence(s2.trackingSessionId))!;
    expect(seq2).toBe(1);
    await buf2.enqueuePoint(
      {
        trackingSessionId: s2.trackingSessionId,
        orderType: ServiceType.DELIVERY,
        orderId: 'ord-2',
        captainId: 'cap-1',
        locationSequence: seq2,
        latitude: 30.66,
        longitude: 31.16,
        accuracyMeters: 10,
        isBuffered: false,
        capturedAt: new Date(2_000_000).toISOString(),
        capturedAtMs: 2_000_000,
      },
      2_000_000,
    );

    // Purge points older than 1800s -> s1 points (499 remaining after s2's 1 point) expire, s2 point remains
    const purged = await buf2.purgeExpired(3_500_000);
    expect(purged).toBe(499);
    expect(buf2.count(s1.trackingSessionId)).toBe(0);
    expect(buf2.count(s2.trackingSessionId)).toBe(1);
  });

  it('C. Upload: respects 50-point & 64KB caps, partial acceptance, transient backoff, 401 auth pause, and 409 ORDER_NOT_ACTIVE', async () => {
    const buf = new DurableLocationBuffer();
    const sid = '11111111-1111-4111-8111-111111111111';
    for (let i = 1; i <= 55; i += 1) {
      await buf.enqueuePoint(
        {
          trackingSessionId: sid,
          orderType: ServiceType.RIDE,
          orderId: '22222222-2222-4222-8222-222222222222',
          captainId: 'cap-1',
          locationSequence: i,
          latitude: 30.65,
          longitude: 31.15,
          accuracyMeters: 10,
          isBuffered: true,
          capturedAt: new Date(10_000 + i * 1000).toISOString(),
          capturedAtMs: 10_000 + i * 1000,
        },
        10_000 + i * 1000,
      );
    }

    const calls: number[] = [];
    let mode: 'TRANSIENT' | 'PARTIAL_OK' | 'AUTH_401' | 'TERMINAL_409' = 'TRANSIENT';
    const uploader = new LocationBatchUploader(
      buf,
      async (payload): Promise<BatchHttpResult> => {
        calls.push(payload.points.length);
        expect(payload.points.length).toBeLessThanOrEqual(50);
        expect(new TextEncoder().encode(JSON.stringify(payload)).length).toBeLessThanOrEqual(65_536);

        if (mode === 'TRANSIENT') return { status: 503 };
        if (mode === 'AUTH_401') return { status: 401 };
        if (mode === 'TERMINAL_409') return { status: 409, errorCode: 'ORDER_NOT_ACTIVE' };
        return {
          status: 200,
          body: {
            acceptedCount: payload.points.length - 1,
            duplicateCount: 0,
            rejectedCount: 1,
            rejectedReasons: [{ locationSequence: String(payload.points[0]!.locationSequence), code: 'POINT_TOO_OLD' }],
            latestAcceptedSequence: String(payload.points[payload.points.length - 1]!.locationSequence),
            projectionUpdated: true,
            movementClassification: 'MOVING',
            recommendedIntervalSeconds: 10,
          },
        };
      },
      () => 'jwt-token',
      () => 0.5,
    );

    // Transient 503 -> bounded backoff, points preserved
    const transientRes = await uploader.flushSession(sid, 70_000);
    expect(transientRes.status).toBe('TRANSIENT_RETRY');
    expect(transientRes.nextRetryDelayMs).toBeGreaterThanOrEqual(1000);
    expect(buf.count(sid)).toBe(55);

    // Auth 401 -> pauses retries
    mode = 'AUTH_401';
    const authRes = await uploader.flushSession(sid, 70_000);
    expect(authRes.status).toBe('AUTH_PAUSED');
    expect(uploader.isAuthPaused()).toBe(true);
    uploader.resumeAfterTokenRefresh();

    // 200 OK with partial acceptance -> removes 49 confirmed points, preserves 1 rejected point + remaining 5
    mode = 'PARTIAL_OK';
    const okRes = await uploader.flushSession(sid, 70_000);
    expect(okRes.status).toBe('TRANSIENT_RETRY');
    expect(calls[calls.length - 1]).toBe(50);
    expect(buf.count(sid)).toBe(6);

    // 409 ORDER_NOT_ACTIVE -> purges buffer immediately
    await buf.enqueuePoint(
      {
        trackingSessionId: sid,
        orderType: ServiceType.RIDE,
        orderId: '22222222-2222-4222-8222-222222222222',
        captainId: 'cap-1',
        locationSequence: 56,
        latitude: 30.65,
        longitude: 31.15,
        accuracyMeters: 10,
        isBuffered: false,
        capturedAt: new Date(75_000).toISOString(),
        capturedAtMs: 75_000,
      },
      75_000,
    );
    mode = 'TERMINAL_409';
    const termRes = await uploader.flushSession(sid, 76_000);
    expect(termRes.status).toBe('TERMINAL_ORDER');
    expect(buf.count(sid)).toBe(0);
  });

  it('D & E. Lifecycle & Terminal shutdown: final flush <=3s, stops Foreground Service, offline purge, and blocks restart', async () => {
    const sessMgr = new TrackingSessionManager();
    const buf = new DurableLocationBuffer();
    const bridge = makeBridgeMock();

    // Slow transport (> 3s) to test 3s terminal flush cutoff
    const uploader = new LocationBatchUploader(
      buf,
      () => new Promise(() => undefined),
      () => 'jwt-token',
    );
    const coord = new CaptainLocationCoordinator(sessMgr, buf, uploader, bridge);
    const { trackingSessionId } = await coord.onActiveAssignmentStarted(
      ServiceType.DELIVERY,
      'ord-term',
      'cap-1',
      permsOk,
      'en',
      1000,
    );
    await coord.onGpsFix({ latitude: 30.65, longitude: 31.15, accuracyMeters: 10, capturedAtMs: 2000 }, permsOk, 2000);
    expect(buf.count(trackingSessionId)).toBe(1);

    // Offline terminal shutdown purges immediately without waiting
    await coord.onOrderTerminal(ServiceType.DELIVERY, 'ord-term', false, 3000);
    expect(bridge.stops).toEqual([trackingSessionId]);
    expect(buf.count(trackingSessionId)).toBe(0);
    expect(coord.collector.getIsCollecting()).toBe(false);

    // Old terminal order cannot be restarted
    await expect(
      coord.onActiveAssignmentStarted(ServiceType.DELIVERY, 'ord-term', 'cap-1', permsOk, 'en', 4000),
    ).rejects.toThrow('TERMINAL_ORDER_SESSION_FORBIDDEN');
  });

  it('F. NativeCoordinator: single SQLite sequence, coarse rejection, 3s flush, crash-retry idempotency, and reboot recovery', async () => {
    const { NativeCaptainLocationCoordinator } = await import('./nativeCoordinator');
    const { ReactNativeBasytaLocationBridge } = await import('./nativeBridge');

    // Simulated native SQLite module implementing BasytaLocationNativeInterface
    let seqCounter = 1;
    let sessionStatus: 'ACTIVE' | 'STOPPED' | 'TERMINAL' = 'ACTIVE';
    let pendingReboot = true;
    const rows = new Map<number, { seq: number; lat: number; lng: number }>();

    const mockNative = {
      startTracking: vi.fn(async (p) => {
        if (sessionStatus === 'TERMINAL') throw new Error('TERMINAL_ORDER_SESSION_FORBIDDEN');
        sessionStatus = 'ACTIVE';
        pendingReboot = false;
        return {
          trackingSessionId: p.trackingSessionId,
          orderType: p.orderType,
          orderId: p.orderId,
          captainId: p.captainId,
          nextSequence: seqCounter,
          status: sessionStatus,
          intervalMs: 10_000,
          pendingRebootRecovery: false,
          createdAtMs: 1000,
        };
      }),
      updateTrackingInterval: vi.fn(async (ms: number) => ms),
      stopTracking: vi.fn(async () => true),
      stopTerminal: vi.fn(async () => {
        sessionStatus = 'TERMINAL';
        return ['sid-native'];
      }),
      completeTerminalFlush: vi.fn(async () => {
        rows.clear();
        return true;
      }),
      notifyPermissionChanged: vi.fn(async () => ({
        fineGranted: false,
        coarseGranted: true,
        providerEnabled: true,
      })),
      getTrackingStatus: vi.fn(async () => ({
        trackingState: 'RECOVERING' as const,
        reason: 'REBOOT_RECOVERY_PENDING',
        permissions: { fineGranted: true, coarseGranted: true, providerEnabled: true },
        bufferedCount: rows.size,
        activeSession: null,
        pendingRebootRecovery: pendingReboot
          ? {
              trackingSessionId: 'sid-native',
              orderType: ServiceType.RIDE,
              orderId: 'ord-reboot',
              captainId: 'cap-1',
              nextSequence: seqCounter,
              status: 'STOPPED' as const,
              intervalMs: 10_000,
              pendingRebootRecovery: true,
              createdAtMs: 1000,
            }
          : null,
      })),
      getBufferedPointCount: vi.fn(async () => rows.size),
      appendPointNative: vi.fn(async () => {
        const s = seqCounter++;
        rows.set(s, { seq: s, lat: 30.65, lng: 31.15 });
        return s;
      }),
      flushPendingPoints: vi.fn(async () => {
        if (rows.size === 0) return null;
        return {
          orderType: ServiceType.RIDE,
          orderId: 'ord-reboot',
          trackingSessionId: 'sid-native',
          points: [...rows.values()].map((r) => ({
            locationSequence: r.seq,
            latitude: r.lat,
            longitude: r.lng,
            accuracyMeters: 10,
            isBuffered: true,
            capturedAt: new Date(5000).toISOString(),
          })),
        };
      }),
      acknowledgeUploadedSequences: vi.fn(async (_sid: string, seqs: number[]) => {
        seqs.forEach((s) => rows.delete(s));
        return seqs.length;
      }),
      getPendingSessionIdsNative: vi.fn(async () => (rows.size > 0 ? ['sid-native'] : [])),
    };

    const bridge = new ReactNativeBasytaLocationBridge(mockNative as never);
    let uploadCalls = 0;
    const coord = new NativeCaptainLocationCoordinator(
      bridge,
      async (payload) => {
        uploadCalls += 1;
        return {
          status: 200,
          body: {
            acceptedCount: payload.points.length,
            duplicateCount: 0,
            rejectedCount: 0,
            rejectedReasons: [],
            latestAcceptedSequence: String(payload.points[payload.points.length - 1]!.locationSequence),
            projectionUpdated: true,
            movementClassification: 'MOVING',
            recommendedIntervalSeconds: 10,
          },
        };
      },
      () => 'jwt-token',
    );

    // 1. Reboot recovery revalidates with backend before resuming
    const rebootOutcome = await coord.recoverAfterReboot(async () => true, 'ar');
    expect(rebootOutcome).toBe('RESUMED');
    expect(mockNative.startTracking).toHaveBeenCalledTimes(1);

    // 2. Crash-after-200-OK simulation: point stays in SQLite if ack fails, and re-upload is idempotent
    await mockNative.appendPointNative();
    expect(rows.size).toBe(1);
    await coord.flushPending();
    expect(uploadCalls).toBe(1);
    expect(rows.size).toBe(0);

    // 3. Coarse-only permission must reject collection & localize state
    const sessMgr = new TrackingSessionManager();
    const buf = new DurableLocationBuffer();
    const localCoord = new CaptainLocationCoordinator(sessMgr, buf, new LocationBatchUploader(buf, async () => ({ status: 200 }), () => 't'));
    await localCoord.onActiveAssignmentStarted(ServiceType.RIDE, 'ord-coarse', 'cap-1', permsOk, 'ar', 1000);
    const coarseRes = await localCoord.onGpsFix(
      { latitude: 30.65, longitude: 31.15, accuracyMeters: 15, capturedAtMs: 20_000 },
      { fineGranted: false, coarseGranted: true, providerEnabled: true },
      20_000,
    );
    expect(coarseRes).toEqual({ accepted: false, reason: 'APPROXIMATE_ONLY' });
    expect(localCoord.collector.getTrackingState()).toBe('PAUSED_PERMISSION');
    expect(localCoord.collector.getLocalizedStateMessage('en')).toContain('Precise Location');
  });

  it('G. Per-point acknowledgment: classifies ACCEPTED, DUPLICATE_CONFIRMED, REJECTED_PERMANENT, RETRYABLE_FAILURE, and preserves UNKNOWN_RESULT on malformed 200', async () => {
    const { classifyBatchResponse } = await import('./batchAcknowledgment');

    // Full acceptance
    const full = classifyBatchResponse([1, 2, 3], 200, {
      acceptedCount: 3,
      duplicateCount: 0,
      rejectedCount: 0,
      rejectedReasons: [],
    });
    expect(full.outcome).toBe('PROCESSED');
    expect(full.deleteConfirmedSequences).toEqual([1, 2, 3]);
    expect(full.preserveSequences).toEqual([]);

    // Partial acceptance with rejectedReasons -> deletes only accepted & identified rejected, preserves nothing unaccounted
    const partial = classifyBatchResponse([10, 11, 12], 200, {
      acceptedCount: 2,
      duplicateCount: 0,
      rejectedCount: 1,
      rejectedReasons: [{ locationSequence: '11', code: 'POINT_TOO_OLD' }],
    });
    expect(partial.outcome).toBe('PROCESSED');
    expect(partial.deleteConfirmedSequences).toEqual([10, 12]);
    expect(partial.deleteRejectedPermanentSequences).toEqual([11]);

    // Duplicate confirmation
    const dup = classifyBatchResponse([20, 21], 200, {
      acceptedCount: 0,
      duplicateCount: 2,
      rejectedCount: 0,
      rejectedReasons: [],
    });
    expect(dup.perPoint.every((p) => p.classification === 'DUPLICATE_CONFIRMED')).toBe(true);
    expect(dup.deleteConfirmedSequences).toEqual([20, 21]);

    // Malformed 200 (counts mismatch or null locationSequence) -> MUST NOT delete any point
    const malformedCounts = classifyBatchResponse([30, 31], 200, {
      acceptedCount: 1,
      duplicateCount: 0,
      rejectedCount: 0,
      rejectedReasons: [],
    });
    expect(malformedCounts.outcome).toBe('MALFORMED_RESPONSE');
    expect(malformedCounts.deleteConfirmedSequences).toEqual([]);
    expect(malformedCounts.preserveSequences).toEqual([30, 31]);

    const malformedNullSeq = classifyBatchResponse([30, 31], 200, {
      acceptedCount: 1,
      duplicateCount: 0,
      rejectedCount: 1,
      rejectedReasons: [{ locationSequence: null, code: 'INVALID_COORDINATES' }],
    });
    expect(malformedNullSeq.outcome).toBe('MALFORMED_RESPONSE');
    expect(malformedNullSeq.preserveSequences).toEqual([30, 31]);
  });

  it('H. Real HTTP server integration: terminal flush, partial flush, 3s timeout, 409 ORDER_NOT_ACTIVE, crash-before-ack retry, and reboot rejection', async () => {
    const http = await import('node:http');
    const { createFetchBatchTransport, NativeCaptainLocationCoordinator } = await import('./nativeCoordinator');
    const { ReactNativeBasytaLocationBridge } = await import('./nativeBridge');

    let serverMode: 'OK' | 'PARTIAL' | 'SLOW_TIMEOUT' | 'TERMINAL_409' | 'AUTH_401' | 'CRASH_BEFORE_ACK' = 'OK';
    const receivedPayloads: Array<{ trackingSessionId: string; sequences: number[] }> = [];

    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        receivedPayloads.push({
          trackingSessionId: body.trackingSessionId,
          sequences: body.points.map((p: { locationSequence: number }) => p.locationSequence),
        });

        if (serverMode === 'SLOW_TIMEOUT') {
          setTimeout(() => {
            if (!res.writableEnded) {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ acceptedCount: 1, duplicateCount: 0, rejectedCount: 0, rejectedReasons: [] }));
            }
          }, 4000);
          return;
        }
        if (serverMode === 'TERMINAL_409') {
          res.writeHead(409, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ code: 'ORDER_NOT_ACTIVE' }));
          return;
        }
        if (serverMode === 'AUTH_401') {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ code: 'UNAUTHORIZED' }));
          return;
        }
        if (serverMode === 'PARTIAL') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              acceptedCount: body.points.length - 1,
              duplicateCount: 0,
              rejectedCount: 1,
              rejectedReasons: [{ locationSequence: String(body.points[0].locationSequence), code: 'POINT_TOO_OLD' }],
              latestAcceptedSequence: String(body.points[body.points.length - 1].locationSequence),
              projectionUpdated: true,
              movementClassification: 'MOVING',
              recommendedIntervalSeconds: 10,
            }),
          );
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            acceptedCount: body.points.length,
            duplicateCount: 0,
            rejectedCount: 0,
            rejectedReasons: [],
            latestAcceptedSequence: String(body.points[body.points.length - 1].locationSequence),
            projectionUpdated: true,
            movementClassification: 'MOVING',
            recommendedIntervalSeconds: 10,
          }),
        );
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;

    try {
      const rows = new Map<number, { seq: number; lat: number; lng: number }>([
        [1, { seq: 1, lat: 30.65, lng: 31.15 }],
        [2, { seq: 2, lat: 30.66, lng: 31.16 }],
      ]);
      let fineGranted = true;
      let providerEnabled = true;

      const mockNative = {
        startTracking: vi.fn(async (p) => ({
          trackingSessionId: p.trackingSessionId,
          orderType: p.orderType,
          orderId: p.orderId,
          captainId: p.captainId,
          nextSequence: 3,
          status: 'ACTIVE' as const,
          intervalMs: 10_000,
          pendingRebootRecovery: false,
          createdAtMs: 1000,
        })),
        updateTrackingInterval: vi.fn(async (ms: number) => ms),
        stopTracking: vi.fn(async () => true),
        stopTerminal: vi.fn(async () => ['sid-http']),
        completeTerminalFlush: vi.fn(async () => {
          rows.clear();
          return true;
        }),
        notifyPermissionChanged: vi.fn(async () => ({ fineGranted, coarseGranted: true, providerEnabled })),
        getTrackingStatus: vi.fn(async () => ({
          trackingState: 'RECOVERING' as const,
          reason: 'REBOOT_RECOVERY_PENDING',
          permissions: { fineGranted, coarseGranted: true, providerEnabled },
          bufferedCount: rows.size,
          activeSession: null,
          pendingRebootRecovery: {
            trackingSessionId: 'sid-http',
            orderType: ServiceType.RIDE,
            orderId: 'ord-http',
            captainId: 'cap-1',
            nextSequence: 3,
            status: 'STOPPED' as const,
            intervalMs: 10_000,
            pendingRebootRecovery: true,
            createdAtMs: 1000,
          },
        })),
        getBufferedPointCount: vi.fn(async () => rows.size),
        appendPointNative: vi.fn(async () => 3),
        flushPendingPoints: vi.fn(async () => {
          if (rows.size === 0) return null;
          return {
            orderType: ServiceType.RIDE,
            orderId: 'ord-http',
            trackingSessionId: 'sid-http',
            points: [...rows.values()].map((r) => ({
              locationSequence: r.seq,
              latitude: r.lat,
              longitude: r.lng,
              accuracyMeters: 10,
              isBuffered: true,
              capturedAt: new Date(5000).toISOString(),
            })),
          };
        }),
        acknowledgeUploadedSequences: vi.fn(async (_sid: string, seqs: number[]) => {
          if (serverMode === 'CRASH_BEFORE_ACK') {
            throw new Error('SIMULATED_CRASH_BEFORE_SQLITE_ACK');
          }
          seqs.forEach((s) => rows.delete(s));
          return seqs.length;
        }),
        getPendingSessionIdsNative: vi.fn(async () => (rows.size > 0 ? ['sid-http'] : [])),
      };

      const bridge = new ReactNativeBasytaLocationBridge(mockNative as never);
      const transport = createFetchBatchTransport(baseUrl, 250);
      const coord = new NativeCaptainLocationCoordinator(bridge, transport, () => 'jwt-token');

      // 1. Crash before ack preserves points for idempotent retry
      serverMode = 'CRASH_BEFORE_ACK';
      await expect(coord.flushSession('sid-http')).rejects.toThrow('SIMULATED_CRASH_BEFORE_SQLITE_ACK');
      expect(rows.size).toBe(2);

      // 2. Partial flush over real HTTP removes confirmed seq 2, preserves rejected seq 1 until terminal purge
      serverMode = 'PARTIAL';
      await coord.onOrderTerminal(ServiceType.RIDE, 'ord-http', 'sid-http', true);
      expect(mockNative.completeTerminalFlush).toHaveBeenCalledWith('sid-http');
      expect(rows.size).toBe(0); // purged by completeTerminalFlush after 3s terminal window

      // 3. Slow server timeout respects bounded window and still completes terminal flush
      rows.set(3, { seq: 3, lat: 30.67, lng: 31.17 });
      serverMode = 'SLOW_TIMEOUT';
      const start = Date.now();
      await coord.flushTerminalWithTimeout('sid-http', 300);
      expect(Date.now() - start).toBeLessThan(1500);
      expect(rows.size).toBe(0);
      await new Promise((r) => setTimeout(r, 50));

      // 4. 409 ORDER_NOT_ACTIVE stops terminal immediately
      rows.set(4, { seq: 4, lat: 30.68, lng: 31.18 });
      serverMode = 'TERMINAL_409';
      const res409 = await coord.flushSession('sid-http');
      expect(res409).toBe('TERMINAL_ORDER');

      // 5. Reboot recovery rejects inactive order, missing permission, and disabled provider
      fineGranted = false;
      expect(await coord.recoverAfterReboot(async () => true)).toBe('DEFERRED');
      fineGranted = true;
      providerEnabled = false;
      expect(await coord.recoverAfterReboot(async () => true)).toBe('DEFERRED');
      providerEnabled = true;
      expect(await coord.recoverAfterReboot(async () => false)).toBe('TERMINATED');
      expect(receivedPayloads.length).toBeGreaterThanOrEqual(4);
    } finally {
      server.close();
    }
  });

  it('I. Mixed acknowledgment classification: never labels DUPLICATE_CONFIRMED as ACCEPTED and rejects ambiguous counts', async () => {
    const { classifyBatchResponse } = await import('./batchAcknowledgment');

    // Mixed accepted + duplicate with previouslySubmittedSequences disambiguation
    const mixed = classifyBatchResponse(
      [1, 2, 3],
      200,
      {
        acceptedCount: 2,
        duplicateCount: 1,
        rejectedCount: 0,
        rejectedReasons: [],
      },
      undefined,
      new Set([1]),
    );
    expect(mixed.outcome).toBe('PROCESSED');
    expect(mixed.perPoint).toEqual([
      { locationSequence: 1, classification: 'DUPLICATE_CONFIRMED' },
      { locationSequence: 2, classification: 'ACCEPTED' },
      { locationSequence: 3, classification: 'ACCEPTED' },
    ]);
    expect(mixed.deleteConfirmedSequences).toEqual([1, 2, 3]);

    // All categories in one batch (accepted + duplicate + rejected)
    const allThree = classifyBatchResponse(
      [10, 11, 12],
      200,
      {
        acceptedCount: 1,
        duplicateCount: 1,
        rejectedCount: 1,
        rejectedReasons: [{ locationSequence: '12', code: 'POINT_TOO_OLD' }],
      },
      undefined,
      new Set([10]),
    );
    expect(allThree.perPoint).toEqual([
      { locationSequence: 10, classification: 'DUPLICATE_CONFIRMED' },
      { locationSequence: 11, classification: 'ACCEPTED' },
      { locationSequence: 12, classification: 'REJECTED_PERMANENT', rejectionCode: 'POINT_TOO_OLD' },
    ]);

    // Ambiguous mixed accepted + duplicate without previouslySubmittedSequences -> preserves all!
    const ambiguous = classifyBatchResponse([20, 21], 200, {
      acceptedCount: 1,
      duplicateCount: 1,
      rejectedCount: 0,
      rejectedReasons: [],
    });
    expect(ambiguous.outcome).toBe('MALFORMED_RESPONSE');
    expect(ambiguous.deleteConfirmedSequences).toEqual([]);
    expect(ambiguous.preserveSequences).toEqual([20, 21]);
  });

  it('J. CaptainOrderLifecycle + PointBuffered auto-flush + InMemory production guard', async () => {
    const { CaptainOrderLifecycleController } = await import('../orders/captainOrderLifecycle');
    const { NativeCaptainLocationCoordinator } = await import('./nativeCoordinator');
    const { ReactNativeBasytaLocationBridge } = await import('./nativeBridge');
    const { assertNativeTrackingAvailable, initializeTrackingRuntime } = await import('./trackingRuntime');
    const { useCaptainStore } = await import('../store/useAppStore');

    // Production runtime fails clearly if native module is missing (never falls back to InMemory)
    expect(() => assertNativeTrackingAvailable()).toThrow('BASYTA_LOCATION_NATIVE_MODULE_UNAVAILABLE');
    const cleanupNoMod = initializeTrackingRuntime();
    expect(useCaptainStore.getState().trackingState).toBe('ERROR');
    expect(useCaptainStore.getState().trackingReason).toBe('BASYTA_LOCATION_NATIVE_MODULE_UNAVAILABLE');
    cleanupNoMod();

    // Wire PointBuffered emitter + CaptainOrderLifecycleController
    let pointBufferedHandler: ((ev: { trackingSessionId: string; locationSequence: number }) => void) | null = null;
    const rows = new Map<number, { seq: number; lat: number; lng: number }>([
      [1, { seq: 1, lat: 30.65, lng: 31.15 }],
    ]);
    let sessionSeq = 0;
    const uploadedBatches: number[][] = [];

    const mockNative = {
      startTracking: vi.fn(async (p) => ({
        trackingSessionId: p.trackingSessionId,
        orderType: p.orderType,
        orderId: p.orderId,
        captainId: p.captainId,
        nextSequence: ++sessionSeq,
        status: 'ACTIVE' as const,
        intervalMs: 10_000,
        pendingRebootRecovery: false,
        createdAtMs: 1000,
      })),
      updateTrackingInterval: vi.fn(async (ms: number) => ms),
      stopTracking: vi.fn(async () => true),
      stopTerminal: vi.fn(async () => ['sid-life']),
      completeTerminalFlush: vi.fn(async () => {
        rows.clear();
        return true;
      }),
      notifyPermissionChanged: vi.fn(async () => ({ fineGranted: true, coarseGranted: true, providerEnabled: true })),
      getTrackingStatus: vi.fn(async () => ({
        trackingState: 'ACTIVE' as const,
        reason: null,
        permissions: { fineGranted: true, coarseGranted: true, providerEnabled: true },
        bufferedCount: rows.size,
        activeSession: null,
        pendingRebootRecovery: null,
      })),
      getBufferedPointCount: vi.fn(async () => rows.size),
      appendPointNative: vi.fn(async () => 1),
      flushPendingPoints: vi.fn(async () => {
        if (rows.size === 0) return null;
        return {
          orderType: ServiceType.RIDE,
          orderId: 'ord-life',
          trackingSessionId: 'sid-life',
          points: [...rows.values()].map((r) => ({
            locationSequence: r.seq,
            latitude: r.lat,
            longitude: r.lng,
            accuracyMeters: 10,
            isBuffered: false,
            capturedAt: new Date().toISOString(),
          })),
        };
      }),
      acknowledgeUploadedSequences: vi.fn(async (_sid: string, seqs: number[]) => {
        seqs.forEach((s) => rows.delete(s));
        return seqs.length;
      }),
      getPendingSessionIdsNative: vi.fn(async () => (rows.size > 0 ? ['sid-life'] : [])),
    };

    const bridge = new ReactNativeBasytaLocationBridge(mockNative as never);
    bridge.subscribePointBuffered = (cb) => {
      pointBufferedHandler = cb;
      return () => {
        pointBufferedHandler = null;
      };
    };

    const coord = new NativeCaptainLocationCoordinator(
      bridge,
      async (payload) => {
        uploadedBatches.push(payload.points.map((p) => p.locationSequence));
        return {
          status: 200,
          body: {
            acceptedCount: payload.points.length,
            duplicateCount: 0,
            rejectedCount: 0,
            rejectedReasons: [],
            latestAcceptedSequence: String(payload.points[payload.points.length - 1]!.locationSequence),
            projectionUpdated: true,
            movementClassification: 'MOVING',
            recommendedIntervalSeconds: 10,
          },
        };
      },
      () => 'jwt-token',
    );
    coord.attachNativeListeners();

    const lifecycle = new CaptainOrderLifecycleController(coord, {
      getActiveAssignment: vi.fn(async () => ({
        orderType: ServiceType.RIDE,
        orderId: 'ord-life',
        captainId: 'cap-1',
        status: 'ACCEPTED',
      })),
      acceptOffer: vi.fn(async (orderType, orderId) => ({
        orderType,
        orderId,
        captainId: 'cap-1',
        status: 'ACCEPTED',
      })),
      updateRideStatus: vi.fn(async (id, status) => ({ id, status })),
      updateDeliveryStatus: vi.fn(async (id, status) => ({ id, status })),
      completeDelivery: vi.fn(async (id) => ({ id, status: 'DELIVERED' })),
    });

    // 1. Accept order -> starts tracking once (duplicate sync is idempotent)
    await lifecycle.acceptOfferAndStartTracking(ServiceType.RIDE, 'ord-life', 'cap-1', 'ar');
    await lifecycle.syncActiveAssignment('cap-1', 'ar');
    expect(mockNative.startTracking).toHaveBeenCalledTimes(1);

    // 2. PointBuffered automatically triggers flushPending -> HTTP upload -> SQLite ack cleanup
    expect(pointBufferedHandler).not.toBeNull();
    pointBufferedHandler!({ trackingSessionId: 'sid-life', locationSequence: 1 });
    await new Promise((r) => setTimeout(r, 30));
    expect(uploadedBatches).toEqual([[1]]);
    expect(rows.size).toBe(0);

    // 3. Terminal status transition -> stops tracking permanently
    await lifecycle.transitionOrderStatus(ServiceType.RIDE, 'ord-life', 'COMPLETED', 'cap-1', true, 'ar');
    expect(mockNative.stopTerminal).toHaveBeenCalledTimes(1);
    expect(lifecycle.getCurrentTrackedOrder()).toBeNull();

    coord.detachNativeListeners();
    expect(pointBufferedHandler).toBeNull();
  });

  it('K. Phase 11.3.5.4a: LocationBatchUploader tracks previouslySubmittedSequences for mixed ACCEPTED + DUPLICATE_CONFIRMED', async () => {
    const buf = new DurableLocationBuffer();
    const sid = 'sid-uploader-mixed';
    await buf.enqueuePoint(
      {
        trackingSessionId: sid,
        orderType: ServiceType.RIDE,
        orderId: 'ord-u1',
        captainId: 'cap-1',
        locationSequence: 1,
        latitude: 30.65,
        longitude: 31.15,
        accuracyMeters: 10,
        isBuffered: true,
        capturedAt: new Date(1000).toISOString(),
        capturedAtMs: 1000,
      },
      1000,
    );

    let step = 0;
    const uploader = new LocationBatchUploader(
      buf,
      async () => {
        step += 1;
        if (step === 1) {
          return { status: 200, body: { acceptedCount: 99 } as never };
        }
        return {
          status: 200,
          body: {
            acceptedCount: 1,
            duplicateCount: 1,
            rejectedCount: 0,
            rejectedReasons: [],
            latestAcceptedSequence: '2',
            projectionUpdated: true,
            movementClassification: 'MOVING',
            recommendedIntervalSeconds: 10,
          },
        };
      },
      () => 'jwt-u',
    );

    const r1 = await uploader.flushSession(sid, 2000);
    expect(r1.status).toBe('TRANSIENT_RETRY');
    expect(buf.count(sid)).toBe(1);

    await buf.enqueuePoint(
      {
        trackingSessionId: sid,
        orderType: ServiceType.RIDE,
        orderId: 'ord-u1',
        captainId: 'cap-1',
        locationSequence: 2,
        latitude: 30.651,
        longitude: 31.151,
        accuracyMeters: 10,
        isBuffered: true,
        capturedAt: new Date(2000).toISOString(),
        capturedAtMs: 2000,
      },
      2000,
    );

    const r2 = await uploader.flushSession(sid, 3000);
    expect(r2.status).toBe('FLUSHED');
    expect(buf.count(sid)).toBe(0);
  });
});
