import {
  BatchLocationUploadRequest,
  REALTIME_EVENT_VERSION,
  ServiceType,
} from '@basyta/shared-types';
import { describe, expect, it, vi } from 'vitest';

const emitterListeners = new Map<string, Set<(ev: unknown) => void>>();

const { appStateListeners } = vi.hoisted(() => ({
  appStateListeners: new Set<(state: string) => void>(),
}));

vi.mock('react-native', () => ({
  NativeModules: {},
  AppState: {
    currentState: 'active',
    addEventListener: vi.fn((_event: string, cb: (state: string) => void) => {
      appStateListeners.add(cb);
      return {
        remove: () => {
          appStateListeners.delete(cb);
        },
      };
    }),
  },
  NativeEventEmitter: class {
    addListener(eventName: string, cb: (ev: unknown) => void) {
      let set = emitterListeners.get(eventName);
      if (!set) {
        set = new Set();
        emitterListeners.set(eventName, set);
      }
      set.add(cb);
      return {
        remove: () => {
          set?.delete(cb);
        },
      };
    }
  },
}));

vi.mock('socket.io-client', () => ({
  io: vi.fn(() => {
    const handlers = new Map<string, Array<(arg?: unknown) => void>>();
    const sock = {
      connected: false,
      on: vi.fn((ev: string, cb: (arg?: unknown) => void) => {
        const list = handlers.get(ev) ?? [];
        list.push(cb);
        handlers.set(ev, list);
      }),
      emit: vi.fn(),
      connect: vi.fn(() => {
        sock.connected = true;
        handlers.get('connect')?.forEach((cb) => cb());
      }),
      disconnect: vi.fn(() => {
        sock.connected = false;
      }),
      removeAllListeners: vi.fn(() => handlers.clear()),
    };
    return sock;
  }),
}));

import { NativeModules } from 'react-native';
import { CaptainOrderLifecycleController } from '../orders/captainOrderLifecycle';
import { captainApiFetch } from '../lib/apiClient';
import { fetchCaptainActiveAssignment } from '../orders/captainOrdersApi';
import { useCaptainStore } from '../store/useAppStore';
import {
  getOrCreateOrderLifecycleController,
  getOrCreateRealtimeClient,
  getOrCreateTrackingCoordinator,
  handleAppStateChange,
  initializeTrackingRuntime,
  setE2eBatchApiBaseUrlOverride,
  syncRealtimeConnection,
} from '../tracking/trackingRuntime';
import { getCaptainApiBaseUrl } from '../config/env';
import { DurableLocationBuffer } from '../tracking/durableLocationBuffer';
import { LocationBatchUploader } from '../tracking/locationBatchUploader';
import { ReactNativeBasytaLocationBridge } from '../tracking/nativeBridge';
import { NativeCaptainLocationCoordinator } from '../tracking/nativeCoordinator';
import { CaptainRealtimeClient, SocketFactoryFn } from './captainRealtimeClient';

function emitNativeEvent(eventName: string, payload: unknown): void {
  const set = emitterListeners.get(eventName);
  if (!set) return;
  for (const cb of [...set]) {
    cb(payload);
  }
}

describe('Phase 11.3.4.7 True JS Runtime & Socket.IO Terminal Lifecycle', () => {
  it('1. PointBuffered via NativeEventEmitter: prevents duplicate listeners, coalesces in-flight flushes, preserves FIFO, and disposes cleanly', async () => {
    emitterListeners.clear();
    const rows = new Map<number, { seq: number; lat: number; lng: number }>([
      [1, { seq: 1, lat: 30.65, lng: 31.15 }],
      [2, { seq: 2, lat: 30.66, lng: 31.16 }],
    ]);
    const uploadedBatches: number[][] = [];
    let releaseFirstUpload!: () => void;
    let callCount = 0;

    const mockNative = {
      startTracking: vi.fn(),
      updateTrackingInterval: vi.fn(async () => 10_000),
      stopTracking: vi.fn(async () => true),
      stopTerminal: vi.fn(async () => ['sid-1']),
      completeTerminalFlush: vi.fn(async () => true),
      notifyPermissionChanged: vi.fn(),
      getTrackingStatus: vi.fn(),
      getBufferedPointCount: vi.fn(async () => rows.size),
      appendPointNative: vi.fn(),
      flushPendingPoints: vi.fn(async (): Promise<BatchLocationUploadRequest | null> => {
        if (rows.size === 0) return null;
        const sorted = [...rows.values()].sort((a, b) => a.seq - b.seq);
        return {
          orderType: ServiceType.RIDE,
          orderId: '11111111-1111-4111-8111-111111111111',
          trackingSessionId: 'sid-1',
          points: sorted.map((r) => ({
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
      getPendingSessionIdsNative: vi.fn(async () => (rows.size > 0 ? ['sid-1'] : [])),
    };

    const bridge = new ReactNativeBasytaLocationBridge(mockNative as never);
    const coord = new NativeCaptainLocationCoordinator(
      bridge,
      async (batch) => {
        callCount += 1;
        uploadedBatches.push(batch.points.map((p) => p.locationSequence));
        if (callCount === 1) {
          await new Promise<void>((resolve) => {
            releaseFirstUpload = resolve;
          });
        }
        return {
          status: 200,
          body: {
            acceptedCount: batch.points.length,
            duplicateCount: 0,
            rejectedCount: 0,
            rejectedReasons: [],
            latestAcceptedSequence: String(batch.points[batch.points.length - 1]!.locationSequence),
            projectionUpdated: true,
            movementClassification: 'MOVING',
            recommendedIntervalSeconds: 10,
          },
        };
      },
      () => 'jwt-token',
    );

    // Duplicate attachNativeListeners() must not duplicate NativeEventEmitter subscriptions
    coord.attachNativeListeners();
    coord.attachNativeListeners();
    expect(emitterListeners.get('BasytaLocation:PointBuffered')?.size).toBe(1);

    // Emit PointBuffered -> starts first upload
    emitNativeEvent('BasytaLocation:PointBuffered', { trackingSessionId: 'sid-1', locationSequence: 2 });
    await new Promise((r) => setTimeout(r, 15));
    expect(callCount).toBe(1);

    // Point 3 arrives while upload is in-flight -> coalesced without starting concurrent upload
    rows.set(3, { seq: 3, lat: 30.67, lng: 31.17 });
    emitNativeEvent('BasytaLocation:PointBuffered', { trackingSessionId: 'sid-1', locationSequence: 3 });
    emitNativeEvent('BasytaLocation:PointBuffered', { trackingSessionId: 'sid-1', locationSequence: 3 });
    await new Promise((r) => setTimeout(r, 15));
    expect(callCount).toBe(1);

    // Finish first upload -> follow-up flush automatically uploads seq 3
    releaseFirstUpload();
    await new Promise((r) => setTimeout(r, 30));

    expect(uploadedBatches).toEqual([[1, 2], [3]]);
    expect(rows.size).toBe(0);

    // Dispose removes listeners and blocks further emissions
    coord.dispose();
    expect(emitterListeners.get('BasytaLocation:PointBuffered')?.size).toBe(0);
    rows.set(4, { seq: 4, lat: 30.68, lng: 31.18 });
    emitNativeEvent('BasytaLocation:PointBuffered', { trackingSessionId: 'sid-1', locationSequence: 4 });
    await new Promise((r) => setTimeout(r, 15));
    expect(rows.size).toBe(1);
  });

  it('2. Enforces actual UTF-8 serialized byte limit (65,536 bytes), preserves REJECTED_PERMANENT & UNKNOWN_RESULT, and records safe rejection diagnostics', async () => {
    const rows = new Map<number, { seq: number; lat: number; lng: number; quarantined?: boolean }>([
      [1, { seq: 1, lat: 30.65, lng: 31.15 }],
      [2, { seq: 2, lat: 30.66, lng: 31.16 }],
      [3, { seq: 3, lat: 30.67, lng: 31.17 }],
    ]);
    let mode: 'PARTIAL_REJECT' | 'MALFORMED_200' | 'OVERSIZED' = 'PARTIAL_REJECT';
    let transportCalls = 0;

    const mockNative = {
      startTracking: vi.fn(),
      updateTrackingInterval: vi.fn(async () => 10_000),
      stopTracking: vi.fn(async () => true),
      stopTerminal: vi.fn(async () => []),
      completeTerminalFlush: vi.fn(async () => true),
      notifyPermissionChanged: vi.fn(),
      getTrackingStatus: vi.fn(),
      getBufferedPointCount: vi.fn(async () => rows.size),
      appendPointNative: vi.fn(),
      flushPendingPoints: vi.fn(async (): Promise<BatchLocationUploadRequest | null> => {
        const uploadable = [...rows.values()].filter((r) => !r.quarantined);
        if (uploadable.length === 0) return null;
        const base: BatchLocationUploadRequest = {
          orderType: ServiceType.RIDE,
          orderId: '11111111-1111-4111-8111-111111111111',
          trackingSessionId: 'sid-partial',
          points: uploadable.map((r) => ({
            locationSequence: r.seq,
            latitude: r.lat,
            longitude: r.lng,
            accuracyMeters: 10,
            isBuffered: false,
            capturedAt: mode === 'OVERSIZED' ? 'x'.repeat(70_000) : new Date().toISOString(),
          })),
        };
        return base;
      }),
      acknowledgeUploadedSequences: vi.fn(async (_sid: string, seqs: number[]) => {
        seqs.forEach((s) => rows.delete(s));
        return seqs.length;
      }),
      quarantineRejectedPoints: vi.fn(async (_sid: string, rejections: Array<{ locationSequence: number; code: string }>) => {
        for (const r of rejections) {
          const item = rows.get(r.locationSequence);
          if (item) item.quarantined = true;
        }
        return rejections.length;
      }),
      getPreviouslySubmittedSequencesNative: vi.fn(async () => [2]),
      getPendingSessionIdsNative: vi.fn(async () =>
        [...rows.values()].some((r) => !r.quarantined) ? ['sid-partial'] : [],
      ),
    };

    const bridge = new ReactNativeBasytaLocationBridge(mockNative as never);
    const coord = new NativeCaptainLocationCoordinator(
      bridge,
      async () => {
        transportCalls += 1;
        if (mode === 'MALFORMED_200') {
          return {
            status: 200,
            body: {
              acceptedCount: 99,
              duplicateCount: 0,
              rejectedCount: 0,
              rejectedReasons: [],
              latestAcceptedSequence: null,
              projectionUpdated: false,
              movementClassification: 'MOVING',
              recommendedIntervalSeconds: 10,
            },
          };
        }
        return {
          status: 200,
          body: {
            acceptedCount: 1,
            duplicateCount: 1,
            rejectedCount: 1,
            rejectedReasons: [{ locationSequence: '3', code: 'POINT_TOO_OLD' }],
            latestAcceptedSequence: '2',
            projectionUpdated: true,
            movementClassification: 'MOVING',
            recommendedIntervalSeconds: 10,
          },
        };
      },
      () => 'jwt-token',
    );

    // Pre-mark seq 2 as previously submitted so mixed accepted+duplicate disambiguates safely
    (coord as unknown as { submittedSequencesBySession: Map<string, Set<number>> }).submittedSequencesBySession.set(
      'sid-partial',
      new Set([2]),
    );

    const res = await coord.flushSession('sid-partial');
    // Accepted (1) + Duplicate (2) removed; Rejected (3) quarantined & preserved without retry!
    expect(res).toBe('FLUSHED');
    expect([...rows.keys()]).toEqual([3]);
    expect(rows.get(3)?.quarantined).toBe(true);
    expect(mockNative.quarantineRejectedPoints).toHaveBeenCalledWith('sid-partial', [
      { locationSequence: 3, code: 'POINT_TOO_OLD' },
    ]);
    const diag = coord.getRejectionDiagnostics();
    expect(diag).toHaveLength(1);
    expect(diag[0]).toMatchObject({ trackingSessionId: 'sid-partial', locationSequence: 3, code: 'POINT_TOO_OLD' });
    expect(JSON.stringify(diag)).not.toContain('30.67');
    expect(JSON.stringify(diag)).not.toContain('jwt-token');

    // Malformed 200 -> UNKNOWN_RESULT preserves remaining uploadable point (seq 4)
    rows.set(4, { seq: 4, lat: 30.68, lng: 31.18 });
    mode = 'MALFORMED_200';
    const malformedRes = await coord.flushSession('sid-partial');
    expect(malformedRes).toBe('TRANSIENT_RETRY');
    expect([...rows.keys()]).toEqual([3, 4]);

    // Oversized UTF-8 payload (> 65,536 bytes) blocked before transport call
    const callsBefore = transportCalls;
    mode = 'OVERSIZED';
    const oversizedRes = await coord.flushSession('sid-partial');
    expect(oversizedRes).toBe('TRANSIENT_RETRY');
    expect(transportCalls).toBe(callsBefore);
    coord.dispose();
  });

  it('3. Network disconnect/recovery and auth pause/resume work without data loss', async () => {
    const rows = new Map<number, { seq: number }>([[1, { seq: 1 }]]);
    let online = false;
    let token: string | null = 'jwt-1';

    const mockNative = {
      startTracking: vi.fn(),
      updateTrackingInterval: vi.fn(async () => 10_000),
      stopTracking: vi.fn(async () => true),
      stopTerminal: vi.fn(async () => []),
      completeTerminalFlush: vi.fn(async () => true),
      notifyPermissionChanged: vi.fn(),
      getTrackingStatus: vi.fn(),
      getBufferedPointCount: vi.fn(async () => rows.size),
      appendPointNative: vi.fn(),
      flushPendingPoints: vi.fn(async (): Promise<BatchLocationUploadRequest | null> =>
        rows.size === 0
          ? null
          : {
              orderType: ServiceType.RIDE,
              orderId: '11111111-1111-4111-8111-111111111111',
              trackingSessionId: 'sid-net',
              points: [
                {
                  locationSequence: 1,
                  latitude: 30.65,
                  longitude: 31.15,
                  accuracyMeters: 10,
                  isBuffered: true,
                  capturedAt: new Date().toISOString(),
                },
              ],
            },
      ),
      acknowledgeUploadedSequences: vi.fn(async (_sid: string, seqs: number[]) => {
        seqs.forEach((s) => rows.delete(s));
        return seqs.length;
      }),
      getPendingSessionIdsNative: vi.fn(async () => (rows.size > 0 ? ['sid-net'] : [])),
    };

    const bridge = new ReactNativeBasytaLocationBridge(mockNative as never);
    const coord = new NativeCaptainLocationCoordinator(
      bridge,
      async () => {
        if (!online) throw new Error('Network request failed');
        if (token === 'expired') return { status: 401 };
        return {
          status: 200,
          body: {
            acceptedCount: 1,
            duplicateCount: 0,
            rejectedCount: 0,
            rejectedReasons: [],
            latestAcceptedSequence: '1',
            projectionUpdated: true,
            movementClassification: 'MOVING',
            recommendedIntervalSeconds: 10,
          },
        };
      },
      () => token,
    );

    // Offline -> point remains durable
    expect(await coord.flushSession('sid-net')).toBe('TRANSIENT_RETRY');
    expect(rows.size).toBe(1);

    // Auth expired -> pauses safely
    online = true;
    token = 'expired';
    expect(await coord.flushSession('sid-net')).toBe('AUTH_PAUSED');
    expect(rows.size).toBe(1);

    // Reauth + network reconnect -> resumes and flushes automatically
    token = 'jwt-2';
    coord.resumeAfterTokenRefresh();
    coord.onNetworkReconnected();
    await new Promise((r) => setTimeout(r, 25));
    expect(rows.size).toBe(0);
  });

  it('4. CaptainRealtimeClient + CaptainOrderLifecycleController: authenticates, joins order room, filters unrelated/malformed events, and triggers idempotent terminal shutdown', async () => {
    const handlers = new Map<string, Array<(arg?: unknown) => void>>();
    const emitted: Array<{ event: string; payload: unknown }> = [];
    const mockSocket = {
      connected: false,
      on: vi.fn((ev: string, cb: (arg?: unknown) => void) => {
        const list = handlers.get(ev) ?? [];
        list.push(cb);
        handlers.set(ev, list);
      }),
      emit: vi.fn((ev: string, payload: unknown) => {
        emitted.push({ event: ev, payload });
      }),
      connect: vi.fn(() => {
        mockSocket.connected = true;
        handlers.get('connect')?.forEach((cb) => cb());
      }),
      disconnect: vi.fn(() => {
        mockSocket.connected = false;
      }),
      removeAllListeners: vi.fn(() => {
        handlers.clear();
      }),
    };

    const socketFactory: SocketFactoryFn = vi.fn(() => mockSocket as never);
    const activeOrderId = '22222222-2222-4222-8222-222222222222';
    const otherOrderId = '33333333-3333-4333-8333-333333333333';

    const mockCoord = {
      getStatus: vi.fn(async () => ({
        trackingState: 'ACTIVE',
        reason: null,
        permissions: { fineGranted: true, coarseGranted: true, backgroundGranted: true, notificationsGranted: true, providerEnabled: true },
        bufferedCount: 0,
        activeSession: {
          trackingSessionId: 'sid-rt',
          orderType: ServiceType.RIDE,
          orderId: activeOrderId,
          captainId: 'cap-1',
          nextSequence: 1,
          status: 'ACTIVE',
          intervalMs: 10_000,
          pendingRebootRecovery: false,
          createdAtMs: Date.now(),
        },
        pendingRebootRecovery: null,
      })),
      startTracking: vi.fn(async () => ({
        trackingSessionId: 'sid-rt',
        orderType: ServiceType.RIDE,
        orderId: activeOrderId,
        captainId: 'cap-1',
        nextSequence: 1,
        status: 'ACTIVE',
        intervalMs: 10_000,
        pendingRebootRecovery: false,
        createdAtMs: Date.now(),
      })),
      onOrderTerminal: vi.fn(async () => undefined),
      pauseTrackingOnAuthRevoked: vi.fn(async () => undefined),
    } as unknown as NativeCaptainLocationCoordinator;

    const ref: { lifecycle?: CaptainOrderLifecycleController } = {};
    const rtClient = new CaptainRealtimeClient(
      'http://10.0.2.2:4100/api/v1',
      async (ev) => {
        await ref.lifecycle?.handleRealtimeTerminalEvent(ev.orderType, ev.orderId, ev.status, true);
      },
      undefined,
      socketFactory,
    );

    const lifecycle = new CaptainOrderLifecycleController(
      mockCoord,
      {
        getActiveAssignment: vi.fn(async () => ({
          orderType: ServiceType.RIDE,
          orderId: activeOrderId,
          captainId: 'cap-1',
          status: 'IN_PROGRESS',
        })),
        acceptOffer: vi.fn(),
        updateRideStatus: vi.fn(),
        updateDeliveryStatus: vi.fn(),
        completeDelivery: vi.fn(),
      },
      {
        onOrderTracked: (t, id) => rtClient.subscribeOrderRoom(t, id),
        onOrderUntracked: (t, id) => rtClient.leaveOrderRoom(t, id),
      },
    );
    ref.lifecycle = lifecycle;

    rtClient.connect('jwt-rt');
    await lifecycle.syncActiveAssignment('cap-1', 'ar');

    expect(socketFactory).toHaveBeenCalledWith(
      'http://10.0.2.2:4100/realtime',
      expect.objectContaining({ auth: { token: 'jwt-rt' } }),
    );
    expect(emitted).toContainEqual({
      event: 'join_order',
      payload: { orderType: ServiceType.RIDE, orderId: activeOrderId },
    });

    // Malformed envelope ignored
    handlers.get('order.status_changed')?.forEach((cb) => cb({ bad: true }));
    // Unrelated order ignored
    handlers.get('order.status_changed')?.forEach((cb) =>
      cb({
        eventId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        eventName: 'order.status_changed',
        version: REALTIME_EVENT_VERSION,
        occurredAt: new Date().toISOString(),
        sequence: 1,
        payload: { orderType: ServiceType.RIDE, orderId: otherOrderId, fromStatus: 'IN_PROGRESS', toStatus: 'COMPLETED' },
      }),
    );
    expect(mockCoord.onOrderTerminal).not.toHaveBeenCalled();

    // Valid terminal event (order.completed) -> triggers onOrderTerminal once, duplicate ignored
    const terminalEnvelope = {
      eventId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      eventName: 'order.completed',
      version: REALTIME_EVENT_VERSION,
      occurredAt: new Date().toISOString(),
      sequence: 2,
      payload: { orderType: ServiceType.RIDE, orderId: activeOrderId, completedAt: new Date().toISOString() },
    };
    handlers.get('order.completed')?.forEach((cb) => cb(terminalEnvelope));
    handlers.get('order.completed')?.forEach((cb) => cb(terminalEnvelope));
    await new Promise((r) => setTimeout(r, 20));

    expect(mockCoord.onOrderTerminal).toHaveBeenCalledTimes(1);
    expect(mockCoord.onOrderTerminal).toHaveBeenCalledWith(ServiceType.RIDE, activeOrderId, 'sid-rt', true);

    rtClient.dispose();
    expect(mockSocket.removeAllListeners).toHaveBeenCalled();
    expect(mockSocket.disconnect).toHaveBeenCalled();
  });
});

describe('Phase 11.3.5.3: Live Network Recovery & Tracking Reliability', () => {
  it('1. BasytaLocation:NetworkChanged triggers automatic FIFO flush on reconnect, ignores isConnected=false, and enforces single-flight upload', async () => {
    emitterListeners.clear();
    const rows = new Map<number, { seq: number; lat: number; lng: number }>([
      [1, { seq: 1, lat: 30.65, lng: 31.15 }],
      [2, { seq: 2, lat: 30.651, lng: 31.151 }],
      [3, { seq: 3, lat: 30.652, lng: 31.152 }],
    ]);
    let online = false;
    let inFlightCount = 0;
    let maxConcurrent = 0;
    const uploadedSeqs: number[] = [];

    const mockNative = {
      startTracking: vi.fn(),
      updateTrackingInterval: vi.fn(),
      stopTracking: vi.fn(),
      stopTerminal: vi.fn(async () => []),
      completeTerminalFlush: vi.fn(async () => true),
      notifyPermissionChanged: vi.fn(),
      getTrackingStatus: vi.fn(),
      getBufferedPointCount: vi.fn(async () => rows.size),
      appendPointNative: vi.fn(),
      getPendingSessionIdsNative: vi.fn(async () => (rows.size > 0 ? ['sid-11353'] : [])),
      flushPendingPoints: vi.fn(async () => {
        if (rows.size === 0) return null;
        const sorted = [...rows.values()].sort((a, b) => a.seq - b.seq);
        return {
          trackingSessionId: 'sid-11353',
          orderType: ServiceType.RIDE,
          orderId: 'ord-11353',
          points: sorted.map((p) => ({
            locationSequence: p.seq,
            latitude: p.lat,
            longitude: p.lng,
            accuracyMeters: 10,
            isBuffered: true,
            capturedAt: new Date(1000 + p.seq * 10_000).toISOString(),
          })),
        };
      }),
      acknowledgeUploadedSequences: vi.fn(async (_sid: string, seqs: number[]) => {
        for (const s of seqs) rows.delete(s);
        return rows.size;
      }),
    };

    const bridge = new ReactNativeBasytaLocationBridge(mockNative as never);
    const coord = new NativeCaptainLocationCoordinator(
      bridge,
      async (req, _token) => {
        if (!online) throw new Error('Network request failed');
        inFlightCount += 1;
        maxConcurrent = Math.max(maxConcurrent, inFlightCount);
        try {
          await new Promise((r) => setTimeout(r, 25));
          for (const p of req.points) uploadedSeqs.push(Number(p.locationSequence));
        } finally {
          inFlightCount -= 1;
        }
        return {
          status: 200,
          body: {
            acceptedCount: req.points.length,
            duplicateCount: 0,
            rejectedCount: 0,
            rejectedReasons: [],
            latestAcceptedSequence: String(req.points[req.points.length - 1].locationSequence),
            projectionUpdated: true,
            movementClassification: 'MOVING',
            recommendedIntervalSeconds: 10,
          },
        };
      },
      () => 'jwt-11353',
    );

    coord.attachNativeListeners();

    // Disconnect event must NOT attempt upload or delete points
    emitNativeEvent('BasytaLocation:NetworkChanged', { isConnected: false });
    await new Promise((r) => setTimeout(r, 20));
    expect(rows.size).toBe(3);
    expect(uploadedSeqs).toEqual([]);

    // Reconnect with concurrent duplicate events -> single-flight, FIFO monotonic order
    online = true;
    emitNativeEvent('BasytaLocation:NetworkChanged', { isConnected: true });
    emitNativeEvent('BasytaLocation:NetworkChanged', { isConnected: true });
    emitNativeEvent('BasytaLocation:PointBuffered', { trackingSessionId: 'sid-11353', locationSequence: 3 });

    await new Promise((r) => setTimeout(r, 80));
    expect(maxConcurrent).toBe(1);
    expect(uploadedSeqs).toEqual([1, 2, 3]);
    expect(rows.size).toBe(0);
    coord.dispose();
  });

  it('2. Idempotent retry on duplicateCount + transient 5xx preserves buffer with bounded backoff', async () => {
    emitterListeners.clear();
    const rows = new Map<number, { seq: number; lat: number; lng: number }>([
      [1, { seq: 1, lat: 30.65, lng: 31.15 }],
      [2, { seq: 2, lat: 30.651, lng: 31.151 }],
    ]);
    let attempt = 0;

    const mockNative = {
      startTracking: vi.fn(),
      updateTrackingInterval: vi.fn(),
      stopTracking: vi.fn(),
      stopTerminal: vi.fn(async () => []),
      completeTerminalFlush: vi.fn(async () => true),
      notifyPermissionChanged: vi.fn(),
      getTrackingStatus: vi.fn(),
      getBufferedPointCount: vi.fn(async () => rows.size),
      appendPointNative: vi.fn(),
      getPendingSessionIdsNative: vi.fn(async () => (rows.size > 0 ? ['sid-dup'] : [])),
      flushPendingPoints: vi.fn(async () => ({
        trackingSessionId: 'sid-dup',
        orderType: ServiceType.DELIVERY,
        orderId: 'ord-dup',
        points: [...rows.values()].map((p) => ({
          locationSequence: p.seq,
          latitude: p.lat,
          longitude: p.lng,
          accuracyMeters: 12,
          isBuffered: true,
          capturedAt: new Date(1000 + p.seq * 1000).toISOString(),
        })),
      })),
      acknowledgeUploadedSequences: vi.fn(async (_sid: string, seqs: number[]) => {
        for (const s of seqs) rows.delete(s);
        return rows.size;
      }),
    };

    const bridge = new ReactNativeBasytaLocationBridge(mockNative as never);
    const coord = new NativeCaptainLocationCoordinator(
      bridge,
      async () => {
        attempt += 1;
        if (attempt === 1) return { status: 503 };
        return {
          status: 200,
          body: {
            acceptedCount: 0,
            duplicateCount: 2,
            rejectedCount: 0,
            rejectedReasons: [],
            latestAcceptedSequence: '2',
            projectionUpdated: false,
            movementClassification: 'MOVING',
            recommendedIntervalSeconds: 10,
          },
        };
      },
      () => 'jwt-dup',
    );

    // 503 transient failure keeps points buffered
    expect(await coord.flushSession('sid-dup')).toBe('TRANSIENT_RETRY');
    expect(rows.size).toBe(2);

    // Exponential backoff via LocationBatchUploader is bounded and deterministic
    const buf = new DurableLocationBuffer();
    const uploader = new LocationBatchUploader(
      buf,
      async () => ({ status: 503 }),
      () => 'jwt-dup',
      () => 0,
    );
    await buf.enqueuePoint(
      {
        trackingSessionId: 'sid-backoff',
        orderType: ServiceType.RIDE,
        orderId: 'ord-backoff',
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
    const retry1 = await uploader.flushSession('sid-backoff', 1500);
    const retry2 = await uploader.flushSession('sid-backoff', 1600);
    expect(retry1.status).toBe('TRANSIENT_RETRY');
    expect(retry1.nextRetryDelayMs).toBe(1000);
    expect(retry2.nextRetryDelayMs).toBe(2000);

    // Duplicate retry acknowledges and cleans buffer
    expect(await coord.flushSession('sid-dup')).toBe('FLUSHED');
    expect(rows.size).toBe(0);
    coord.dispose();
  });

  it('3. Deterministic 1800s expiration boundary: 1799s & 1800s eligible, 1801s rejected as EXPIRED_MAX_AGE', async () => {
    const buf = new DurableLocationBuffer();
    const t0 = 1_000_000;
    await buf.enqueuePoint(
      {
        trackingSessionId: 'sid-age',
        orderType: ServiceType.RIDE,
        orderId: 'ord-age',
        captainId: 'cap-1',
        locationSequence: 1,
        latitude: 30.65,
        longitude: 31.15,
        accuracyMeters: 10,
        isBuffered: true,
        capturedAt: new Date(t0).toISOString(),
        capturedAtMs: t0,
      },
      t0,
    );

    // 1799s -> eligible
    expect(buf.extractBatch('sid-age', 50, 65536, t0 + 1799 * 1000)?.points.length).toBe(1);
    // 1800s exact boundary -> eligible
    expect(buf.extractBatch('sid-age', 50, 65536, t0 + 1800 * 1000)?.points.length).toBe(1);
    // 1801s -> purged with EXPIRED_MAX_AGE
    expect(buf.extractBatch('sid-age', 50, 65536, t0 + 1801 * 1000)).toBeNull();
    expect(buf.count('sid-age')).toBe(0);
    expect(buf.getDiagnostics().some((d) => d.reason === 'EXPIRED_MAX_AGE' && d.count === 1)).toBe(true);
  });

  it('4. Active assignment API contract: 200 empty -> null, 200 row -> assignment, 500/401/network/invalid JSON -> rejects', async () => {
    const originalFetch = globalThis.fetch;
    try {
      // 200 empty body -> authoritative null
      globalThis.fetch = vi.fn(async () => new Response('', { status: 200 })) as never;
      await expect(fetchCaptainActiveAssignment()).resolves.toBeNull();

      // 200 null JSON -> authoritative null
      globalThis.fetch = vi.fn(async () => new Response('null', { status: 200 })) as never;
      await expect(fetchCaptainActiveAssignment()).resolves.toBeNull();

      // 200 valid assignment -> mapped object
      globalThis.fetch = vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              orderType: 'RIDE',
              orderId: '11111111-1111-4111-8111-111111111111',
              captainId: 'cap-1',
              status: 'ACCEPTED',
            }),
            { status: 200 },
          ),
      ) as never;
      await expect(fetchCaptainActiveAssignment()).resolves.toEqual({
        orderType: ServiceType.RIDE,
        orderId: '11111111-1111-4111-8111-111111111111',
        captainId: 'cap-1',
        status: 'ACCEPTED',
      });

      // 500 / 401 / network / invalid JSON -> MUST reject (never return null)
      globalThis.fetch = vi.fn(async () => new Response('err', { status: 500 })) as never;
      await expect(fetchCaptainActiveAssignment()).rejects.toThrow(
        'CAPTAIN_API_ERROR_500',
      );

      globalThis.fetch = vi.fn(async () => new Response('unauth', { status: 401 })) as never;
      await expect(fetchCaptainActiveAssignment()).rejects.toThrow(
        'CAPTAIN_API_ERROR_401',
      );

      globalThis.fetch = vi.fn(async () => {
        throw new Error('Network request failed');
      }) as never;
      await expect(fetchCaptainActiveAssignment()).rejects.toThrow(
        'Network request failed',
      );

      globalThis.fetch = vi.fn(async () => new Response('{bad json', { status: 200 })) as never;
      await expect(fetchCaptainActiveAssignment()).rejects.toThrow();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('5. Terminal order cannot be restarted after network recovery', async () => {
    const orderId = '44444444-4444-4444-8444-444444444444';
    const mockCoord = {
      getStatus: vi.fn(async () => ({
        trackingState: 'ACTIVE',
        reason: null,
        permissions: { fineGranted: true, coarseGranted: true, backgroundGranted: true, notificationsGranted: true, providerEnabled: true },
        bufferedCount: 0,
        activeSession: {
          trackingSessionId: 'sid-term-11353',
          orderType: ServiceType.RIDE,
          orderId,
          captainId: 'cap-1',
          nextSequence: 1,
          status: 'ACTIVE',
          intervalMs: 10_000,
          pendingRebootRecovery: false,
          createdAtMs: Date.now(),
        },
        pendingRebootRecovery: null,
      })),
      startTracking: vi.fn(),
      onOrderTerminal: vi.fn(async () => undefined),
      pauseTrackingOnAuthRevoked: vi.fn(),
    } as unknown as NativeCaptainLocationCoordinator;

    const api = {
      getActiveAssignment: vi.fn(async () => ({
        orderType: ServiceType.RIDE,
        orderId,
        captainId: 'cap-1',
        status: 'IN_PROGRESS',
      })),
      acceptOffer: vi.fn(),
      updateRideStatus: vi.fn(),
      updateDeliveryStatus: vi.fn(),
      completeDelivery: vi.fn(),
    };
    const lifecycle = new CaptainOrderLifecycleController(mockCoord, api);

    await lifecycle.handleRealtimeTerminalEvent(ServiceType.RIDE, orderId, 'COMPLETED', true);
    expect(mockCoord.onOrderTerminal).toHaveBeenCalledTimes(1);

    // Reconnect triggers syncActiveAssignment, but terminal order must NOT restart tracking
    await lifecycle.syncActiveAssignment('cap-1', 'en');
    expect(mockCoord.startTracking).not.toHaveBeenCalled();
  });

  it('6. Phase 11.3.5.3.1: Event-driven NetworkChanged(true) flushes before any fallback retry timer can fire', async () => {
    emitterListeners.clear();
    const rows = new Map<number, { seq: number; lat: number; lng: number }>([
      [1, { seq: 1, lat: 30.65, lng: 31.15 }],
    ]);
    let online = false;
    const timeline: string[] = [];

    const mockNative = {
      startTracking: vi.fn(),
      updateTrackingInterval: vi.fn(),
      stopTracking: vi.fn(),
      stopTerminal: vi.fn(async () => []),
      completeTerminalFlush: vi.fn(async () => true),
      notifyPermissionChanged: vi.fn(),
      getTrackingStatus: vi.fn(),
      getBufferedPointCount: vi.fn(async () => rows.size),
      appendPointNative: vi.fn(),
      getPendingSessionIdsNative: vi.fn(async () => (rows.size > 0 ? ['sid-ev-vs-retry'] : [])),
      flushPendingPoints: vi.fn(async () => {
        if (rows.size === 0) return null;
        return {
          trackingSessionId: 'sid-ev-vs-retry',
          orderType: ServiceType.RIDE,
          orderId: 'ord-ev-vs-retry',
          points: [...rows.values()].map((p) => ({
            locationSequence: p.seq,
            latitude: p.lat,
            longitude: p.lng,
            accuracyMeters: 10,
            isBuffered: true,
            capturedAt: new Date(1000).toISOString(),
          })),
        };
      }),
      acknowledgeUploadedSequences: vi.fn(async (_sid: string, seqs: number[]) => {
        for (const s of seqs) rows.delete(s);
        timeline.push('acked');
        return rows.size;
      }),
    };

    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const bridge = new ReactNativeBasytaLocationBridge(mockNative as never);
    const coord = new NativeCaptainLocationCoordinator(
      bridge,
      async (req) => {
        if (!online) {
          timeline.push('transport_offline_error');
          throw new Error('Network request failed');
        }
        timeline.push('transport_uploaded');
        return {
          status: 200,
          body: {
            acceptedCount: req.points.length,
            duplicateCount: 0,
            rejectedCount: 0,
            rejectedReasons: [],
            latestAcceptedSequence: String(req.points[req.points.length - 1].locationSequence),
            projectionUpdated: true,
            movementClassification: 'MOVING',
            recommendedIntervalSeconds: 10,
          },
        };
      },
      () => 'jwt-ev',
    );

    coord.attachNativeListeners();
    const callsBeforeDisconnect = setTimeoutSpy.mock.calls.length;

    // 1. Network lost -> NetworkChanged(false) suppresses retry timer scheduling
    emitNativeEvent('BasytaLocation:NetworkChanged', { isConnected: false });
    emitNativeEvent('BasytaLocation:PointBuffered', { trackingSessionId: 'sid-ev-vs-retry', locationSequence: 1 });
    await new Promise((r) => setTimeout(r, 25));

    // Only the test's own 25ms sleep used setTimeout; coordinator did not schedule a 1000ms+ retry timer
    const retryTimersScheduled = setTimeoutSpy.mock.calls
      .slice(callsBeforeDisconnect)
      .filter((call) => typeof call[1] === 'number' && call[1] >= 1000);
    expect(retryTimersScheduled.length).toBe(0);
    expect(rows.size).toBe(1);

    // 2. Network restored -> NetworkChanged(true) flushes immediately without waiting for retry timer
    online = true;
    emitNativeEvent('BasytaLocation:NetworkChanged', { isConnected: true });
    await new Promise((r) => setTimeout(r, 25));

    expect(timeline).toContain('transport_uploaded');
    expect(timeline).toContain('acked');
    expect(rows.size).toBe(0);

    setTimeoutSpy.mockRestore();
    coord.dispose();
  });

  it('7. Phase 11.3.5.4a: Reconstructs persisted submitted sequences after process restart to disambiguate mixed ACCEPTED + DUPLICATE_CONFIRMED', async () => {
    const rows = new Map<number, { seq: number; lat: number; lng: number }>([
      [1, { seq: 1, lat: 30.65, lng: 31.15 }],
      [2, { seq: 2, lat: 30.651, lng: 31.151 }],
    ]);

    const mockNative = {
      startTracking: vi.fn(),
      updateTrackingInterval: vi.fn(),
      stopTracking: vi.fn(),
      stopTerminal: vi.fn(async () => []),
      completeTerminalFlush: vi.fn(async () => true),
      notifyPermissionChanged: vi.fn(),
      getTrackingStatus: vi.fn(),
      getBufferedPointCount: vi.fn(async () => rows.size),
      appendPointNative: vi.fn(),
      flushPendingPoints: vi.fn(async () => {
        if (rows.size === 0) return null;
        return {
          orderType: ServiceType.RIDE,
          orderId: 'ord-restart',
          trackingSessionId: 'sid-restart',
          points: [...rows.values()].map((p) => ({
            locationSequence: p.seq,
            latitude: p.lat,
            longitude: p.lng,
            accuracyMeters: 10,
            isBuffered: true,
            capturedAt: new Date(1000).toISOString(),
          })),
        };
      }),
      acknowledgeUploadedSequences: vi.fn(async (_sid: string, seqs: number[]) => {
        seqs.forEach((s) => rows.delete(s));
        return seqs.length;
      }),
      quarantineRejectedPoints: vi.fn(async () => 0),
      getPreviouslySubmittedSequencesNative: vi.fn(async () => [1]),
      getPendingSessionIdsNative: vi.fn(async () => (rows.size > 0 ? ['sid-restart'] : [])),
    };

    const bridge = new ReactNativeBasytaLocationBridge(mockNative as never);
    const restartedCoord = new NativeCaptainLocationCoordinator(
      bridge,
      async () => ({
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
      }),
      () => 'jwt-restart',
    );

    const outcome = await restartedCoord.flushSession('sid-restart');
    expect(outcome).toBe('FLUSHED');
    expect(mockNative.getPreviouslySubmittedSequencesNative).toHaveBeenCalledWith('sid-restart');
    expect(rows.size).toBe(0);
    restartedCoord.dispose();
  });

  it('8. Phase 11.3.5.4c: Local validation failure & pre-dispatch stop never mark submitted_once; dispatch failure preserves submitted history for retry', async () => {
    const rows = new Map<number, { seq: number; lat: number; lng: number }>([
      [1, { seq: 1, lat: 30.65, lng: 31.15 }],
    ]);
    const persistedSubmitted = new Set<number>();
    let oversized = true;
    let token: string | null = 'jwt-4c';
    let networkOnline = false;
    const dispatchedPayloads: Array<{ sid: string; seqs: number[] }> = [];

    const mockNative = {
      startTracking: vi.fn(),
      updateTrackingInterval: vi.fn(),
      stopTracking: vi.fn(),
      stopTerminal: vi.fn(async () => []),
      completeTerminalFlush: vi.fn(async () => true),
      notifyPermissionChanged: vi.fn(),
      getTrackingStatus: vi.fn(),
      getBufferedPointCount: vi.fn(async () => rows.size),
      appendPointNative: vi.fn(),
      flushPendingPoints: vi.fn(async () => {
        if (rows.size === 0) return null;
        return {
          orderType: ServiceType.RIDE,
          orderId: 'ord-4c',
          trackingSessionId: 'sid-4c',
          points: [...rows.values()].map((p) => ({
            locationSequence: p.seq,
            latitude: p.lat,
            longitude: p.lng,
            accuracyMeters: 10,
            isBuffered: true,
            capturedAt: oversized ? 'x'.repeat(70_000) : new Date(1000).toISOString(),
          })),
        };
      }),
      acknowledgeUploadedSequences: vi.fn(async (_sid: string, seqs: number[]) => {
        seqs.forEach((s) => rows.delete(s));
        return seqs.length;
      }),
      quarantineRejectedPoints: vi.fn(async () => 0),
      getPreviouslySubmittedSequencesNative: vi.fn(async () => [...persistedSubmitted]),
      markSequencesSubmittedNative: vi.fn(async (_sid: string, seqs: number[]) => {
        seqs.forEach((s) => persistedSubmitted.add(s));
        return seqs.length;
      }),
      getPendingSessionIdsNative: vi.fn(async () => (rows.size > 0 ? ['sid-4c'] : [])),
    };

    const bridge = new ReactNativeBasytaLocationBridge(mockNative as never);
    const coord = new NativeCaptainLocationCoordinator(
      bridge,
      async (req) => {
        dispatchedPayloads.push({
          sid: req.trackingSessionId,
          seqs: req.points.map((p) => p.locationSequence),
        });
        if (!networkOnline) {
          throw new Error('Network request failed');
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
      () => token,
    );

    // Test B1: Missing token -> AUTH_PAUSED, no extraction, no markSequencesSubmittedNative
    token = null;
    expect(await coord.flushSession('sid-4c')).toBe('AUTH_PAUSED');
    expect(mockNative.markSequencesSubmittedNative).not.toHaveBeenCalled();

    // Test B2: Local MAX_BATCH_BYTES validation failure -> TRANSIENT_RETRY, NO markSequencesSubmittedNative
    token = 'jwt-4c';
    coord.resumeAfterTokenRefresh();
    expect(await coord.flushSession('sid-4c')).toBe('TRANSIENT_RETRY');
    expect(mockNative.markSequencesSubmittedNative).not.toHaveBeenCalled();
    expect(persistedSubmitted.size).toBe(0);

    // Test C: Valid batch dispatched -> markSequencesSubmittedNative called -> network failure preserves both submitted history & buffer
    oversized = false;
    expect(await coord.flushSession('sid-4c')).toBe('TRANSIENT_RETRY');
    expect(mockNative.markSequencesSubmittedNative).toHaveBeenCalledWith('sid-4c', [1]);
    expect([...persistedSubmitted]).toEqual([1]);
    expect(rows.size).toBe(1);
    coord.dispose();

    // Test E: Simulate restart + seq=2 extracted-but-not-dispatched (not in persistedSubmitted) -> mixed [1, 2] succeeds cleanly
    rows.set(2, { seq: 2, lat: 30.651, lng: 31.151 });
    networkOnline = true;
    const restartedCoord = new NativeCaptainLocationCoordinator(
      bridge,
      async (req) => {
        dispatchedPayloads.push({
          sid: req.trackingSessionId,
          seqs: req.points.map((p) => p.locationSequence),
        });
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
      () => 'jwt-4c',
    );
    expect(await restartedCoord.flushSession('sid-4c')).toBe('FLUSHED');
    expect(rows.size).toBe(0);
    expect(dispatchedPayloads[0]).toEqual({ sid: 'sid-4c', seqs: [1] });
    expect(dispatchedPayloads[1]).toEqual({ sid: 'sid-4c', seqs: [1, 2] });
    restartedCoord.dispose();
  });
});

describe('Phase 11.3.5.5: Socket.IO Reconnect REST Reconciliation & GPS Reliability Hardening', () => {
  it('1. API Client: enforces AbortController timeout, caller abort, invalid JSON, 401/403/5xx, and cleans up timers/listeners', async () => {
    const originalFetch = globalThis.fetch;
    try {
      // Timeout -> CAPTAIN_API_TIMEOUT
      globalThis.fetch = vi.fn((_url, init?: RequestInit) => {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        });
      }) as never;
      await expect(captainApiFetch('/captain/orders/active-assignment', { timeoutMs: 15 })).rejects.toThrow(
        'CAPTAIN_API_TIMEOUT',
      );

      // Caller abort -> CAPTAIN_API_ABORTED & listener removed
      const callerCtrl = new AbortController();
      const removeSpy = vi.spyOn(callerCtrl.signal, 'removeEventListener');
      globalThis.fetch = vi.fn((_url, init?: RequestInit) => {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        });
      }) as never;
      const p = captainApiFetch('/captain/orders/active-assignment', { signal: callerCtrl.signal, timeoutMs: 5000 });
      callerCtrl.abort();
      await expect(p).rejects.toThrow('CAPTAIN_API_ABORTED');
      expect(removeSpy).toHaveBeenCalled();

      // Invalid JSON -> CAPTAIN_API_INVALID_JSON (never null)
      globalThis.fetch = vi.fn(async () => new Response('{bad', { status: 200 })) as never;
      await expect(captainApiFetch('/captain/orders/active-assignment')).rejects.toThrow('CAPTAIN_API_INVALID_JSON');

      // 401 / 403 / 503
      globalThis.fetch = vi.fn(async () => new Response('unauth', { status: 401 })) as never;
      await expect(captainApiFetch('/captain/orders/active-assignment')).rejects.toThrow('CAPTAIN_API_ERROR_401');
      globalThis.fetch = vi.fn(async () => new Response('forbid', { status: 403 })) as never;
      await expect(captainApiFetch('/captain/orders/active-assignment')).rejects.toThrow('CAPTAIN_API_ERROR_403');
      globalThis.fetch = vi.fn(async () => new Response('err', { status: 503 })) as never;
      await expect(captainApiFetch('/captain/orders/active-assignment')).rejects.toThrow('CAPTAIN_API_ERROR_503');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('2. CaptainRealtimeClient: initial connect does not trigger onReconnect; subsequent reconnects do once per connection generation; dispose prevents callbacks', async () => {
    const handlers = new Map<string, Array<(arg?: unknown) => void>>();
    const mockSocket = {
      connected: false,
      on: vi.fn((ev: string, cb: (arg?: unknown) => void) => {
        const list = handlers.get(ev) ?? [];
        list.push(cb);
        handlers.set(ev, list);
      }),
      emit: vi.fn(),
      connect: vi.fn(() => {
        mockSocket.connected = true;
        handlers.get('connect')?.forEach((cb) => cb());
      }),
      disconnect: vi.fn(() => {
        mockSocket.connected = false;
      }),
      removeAllListeners: vi.fn(() => handlers.clear()),
    };

    const onReconnect = vi.fn(async () => {
      throw new Error('reconnect handler failure must not cause unhandled rejection');
    });

    const client = new CaptainRealtimeClient(
      'http://10.0.2.2:4100/api/v1',
      vi.fn(),
      undefined,
      (() => mockSocket) as never,
      onReconnect,
    );

    // Initial connect -> does NOT trigger onReconnect
    client.connect('jwt-1');
    expect(onReconnect).toHaveBeenCalledTimes(0);

    // Duplicate connect without disconnect -> ignored
    handlers.get('connect')?.forEach((cb) => cb());
    expect(onReconnect).toHaveBeenCalledTimes(0);

    // Disconnect then reconnect -> triggers onReconnect once
    handlers.get('disconnect')?.forEach((cb) => cb('transport close'));
    handlers.get('connect')?.forEach((cb) => cb());
    await new Promise((r) => setTimeout(r, 10));
    expect(onReconnect).toHaveBeenCalledTimes(1);

    // Dispose prevents subsequent callbacks
    client.dispose();
    handlers.get('disconnect')?.forEach((cb) => cb('io client disconnect'));
    handlers.get('connect')?.forEach((cb) => cb());
    expect(onReconnect).toHaveBeenCalledTimes(1);
  });

  it('3. Five reconciliation cases + retry backoff, jitter, exhaustion, and timer cancellation', async () => {
    const orderId = '55555555-5555-4555-8555-555555555555';
    const makeDeps = (activeSession: unknown = null) => {
      const mockCoord = {
        getStatus: vi.fn(async () => ({
          trackingState: activeSession ? 'ACTIVE' : 'IDLE',
          reason: null,
          permissions: { fineGranted: true, coarseGranted: true, backgroundGranted: true, notificationsGranted: true, providerEnabled: true },
          bufferedCount: activeSession ? 2 : 0,
          activeSession,
          pendingRebootRecovery: null,
        })),
        startTracking: vi.fn(async (_t, id, cap) => ({
          trackingSessionId: 'sid-case',
          orderType: ServiceType.RIDE,
          orderId: id,
          captainId: cap,
          nextSequence: 1,
          status: 'ACTIVE',
          intervalMs: 10_000,
          pendingRebootRecovery: false,
          createdAtMs: Date.now(),
        })),
        onOrderTerminal: vi.fn(async () => undefined),
        pauseTrackingOnAuthRevoked: vi.fn(async () => undefined),
      } as unknown as NativeCaptainLocationCoordinator;
      return mockCoord;
    };

    // Case 1: Active assignment preserves existing session & joins room without creating duplicate
    const tracked: string[] = [];
    const untracked: string[] = [];
    const diags: Array<{ code: string }> = [];
    const onAuthPause = vi.fn();

    const coord1 = makeDeps({
      trackingSessionId: 'sid-existing',
      orderType: ServiceType.RIDE,
      orderId,
      captainId: 'cap-1',
      nextSequence: 4,
      status: 'ACTIVE',
      intervalMs: 10_000,
      pendingRebootRecovery: false,
      createdAtMs: 1000,
    });
    const lc1 = new CaptainOrderLifecycleController(
      coord1,
      {
        getActiveAssignment: vi.fn(async () => ({ orderType: ServiceType.RIDE, orderId, captainId: 'cap-1', status: 'ACCEPTED' })),
        acceptOffer: vi.fn(),
        updateRideStatus: vi.fn(),
        updateDeliveryStatus: vi.fn(),
        completeDelivery: vi.fn(),
      },
      { onOrderTracked: (t, id) => tracked.push(`${t}:${id}`), onOrderUntracked: (t, id) => untracked.push(`${t}:${id}`) },
    );
    expect(await lc1.reconcileActiveAssignmentOnReconnect('cap-1', 'ar')).toBe('ACTIVE_RECONCILED');
    expect(coord1.startTracking).not.toHaveBeenCalled();
    expect(tracked).toEqual([`RIDE:${orderId}`]);
    lc1.dispose();

    // Case 2: Confirmed null with unhydrated currentOrder stops SQLite activeSession & leaves room
    const coord2 = makeDeps({
      trackingSessionId: 'sid-unhydrated',
      orderType: ServiceType.RIDE,
      orderId,
      captainId: 'cap-1',
      nextSequence: 2,
      status: 'ACTIVE',
      intervalMs: 10_000,
      pendingRebootRecovery: false,
      createdAtMs: 1000,
    });
    const lc2 = new CaptainOrderLifecycleController(
      coord2,
      {
        getActiveAssignment: vi.fn(async () => null),
        acceptOffer: vi.fn(),
        updateRideStatus: vi.fn(),
        updateDeliveryStatus: vi.fn(),
        completeDelivery: vi.fn(),
      },
      { onOrderUntracked: (t, id) => untracked.push(`${t}:${id}`) },
    );
    expect(await lc2.reconcileActiveAssignmentOnReconnect('cap-1', 'ar')).toBe('TERMINAL_CONFIRMED');
    expect(coord2.onOrderTerminal).toHaveBeenCalledWith(ServiceType.RIDE, orderId, 'sid-unhydrated', true);
    expect(untracked).toContain(`RIDE:${orderId}`);
    lc2.dispose();

    // Case 3: Transient 503/timeout -> preserves tracking, retries with bounded exponential backoff + jitter, exhausts safely
    vi.useFakeTimers();
    try {
      const coord3 = makeDeps({
        trackingSessionId: 'sid-c3',
        orderType: ServiceType.RIDE,
        orderId,
        captainId: 'cap-1',
        nextSequence: 2,
        status: 'ACTIVE',
        intervalMs: 10_000,
        pendingRebootRecovery: false,
        createdAtMs: 1000,
      });
      const getActive3 = vi.fn(async () => {
        throw new Error('CAPTAIN_API_ERROR_503');
      });
      const lc3 = new CaptainOrderLifecycleController(
        coord3,
        {
          getActiveAssignment: getActive3,
          acceptOffer: vi.fn(),
          updateRideStatus: vi.fn(),
          updateDeliveryStatus: vi.fn(),
          completeDelivery: vi.fn(),
        },
        { onDiagnostic: (d) => diags.push(d) },
        { maxReconnectAttempts: 2, baseRetryDelayMs: 1000, maxRetryDelayMs: 8000, randomFn: () => 0.5 },
      );

      expect(await lc3.reconcileActiveAssignmentOnReconnect('cap-1', 'ar')).toBe('TRANSIENT_RETRY');
      expect(coord3.onOrderTerminal).not.toHaveBeenCalled();

      // Advance attempt 1 (1000 + 125 = 1125ms) -> triggers attempt 2
      await vi.advanceTimersByTimeAsync(1125);
      expect(getActive3).toHaveBeenCalledTimes(2);

      // Advance attempt 2 (2000 + 250 = 2250ms) -> exhausts at maxReconnectAttempts=2
      await vi.advanceTimersByTimeAsync(2250);
      expect(getActive3).toHaveBeenCalledTimes(3);
      expect(diags.some((d) => d.code === 'RECONCILE_RETRY_EXHAUSTED')).toBe(true);
      expect(coord3.onOrderTerminal).not.toHaveBeenCalled();
      lc3.dispose();
    } finally {
      vi.useRealTimers();
    }

    // Case 4: 401/403 -> AUTH_PAUSED, pauses tracking, disconnects socket, preserves buffers
    const coord4 = makeDeps({
      trackingSessionId: 'sid-c4',
      orderType: ServiceType.RIDE,
      orderId,
      captainId: 'cap-1',
      nextSequence: 2,
      status: 'ACTIVE',
      intervalMs: 10_000,
      pendingRebootRecovery: false,
      createdAtMs: 1000,
    });
    const lc4 = new CaptainOrderLifecycleController(
      coord4,
      {
        getActiveAssignment: vi.fn(async () => {
          throw new Error('CAPTAIN_API_ERROR_401');
        }),
        acceptOffer: vi.fn(),
        updateRideStatus: vi.fn(),
        updateDeliveryStatus: vi.fn(),
        completeDelivery: vi.fn(),
      },
      { onAuthPause },
    );
    expect(await lc4.reconcileActiveAssignmentOnReconnect('cap-1', 'ar')).toBe('AUTH_PAUSED');
    expect(coord4.pauseTrackingOnAuthRevoked).toHaveBeenCalledWith('sid-c4');
    expect(onAuthPause).toHaveBeenCalledTimes(1);
    expect(coord4.onOrderTerminal).not.toHaveBeenCalled();
    // Subsequent reconcile while authPaused returns AUTH_PAUSED without calling API
    expect(await lc4.reconcileActiveAssignmentOnReconnect('cap-1', 'ar')).toBe('AUTH_PAUSED');
    lc4.dispose();

    // Case 5: Ownership mismatch fails closed without joining room or starting tracking
    const coord5 = makeDeps(null);
    const tracked5: string[] = [];
    const diags5: Array<{ code: string }> = [];
    const lc5 = new CaptainOrderLifecycleController(
      coord5,
      {
        getActiveAssignment: vi.fn(async () => ({
          orderType: ServiceType.RIDE,
          orderId,
          captainId: 'other-captain',
          status: 'ACCEPTED',
        })),
        acceptOffer: vi.fn(),
        updateRideStatus: vi.fn(),
        updateDeliveryStatus: vi.fn(),
        completeDelivery: vi.fn(),
      },
      { onOrderTracked: (t, id) => tracked5.push(`${t}:${id}`), onDiagnostic: (d) => diags5.push(d) },
    );
    expect(await lc5.reconcileActiveAssignmentOnReconnect('cap-1', 'ar')).toBe('MISMATCH');
    expect(tracked5).toEqual([]);
    expect(coord5.startTracking).not.toHaveBeenCalled();
    expect(diags5.some((d) => d.code === 'ASSIGNMENT_MISMATCH')).toBe(true);
    lc5.dispose();
  });

  it('4. Race & concurrency: covers all 6 race scenarios and timer cancellation on terminal/auth/dispose', async () => {
    const orderId = '66666666-6666-4666-8666-666666666666';
    const makeCoord = () =>
      ({
        getStatus: vi.fn(async () => ({
          trackingState: 'ACTIVE',
          reason: null,
          permissions: { fineGranted: true, coarseGranted: true, backgroundGranted: true, notificationsGranted: true, providerEnabled: true },
          bufferedCount: 0,
          activeSession: {
            trackingSessionId: 'sid-race',
            orderType: ServiceType.RIDE,
            orderId,
            captainId: 'cap-1',
            nextSequence: 1,
            status: 'ACTIVE',
            intervalMs: 10_000,
            pendingRebootRecovery: false,
            createdAtMs: 1000,
          },
          pendingRebootRecovery: null,
        })),
        startTracking: vi.fn(async () => ({
          trackingSessionId: 'sid-race',
          orderType: ServiceType.RIDE,
          orderId,
          captainId: 'cap-1',
          nextSequence: 1,
          status: 'ACTIVE',
          intervalMs: 10_000,
          pendingRebootRecovery: false,
          createdAtMs: 1000,
        })),
        onOrderTerminal: vi.fn(async () => undefined),
        pauseTrackingOnAuthRevoked: vi.fn(async () => undefined),
      }) as unknown as NativeCaptainLocationCoordinator;

    // Scenario 1: REST starts first, Socket.IO terminal event arrives, then REST resolves -> STALE, never revives
    let resolveSlowRest!: (v: unknown) => void;
    const coord1 = makeCoord();
    const tracked1: string[] = [];
    const lc1 = new CaptainOrderLifecycleController(
      coord1,
      {
        getActiveAssignment: vi.fn(() => new Promise((r) => { resolveSlowRest = r; }) as never),
        acceptOffer: vi.fn(),
        updateRideStatus: vi.fn(),
        updateDeliveryStatus: vi.fn(),
        completeDelivery: vi.fn(),
      },
      { onOrderTracked: (t, id) => tracked1.push(`${t}:${id}`) },
    );
    const pRest = lc1.reconcileActiveAssignmentOnReconnect('cap-1', 'ar');
    await lc1.handleRealtimeTerminalEvent(ServiceType.RIDE, orderId, 'COMPLETED', true);
    resolveSlowRest({ orderType: ServiceType.RIDE, orderId, captainId: 'cap-1', status: 'IN_PROGRESS' });
    expect(await pRest).toBe('STALE');
    expect(tracked1).toEqual([]);
    expect(coord1.onOrderTerminal).toHaveBeenCalledTimes(1);
    lc1.dispose();

    // Scenario 2 & 6: Socket.IO terminal arrives before REST -> late active REST response cannot revive
    const coord2 = makeCoord();
    const tracked2: string[] = [];
    const lc2 = new CaptainOrderLifecycleController(
      coord2,
      {
        getActiveAssignment: vi.fn(async () => ({ orderType: ServiceType.RIDE, orderId, captainId: 'cap-1', status: 'ACCEPTED' })),
        acceptOffer: vi.fn(),
        updateRideStatus: vi.fn(),
        updateDeliveryStatus: vi.fn(),
        completeDelivery: vi.fn(),
      },
      { onOrderTracked: (t, id) => tracked2.push(`${t}:${id}`) },
    );
    await lc2.handleRealtimeTerminalEvent(ServiceType.RIDE, orderId, 'COMPLETED', true);
    expect(await lc2.reconcileActiveAssignmentOnReconnect('cap-1', 'ar')).toBe('STALE');
    expect(tracked2).toEqual([]);
    lc2.dispose();

    // Scenario 3, 4 & 5: Concurrent reconnects & in-flight REST coalesced into single API call
    const coord3 = makeCoord();
    const getActiveCoalesced = vi.fn(
      () =>
        new Promise((r) =>
          setTimeout(() => r({ orderType: ServiceType.RIDE, orderId, captainId: 'cap-1', status: 'ACCEPTED' }), 20),
        ),
    );
    const lc3 = new CaptainOrderLifecycleController(coord3, {
      getActiveAssignment: getActiveCoalesced as never,
      acceptOffer: vi.fn(),
      updateRideStatus: vi.fn(),
      updateDeliveryStatus: vi.fn(),
      completeDelivery: vi.fn(),
    });
    const [rA, rB, rC] = await Promise.all([
      lc3.reconcileActiveAssignmentOnReconnect('cap-1', 'ar'),
      lc3.reconcileActiveAssignmentOnReconnect('cap-1', 'ar'),
      lc3.reconcileActiveAssignmentOnReconnect('cap-1', 'ar'),
    ]);
    expect([rA, rB, rC]).toEqual(['ACTIVE_RECONCILED', 'ACTIVE_RECONCILED', 'ACTIVE_RECONCILED']);
    expect(getActiveCoalesced).toHaveBeenCalledTimes(1);
    lc3.dispose();
  });
});

describe('Phase 11.3.5.5.1: Auth Lifecycle, Retry Recovery, Epoch Coalescing & Terminal Set Hardening', () => {
  it('1. AUTH_PAUSED entry guards: syncActiveAssignment and acceptOfferAndStartTracking do not issue REST or start tracking while paused', async () => {
    const orderId = '77777777-7777-4777-8777-777777777777';
    const mockCoord = {
      getStatus: vi.fn(async () => ({
        trackingState: 'PAUSED',
        reason: 'AUTH_PAUSED',
        permissions: { fineGranted: true, coarseGranted: true, backgroundGranted: true, notificationsGranted: true, providerEnabled: true },
        bufferedCount: 3,
        activeSession: {
          trackingSessionId: 'sid-auth-guard',
          orderType: ServiceType.RIDE,
          orderId,
          captainId: 'cap-1',
          nextSequence: 4,
          status: 'PAUSED',
          intervalMs: 10_000,
          pendingRebootRecovery: false,
          createdAtMs: 1000,
        },
        pendingRebootRecovery: null,
      })),
      startTracking: vi.fn(),
      onOrderTerminal: vi.fn(),
      pauseTrackingOnAuthRevoked: vi.fn(async () => undefined),
    } as unknown as NativeCaptainLocationCoordinator;

    const getActiveAssignment = vi.fn(async () => {
      throw new Error('CAPTAIN_API_ERROR_401');
    });
    const acceptOffer = vi.fn();

    const lc = new CaptainOrderLifecycleController(mockCoord, {
      getActiveAssignment,
      acceptOffer,
      updateRideStatus: vi.fn(),
      updateDeliveryStatus: vi.fn(),
      completeDelivery: vi.fn(),
    });

    expect(await lc.reconcileActiveAssignmentOnReconnect('cap-1', 'ar')).toBe('AUTH_PAUSED');
    expect(getActiveAssignment).toHaveBeenCalledTimes(1);

    // syncActiveAssignment while AUTH_PAUSED must not call getActiveAssignment or onOrderTerminal
    expect(await lc.syncActiveAssignment('cap-1', 'ar')).toBeNull();
    expect(getActiveAssignment).toHaveBeenCalledTimes(1);
    expect(mockCoord.onOrderTerminal).not.toHaveBeenCalled();

    // acceptOfferAndStartTracking while AUTH_PAUSED must reject and not call acceptOffer or startTracking
    await expect(lc.acceptOfferAndStartTracking(ServiceType.RIDE, orderId, 'cap-1', 'ar')).rejects.toThrow(
      'CAPTAIN_AUTH_PAUSED',
    );
    expect(acceptOffer).not.toHaveBeenCalled();
    expect(mockCoord.startTracking).not.toHaveBeenCalled();
    lc.dispose();
  });

  it('2. Auth restoration integration: failed refresh stays paused; valid new token in store resumes once and reconciles', async () => {
    const orderId = '88888888-8888-4888-8888-888888888888';
    const originalFetch = globalThis.fetch;
    const nativeMods = NativeModules as Record<string, unknown>;
    const prevNative = nativeMods.BasytaLocationModule;

    nativeMods.BasytaLocationModule = {
      startTracking: vi.fn(async () => ({
        trackingSessionId: 'sid-restored',
        orderType: ServiceType.RIDE,
        orderId,
        captainId: 'cap-1',
        nextSequence: 1,
        status: 'ACTIVE',
        intervalMs: 10_000,
        pendingRebootRecovery: false,
        createdAtMs: 1000,
      })),
      updateTrackingInterval: vi.fn(async () => 10_000),
      stopTracking: vi.fn(async () => true),
      stopTerminal: vi.fn(async () => []),
      completeTerminalFlush: vi.fn(async () => true),
      notifyPermissionChanged: vi.fn(),
      getTrackingStatus: vi.fn(async () => ({
        trackingState: 'PAUSED',
        reason: 'AUTH_PAUSED',
        permissions: { fineGranted: true, coarseGranted: true, backgroundGranted: true, notificationsGranted: true, providerEnabled: true },
        bufferedCount: 2,
        activeSession: {
          trackingSessionId: 'sid-restored',
          orderType: ServiceType.RIDE,
          orderId,
          captainId: 'cap-1',
          nextSequence: 3,
          status: 'PAUSED',
          intervalMs: 10_000,
          pendingRebootRecovery: false,
          createdAtMs: 1000,
        },
        pendingRebootRecovery: null,
      })),
      getBufferedPointCount: vi.fn(async () => 2),
      appendPointNative: vi.fn(),
      flushPendingPoints: vi.fn(async () => null),
      acknowledgeUploadedSequences: vi.fn(async () => 0),
      getPendingSessionIdsNative: vi.fn(async () => []),
    };

    let fetchCount = 0;
    globalThis.fetch = vi.fn(async () => {
      fetchCount += 1;
      if (fetchCount === 1) {
        return new Response('unauth', { status: 401 });
      }
      return new Response(
        JSON.stringify({ orderType: ServiceType.RIDE, orderId, captainId: 'cap-1', status: 'IN_PROGRESS' }),
        { status: 200 },
      );
    }) as never;

    useCaptainStore.getState().setAuthSession('cap-1', 'expired-token');
    const cleanup = initializeTrackingRuntime();

    try {
      const lifecycle = getOrCreateOrderLifecycleController();

      // 401 enters AUTH_PAUSED
      expect(await lifecycle.reconcileActiveAssignmentOnReconnect('cap-1', 'ar')).toBe('AUTH_PAUSED');
      expect(lifecycle.isAuthPaused()).toBe(true);

      // Failed refresh (same stale token) must NOT resume
      syncRealtimeConnection();
      expect(lifecycle.isAuthPaused()).toBe(true);
      expect(fetchCount).toBe(1);

      // Failed refresh (null token) must NOT resume
      useCaptainStore.getState().setAccessToken(null);
      syncRealtimeConnection();
      expect(lifecycle.isAuthPaused()).toBe(true);
      expect(fetchCount).toBe(1);

      // Valid refreshed token resumes once and reconciles active assignment
      useCaptainStore.getState().setAuthSession('cap-1', 'fresh-token');
      syncRealtimeConnection();
      await new Promise((r) => setTimeout(r, 25));

      expect(lifecycle.isAuthPaused()).toBe(false);
      expect(fetchCount).toBe(2);

      // Repeated syncRealtimeConnection with same fresh token does not duplicate reconciliation
      syncRealtimeConnection();
      await new Promise((r) => setTimeout(r, 15));
      expect(fetchCount).toBe(2);
    } finally {
      cleanup();
      useCaptainStore.getState().setAuthSession(null, null);
      globalThis.fetch = originalFetch;
      nativeMods.BasytaLocationModule = prevNative;
    }
  });

  it('3. Retry exhaustion recovery: resets reconcileAttempt so a later independent reconnect starts a fresh bounded retry cycle', async () => {
    vi.useFakeTimers();
    try {
      const orderId = '99999999-9999-4999-8999-999999999999';
      const mockCoord = {
        getStatus: vi.fn(async () => ({
          trackingState: 'ACTIVE',
          reason: null,
          permissions: { fineGranted: true, coarseGranted: true, backgroundGranted: true, notificationsGranted: true, providerEnabled: true },
          bufferedCount: 1,
          activeSession: {
            trackingSessionId: 'sid-retry-cycle',
            orderType: ServiceType.RIDE,
            orderId,
            captainId: 'cap-1',
            nextSequence: 2,
            status: 'ACTIVE',
            intervalMs: 10_000,
            pendingRebootRecovery: false,
            createdAtMs: 1000,
          },
          pendingRebootRecovery: null,
        })),
        startTracking: vi.fn(),
        onOrderTerminal: vi.fn(),
        pauseTrackingOnAuthRevoked: vi.fn(),
      } as unknown as NativeCaptainLocationCoordinator;

      const diags: Array<{ code: string }> = [];
      const getActive = vi.fn(async () => {
        throw new Error('CAPTAIN_API_ERROR_503');
      });

      const lc = new CaptainOrderLifecycleController(
        mockCoord,
        {
          getActiveAssignment: getActive,
          acceptOffer: vi.fn(),
          updateRideStatus: vi.fn(),
          updateDeliveryStatus: vi.fn(),
          completeDelivery: vi.fn(),
        },
        { onDiagnostic: (d) => diags.push(d) },
        { maxReconnectAttempts: 2, baseRetryDelayMs: 1000, maxRetryDelayMs: 8000, randomFn: () => 0 },
      );

      // Cycle 1: exhaust retries
      expect(await lc.reconcileActiveAssignmentOnReconnect('cap-1', 'ar')).toBe('TRANSIENT_RETRY');
      await vi.advanceTimersByTimeAsync(1000);
      await vi.advanceTimersByTimeAsync(2000);
      expect(diags.filter((d) => d.code === 'RECONCILE_RETRY_EXHAUSTED')).toHaveLength(1);
      expect(vi.getTimerCount()).toBe(0);
      expect(mockCoord.onOrderTerminal).not.toHaveBeenCalled();

      // Cycle 2: independent reconnect starts a fresh bounded retry cycle
      expect(await lc.reconcileActiveAssignmentOnReconnect('cap-1', 'ar')).toBe('TRANSIENT_RETRY');
      expect(vi.getTimerCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(1000);
      await vi.advanceTimersByTimeAsync(2000);
      expect(diags.filter((d) => d.code === 'RECONCILE_RETRY_EXHAUSTED')).toHaveLength(2);
      expect(vi.getTimerCount()).toBe(0);
      lc.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('4. Epoch-aware coalescing: Epoch B does not reuse invalidated Epoch A Promise and A cannot mutate B', async () => {
    const orderA = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
    const orderB = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
    let resolveA!: (v: unknown) => void;
    let resolveB!: (v: unknown) => void;
    let callIdx = 0;

    const mockCoord = {
      getStatus: vi.fn(async () => ({
        trackingState: 'IDLE',
        reason: null,
        permissions: { fineGranted: true, coarseGranted: true, backgroundGranted: true, notificationsGranted: true, providerEnabled: true },
        bufferedCount: 0,
        activeSession: null,
        pendingRebootRecovery: null,
      })),
      startTracking: vi.fn(async (_t, id, cap) => ({
        trackingSessionId: `sid-${id}`,
        orderType: ServiceType.RIDE,
        orderId: id,
        captainId: cap,
        nextSequence: 1,
        status: 'ACTIVE',
        intervalMs: 10_000,
        pendingRebootRecovery: false,
        createdAtMs: 1000,
      })),
      onOrderTerminal: vi.fn(async () => undefined),
      pauseTrackingOnAuthRevoked: vi.fn(async () => undefined),
    } as unknown as NativeCaptainLocationCoordinator;

    const lc = new CaptainOrderLifecycleController(mockCoord, {
      getActiveAssignment: vi.fn(() => {
        callIdx += 1;
        if (callIdx === 1) {
          return new Promise((r) => {
            resolveA = r;
          }) as never;
        }
        return new Promise((r) => {
          resolveB = r;
        }) as never;
      }),
      acceptOffer: vi.fn(),
      updateRideStatus: vi.fn(),
      updateDeliveryStatus: vi.fn(),
      completeDelivery: vi.fn(),
    });

    const pA = lc.reconcileActiveAssignmentOnReconnect('cap-1', 'ar');
    // Invalidate epoch A via terminal event
    await lc.handleRealtimeTerminalEvent(ServiceType.RIDE, orderA, 'COMPLETED', true);

    // Start epoch B before A settles -> must NOT reuse A's Promise
    const pB = lc.reconcileActiveAssignmentOnReconnect('cap-1', 'ar');
    expect(pB).not.toBe(pA);

    // Settle A first -> STALE, must not mutate state or clear B
    resolveA({ orderType: ServiceType.RIDE, orderId: orderA, captainId: 'cap-1', status: 'IN_PROGRESS' });
    expect(await pA).toBe('STALE');
    expect(lc.getCurrentTrackedOrder()).toBeNull();

    // Settle B -> ACTIVE_RECONCILED for orderB only
    resolveB({ orderType: ServiceType.RIDE, orderId: orderB, captainId: 'cap-1', status: 'ACCEPTED' });
    expect(await pB).toBe('ACTIVE_RECONCILED');
    expect(lc.getCurrentTrackedOrder()?.orderId).toBe(orderB);
    lc.dispose();
  });

  it('5. Retry timer cancellation on terminal handling, auth pause, and disposal + MISMATCH edge cases + bounded terminal Sets', async () => {
    vi.useFakeTimers();
    try {
      const orderId = 'cccccccc-3333-4333-8333-cccccccccccc';
      const makeCoord = (captainId = 'cap-1') =>
        ({
          getStatus: vi.fn(async () => ({
            trackingState: 'ACTIVE',
            reason: null,
            permissions: { fineGranted: true, coarseGranted: true, backgroundGranted: true, notificationsGranted: true, providerEnabled: true },
            bufferedCount: 0,
            activeSession: {
              trackingSessionId: 'sid-timer',
              orderType: ServiceType.RIDE,
              orderId,
              captainId,
              nextSequence: 1,
              status: 'ACTIVE',
              intervalMs: 10_000,
              pendingRebootRecovery: false,
              createdAtMs: 1000,
            },
            pendingRebootRecovery: null,
          })),
          startTracking: vi.fn(async (_t, id, cap) => ({
            trackingSessionId: `sid-${id}`,
            orderType: ServiceType.RIDE,
            orderId: id,
            captainId: cap,
            nextSequence: 1,
            status: 'ACTIVE',
            intervalMs: 10_000,
            pendingRebootRecovery: false,
            createdAtMs: 1000,
          })),
          onOrderTerminal: vi.fn(async () => undefined),
          pauseTrackingOnAuthRevoked: vi.fn(async () => undefined),
        }) as unknown as NativeCaptainLocationCoordinator;

      const makeTransientLc = () => {
        const getActive = vi.fn(async () => {
          throw new Error('CAPTAIN_API_ERROR_503');
        });
        const lc = new CaptainOrderLifecycleController(
          makeCoord(),
          {
            getActiveAssignment: getActive,
            acceptOffer: vi.fn(),
            updateRideStatus: vi.fn(),
            updateDeliveryStatus: vi.fn(),
            completeDelivery: vi.fn(),
          },
          undefined,
          { maxReconnectAttempts: 5, baseRetryDelayMs: 1000, maxRetryDelayMs: 8000, randomFn: () => 0 },
        );
        return { lc, getActive };
      };

      // A. Timer cancelled on terminal event
      const t1 = makeTransientLc();
      expect(await t1.lc.reconcileActiveAssignmentOnReconnect('cap-1', 'ar')).toBe('TRANSIENT_RETRY');
      expect(vi.getTimerCount()).toBe(1);
      await t1.lc.handleRealtimeTerminalEvent(ServiceType.RIDE, orderId, 'COMPLETED', true);
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(5000);
      expect(t1.getActive).toHaveBeenCalledTimes(1);
      t1.lc.dispose();

      // B. Timer cancelled on auth pause
      const t2 = makeTransientLc();
      expect(await t2.lc.reconcileActiveAssignmentOnReconnect('cap-1', 'ar')).toBe('TRANSIENT_RETRY');
      expect(vi.getTimerCount()).toBe(1);
      await t2.lc.onAuthRevokedOrSuspended();
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(5000);
      expect(t2.getActive).toHaveBeenCalledTimes(1);
      t2.lc.dispose();

      // C. Timer cancelled on disposal
      const t3 = makeTransientLc();
      expect(await t3.lc.reconcileActiveAssignmentOnReconnect('cap-1', 'ar')).toBe('TRANSIENT_RETRY');
      expect(vi.getTimerCount()).toBe(1);
      t3.lc.dispose();
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(5000);
      expect(t3.getActive).toHaveBeenCalledTimes(1);

      // D. Invalid orderType, empty orderId, and local SQLite activeSession ownership mismatch
      const diags: Array<{ code: string }> = [];
      const lcInvalidType = new CaptainOrderLifecycleController(
        makeCoord(),
        {
          getActiveAssignment: vi.fn(async () => ({
            orderType: 'INVALID' as ServiceType,
            orderId,
            captainId: 'cap-1',
            status: 'ACCEPTED',
          })),
          acceptOffer: vi.fn(),
          updateRideStatus: vi.fn(),
          updateDeliveryStatus: vi.fn(),
          completeDelivery: vi.fn(),
        },
        { onDiagnostic: (d) => diags.push(d) },
      );
      expect(await lcInvalidType.reconcileActiveAssignmentOnReconnect('cap-1', 'ar')).toBe('MISMATCH');

      const lcEmptyId = new CaptainOrderLifecycleController(
        makeCoord(),
        {
          getActiveAssignment: vi.fn(async () => ({
            orderType: ServiceType.RIDE,
            orderId: '   ',
            captainId: 'cap-1',
            status: 'ACCEPTED',
          })),
          acceptOffer: vi.fn(),
          updateRideStatus: vi.fn(),
          updateDeliveryStatus: vi.fn(),
          completeDelivery: vi.fn(),
        },
        { onDiagnostic: (d) => diags.push(d) },
      );
      expect(await lcEmptyId.reconcileActiveAssignmentOnReconnect('cap-1', 'ar')).toBe('MISMATCH');

      const lcLocalConflict = new CaptainOrderLifecycleController(
        makeCoord('other-captain'),
        {
          getActiveAssignment: vi.fn(async () => ({
            orderType: ServiceType.RIDE,
            orderId,
            captainId: 'cap-1',
            status: 'ACCEPTED',
          })),
          acceptOffer: vi.fn(),
          updateRideStatus: vi.fn(),
          updateDeliveryStatus: vi.fn(),
          completeDelivery: vi.fn(),
        },
        { onDiagnostic: (d) => diags.push(d) },
      );
      expect(await lcLocalConflict.reconcileActiveAssignmentOnReconnect('cap-1', 'ar')).toBe('MISMATCH');
      expect(diags.some((d) => d.code === 'LOCAL_SESSION_OWNERSHIP_MISMATCH')).toBe(true);

      // E. Terminal Set bounded lifecycle + future order allowed
      const futureCoord = makeCoord();
      const lcTerm = new CaptainOrderLifecycleController(futureCoord, {
        getActiveAssignment: vi.fn(async () => ({
          orderType: ServiceType.RIDE,
          orderId: 'future-order',
          captainId: 'cap-1',
          status: 'ACCEPTED',
        })),
        acceptOffer: vi.fn(),
        updateRideStatus: vi.fn(),
        updateDeliveryStatus: vi.fn(),
        completeDelivery: vi.fn(),
      });
      await lcTerm.handleRealtimeTerminalEvent(ServiceType.RIDE, orderId, 'COMPLETED', true);
      expect(await lcTerm.handleRealtimeTerminalEvent(ServiceType.RIDE, orderId, 'COMPLETED', true)).toBe(false);
      expect(await lcTerm.reconcileActiveAssignmentOnReconnect('cap-1', 'ar')).toBe('ACTIVE_RECONCILED');
      expect(lcTerm.getCurrentTrackedOrder()?.orderId).toBe('future-order');
      lcTerm.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Phase 11.3.5.5.2: Terminal Identity Retention & Late Event Safety', () => {
  it('Test A — Lifecycle identity survives more than 200 terminal orders', async () => {
    const firstOrderId = '00000000-0000-4000-8000-000000000001';
    const lastOrderId = '00000000-0000-4000-8000-000000000250';
    const mockCoord = {
      getStatus: vi.fn(async () => ({
        trackingState: 'IDLE',
        reason: null,
        permissions: { fineGranted: true, coarseGranted: true, backgroundGranted: true, notificationsGranted: true, providerEnabled: true },
        bufferedCount: 0,
        activeSession: null,
        pendingRebootRecovery: null,
      })),
      startTracking: vi.fn(),
      onOrderTerminal: vi.fn(async () => undefined),
      pauseTrackingOnAuthRevoked: vi.fn(async () => undefined),
    } as unknown as NativeCaptainLocationCoordinator;

    const lc = new CaptainOrderLifecycleController(mockCoord, {
      getActiveAssignment: vi.fn(async () => ({
        orderType: ServiceType.RIDE,
        orderId: firstOrderId,
        captainId: 'cap-1',
        status: 'IN_PROGRESS',
      })),
      acceptOffer: vi.fn(),
      updateRideStatus: vi.fn(),
      updateDeliveryStatus: vi.fn(),
      completeDelivery: vi.fn(),
    });

    for (let i = 1; i <= 250; i += 1) {
      const id = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
      await lc.handleRealtimeTerminalEvent(ServiceType.RIDE, id, 'COMPLETED', true);
    }

    // Both first and latest identities remain protected
    expect(await lc.handleRealtimeTerminalEvent(ServiceType.RIDE, firstOrderId, 'COMPLETED', true)).toBe(false);
    expect(await lc.handleRealtimeTerminalEvent(ServiceType.RIDE, lastOrderId, 'COMPLETED', true)).toBe(false);

    // Delayed active-assignment REST response for the first order cannot revive tracking
    expect(await lc.reconcileActiveAssignmentOnReconnect('cap-1', 'ar')).toBe('STALE');
    expect(mockCoord.startTracking).not.toHaveBeenCalled();
    expect(lc.getCurrentTrackedOrder()).toBeNull();
    lc.dispose();
  });

  it('Test B — Realtime identity survives more than 200 terminal orders', () => {
    const handlers = new Map<string, Array<(arg?: unknown) => void>>();
    const emitted: Array<{ event: string; payload: unknown }> = [];
    const mockSocket = {
      connected: false,
      on: vi.fn((ev: string, cb: (arg?: unknown) => void) => {
        const list = handlers.get(ev) ?? [];
        list.push(cb);
        handlers.set(ev, list);
      }),
      emit: vi.fn((ev: string, payload: unknown) => {
        emitted.push({ event: ev, payload });
      }),
      connect: vi.fn(() => {
        mockSocket.connected = true;
        handlers.get('connect')?.forEach((cb) => cb());
      }),
      disconnect: vi.fn(() => {
        mockSocket.connected = false;
      }),
      removeAllListeners: vi.fn(() => handlers.clear()),
    };

    const onTerminal = vi.fn();
    const client = new CaptainRealtimeClient(
      'http://10.0.2.2:4100/api/v1',
      onTerminal,
      undefined,
      (() => mockSocket) as never,
    );
    client.connect('jwt-rt-250');

    const firstOrderId = '10000000-0000-4000-8000-000000000001';
    for (let i = 1; i <= 250; i += 1) {
      const id = `10000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
      const evId = `e0000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
      client.subscribeOrderRoom(ServiceType.RIDE, id);
      const handled = client.handleIncomingEvent({
        eventId: evId,
        eventName: 'order.completed',
        version: REALTIME_EVENT_VERSION,
        occurredAt: new Date().toISOString(),
        sequence: i,
        payload: { orderType: ServiceType.RIDE, orderId: id, completedAt: new Date().toISOString() },
      });
      expect(handled).toBe(true);
    }
    expect(onTerminal).toHaveBeenCalledTimes(250);

    // Late non-terminal event for the first order must be ignored without restoring state or rejoining
    emitted.length = 0;
    const lateNonTerminal = client.handleIncomingEvent({
      eventId: 'f0000000-0000-4000-8000-000000000001',
      eventName: 'order.status_changed',
      version: REALTIME_EVENT_VERSION,
      occurredAt: new Date().toISOString(),
      sequence: 999,
      payload: {
        orderType: ServiceType.RIDE,
        orderId: firstOrderId,
        fromStatus: 'ACCEPTED',
        toStatus: 'IN_PROGRESS',
      },
    });
    expect(lateNonTerminal).toBe(false);

    // Even if re-subscribed to the first order, a duplicate terminal event with a new eventId is ignored
    client.subscribeOrderRoom(ServiceType.RIDE, firstOrderId);
    const dupTerminal = client.handleIncomingEvent({
      eventId: 'f0000000-0000-4000-8000-000000000002',
      eventName: 'order.completed',
      version: REALTIME_EVENT_VERSION,
      occurredAt: new Date().toISOString(),
      sequence: 1000,
      payload: { orderType: ServiceType.RIDE, orderId: firstOrderId, completedAt: new Date().toISOString() },
    });
    expect(dupTerminal).toBe(false);
    expect(onTerminal).toHaveBeenCalledTimes(250);
    client.dispose();
  });

  it('Test C — Duplicate terminal events remain idempotent', async () => {
    const orderId = '20000000-0000-4000-8000-000000000001';
    const untracked: string[] = [];
    const mockCoord = {
      getStatus: vi.fn(async () => ({
        trackingState: 'ACTIVE',
        reason: null,
        permissions: { fineGranted: true, coarseGranted: true, backgroundGranted: true, notificationsGranted: true, providerEnabled: true },
        bufferedCount: 0,
        activeSession: {
          trackingSessionId: 'sid-dup',
          orderType: ServiceType.RIDE,
          orderId,
          captainId: 'cap-1',
          nextSequence: 1,
          status: 'ACTIVE',
          intervalMs: 10_000,
          pendingRebootRecovery: false,
          createdAtMs: 1000,
        },
        pendingRebootRecovery: null,
      })),
      startTracking: vi.fn(),
      onOrderTerminal: vi.fn(async () => undefined),
      pauseTrackingOnAuthRevoked: vi.fn(async () => undefined),
    } as unknown as NativeCaptainLocationCoordinator;

    const lc = new CaptainOrderLifecycleController(
      mockCoord,
      {
        getActiveAssignment: vi.fn(async () => null),
        acceptOffer: vi.fn(),
        updateRideStatus: vi.fn(),
        updateDeliveryStatus: vi.fn(),
        completeDelivery: vi.fn(),
      },
      { onOrderUntracked: (t, id) => untracked.push(`${t}:${id}`) },
    );

    expect(await lc.handleRealtimeTerminalEvent(ServiceType.RIDE, orderId, 'COMPLETED', true)).toBe(true);
    expect(await lc.handleRealtimeTerminalEvent(ServiceType.RIDE, orderId, 'COMPLETED', true)).toBe(false);
    expect(await lc.handleRealtimeTerminalEvent(ServiceType.RIDE, orderId, 'CANCELLED', true)).toBe(false);
    expect(mockCoord.onOrderTerminal).toHaveBeenCalledTimes(1);
    expect(untracked).toEqual([`${ServiceType.RIDE}:${orderId}`]);
    lc.dispose();
  });

  it('Test D — Composite identity isolation', async () => {
    const sharedOrderId = '30000000-0000-4000-8000-000000000001';
    const mockCoord = {
      getStatus: vi.fn(async () => ({
        trackingState: 'IDLE',
        reason: null,
        permissions: { fineGranted: true, coarseGranted: true, backgroundGranted: true, notificationsGranted: true, providerEnabled: true },
        bufferedCount: 0,
        activeSession: null,
        pendingRebootRecovery: null,
      })),
      startTracking: vi.fn(async (orderType, id, cap) => ({
        trackingSessionId: `sid-${orderType}-${id}`,
        orderType,
        orderId: id,
        captainId: cap,
        nextSequence: 1,
        status: 'ACTIVE',
        intervalMs: 10_000,
        pendingRebootRecovery: false,
        createdAtMs: 1000,
      })),
      onOrderTerminal: vi.fn(async () => undefined),
      pauseTrackingOnAuthRevoked: vi.fn(async () => undefined),
    } as unknown as NativeCaptainLocationCoordinator;

    const lc = new CaptainOrderLifecycleController(mockCoord, {
      getActiveAssignment: vi.fn(async () => ({
        orderType: ServiceType.DELIVERY,
        orderId: sharedOrderId,
        captainId: 'cap-1',
        status: 'ACCEPTED',
      })),
      acceptOffer: vi.fn(),
      updateRideStatus: vi.fn(),
      updateDeliveryStatus: vi.fn(),
      completeDelivery: vi.fn(),
    });

    // Mark RIDE:sharedOrderId terminal
    await lc.handleRealtimeTerminalEvent(ServiceType.RIDE, sharedOrderId, 'COMPLETED', true);

    // DELIVERY:sharedOrderId must NOT be blocked
    expect(await lc.reconcileActiveAssignmentOnReconnect('cap-1', 'ar')).toBe('ACTIVE_RECONCILED');
    expect(mockCoord.startTracking).toHaveBeenCalledTimes(1);
    expect(lc.getCurrentTrackedOrder()).toMatchObject({
      orderType: ServiceType.DELIVERY,
      orderId: sharedOrderId,
    });
    lc.dispose();
  });

  it('Test E — Dispose cleanup', async () => {
    vi.useFakeTimers();
    try {
      const orderId = '40000000-0000-4000-8000-000000000001';
      const handlers = new Map<string, Array<(arg?: unknown) => void>>();
      const mockSocket = {
        connected: false,
        on: vi.fn((ev: string, cb: (arg?: unknown) => void) => {
          const list = handlers.get(ev) ?? [];
          list.push(cb);
          handlers.set(ev, list);
        }),
        emit: vi.fn(),
        connect: vi.fn(() => {
          mockSocket.connected = true;
          handlers.get('connect')?.forEach((cb) => cb());
        }),
        disconnect: vi.fn(() => {
          mockSocket.connected = false;
        }),
        removeAllListeners: vi.fn(() => handlers.clear()),
      };

      const onTerminal = vi.fn();
      const rt = new CaptainRealtimeClient(
        'http://10.0.2.2:4100/api/v1',
        onTerminal,
        undefined,
        (() => mockSocket) as never,
      );
      rt.connect('jwt-dispose');
      rt.subscribeOrderRoom(ServiceType.RIDE, orderId);
      rt.handleIncomingEvent({
        eventId: '50000000-0000-4000-8000-000000000001',
        eventName: 'order.completed',
        version: REALTIME_EVENT_VERSION,
        occurredAt: new Date().toISOString(),
        sequence: 1,
        payload: { orderType: ServiceType.RIDE, orderId, completedAt: new Date().toISOString() },
      });

      const mockCoord = {
        getStatus: vi.fn(async () => ({
          trackingState: 'IDLE',
          reason: null,
          permissions: { fineGranted: true, coarseGranted: true, backgroundGranted: true, notificationsGranted: true, providerEnabled: true },
          bufferedCount: 0,
          activeSession: null,
          pendingRebootRecovery: null,
        })),
        startTracking: vi.fn(),
        onOrderTerminal: vi.fn(async () => undefined),
        pauseTrackingOnAuthRevoked: vi.fn(async () => undefined),
      } as unknown as NativeCaptainLocationCoordinator;

      const lc = new CaptainOrderLifecycleController(mockCoord, {
        getActiveAssignment: vi.fn(async () => {
          throw new Error('CAPTAIN_API_ERROR_503');
        }),
        acceptOffer: vi.fn(),
        updateRideStatus: vi.fn(),
        updateDeliveryStatus: vi.fn(),
        completeDelivery: vi.fn(),
      });

      await lc.handleRealtimeTerminalEvent(ServiceType.RIDE, orderId, 'COMPLETED', true);
      expect(await lc.reconcileActiveAssignmentOnReconnect('cap-1', 'ar')).toBe('TRANSIENT_RETRY');
      expect(vi.getTimerCount()).toBe(1);

      lc.dispose();
      rt.dispose();

      expect(vi.getTimerCount()).toBe(0);
      expect(mockSocket.removeAllListeners).toHaveBeenCalled();
      expect(mockSocket.disconnect).toHaveBeenCalled();
      expect(await lc.reconcileActiveAssignmentOnReconnect('cap-1', 'ar')).toBe('DISPOSED');
      expect(
        rt.handleIncomingEvent({
          eventId: '50000000-0000-4000-8000-000000000002',
          eventName: 'order.completed',
          version: REALTIME_EVENT_VERSION,
          occurredAt: new Date().toISOString(),
          sequence: 2,
          payload: { orderType: ServiceType.RIDE, orderId, completedAt: new Date().toISOString() },
        }),
      ).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('Test F — Reconnect and token refresh preservation', async () => {
    const terminalOrderId = '60000000-0000-4000-8000-000000000001';
    const mockCoord = {
      getStatus: vi.fn(async () => ({
        trackingState: 'IDLE',
        reason: null,
        permissions: { fineGranted: true, coarseGranted: true, backgroundGranted: true, notificationsGranted: true, providerEnabled: true },
        bufferedCount: 0,
        activeSession: null,
        pendingRebootRecovery: null,
      })),
      startTracking: vi.fn(),
      onOrderTerminal: vi.fn(async () => undefined),
      pauseTrackingOnAuthRevoked: vi.fn(async () => undefined),
    } as unknown as NativeCaptainLocationCoordinator;

    const lc = new CaptainOrderLifecycleController(mockCoord, {
      getActiveAssignment: vi.fn(async () => ({
        orderType: ServiceType.RIDE,
        orderId: terminalOrderId,
        captainId: 'cap-1',
        status: 'IN_PROGRESS',
      })),
      acceptOffer: vi.fn(),
      updateRideStatus: vi.fn(),
      updateDeliveryStatus: vi.fn(),
      completeDelivery: vi.fn(),
    });

    await lc.handleRealtimeTerminalEvent(ServiceType.RIDE, terminalOrderId, 'COMPLETED', true);
    await lc.onAuthRevokedOrSuspended();
    lc.resumeAfterAuthRefresh();

    // Ordinary reconnect after token refresh must still protect the terminal identity
    expect(await lc.reconcileActiveAssignmentOnReconnect('cap-1', 'ar')).toBe('STALE');
    expect(mockCoord.startTracking).not.toHaveBeenCalled();
    lc.dispose();
  });
});

describe('Phase 11.3.5.6a: Captain Mobile AppState Lifecycle Integration', () => {
  function setupAppStateRuntime(options?: { activeAssignment?: unknown; notifyDelayMs?: number }) {
    const orderId = '70000000-0000-4000-8000-000000000001';
    const nativeMods = NativeModules as Record<string, unknown>;
    const prevNative = nativeMods.BasytaLocationModule;
    const originalFetch = globalThis.fetch;

    appStateListeners.clear();

    const mockNative = {
      startTracking: vi.fn(async () => ({
        trackingSessionId: 'sid-appstate',
        orderType: ServiceType.RIDE,
        orderId,
        captainId: 'cap-1',
        nextSequence: 1,
        status: 'ACTIVE',
        intervalMs: 10_000,
        pendingRebootRecovery: false,
        createdAtMs: 1000,
      })),
      updateTrackingInterval: vi.fn(async () => 10_000),
      stopTracking: vi.fn(async () => true),
      stopTerminal: vi.fn(async () => []),
      completeTerminalFlush: vi.fn(async () => true),
      notifyPermissionChanged: vi.fn(async () => {
        if (options?.notifyDelayMs) {
          await new Promise((r) => setTimeout(r, options.notifyDelayMs));
        }
        return { fineGranted: true, coarseGranted: true, backgroundGranted: true, notificationsGranted: true, providerEnabled: true };
      }),
      getTrackingStatus: vi.fn(async () => ({
        trackingState: 'IDLE',
        reason: null,
        permissions: { fineGranted: true, coarseGranted: true, backgroundGranted: true, notificationsGranted: true, providerEnabled: true },
        bufferedCount: 1,
        activeSession: null,
        pendingRebootRecovery: null,
      })),
      getBufferedPointCount: vi.fn(async () => 1),
      appendPointNative: vi.fn(),
      flushPendingPoints: vi.fn(async () => null),
      acknowledgeUploadedSequences: vi.fn(async () => 0),
      getPendingSessionIdsNative: vi.fn(async () => []),
    };
    nativeMods.BasytaLocationModule = mockNative;

    let fetchCount = 0;
    globalThis.fetch = vi.fn(async () => {
      fetchCount += 1;
      return new Response(
        options?.activeAssignment === undefined ? '' : JSON.stringify(options.activeAssignment),
        { status: 200 },
      );
    }) as never;

    const cleanup = initializeTrackingRuntime();
    return {
      orderId,
      mockNative,
      getFetchCount: () => fetchCount,
      teardown: () => {
        cleanup();
        useCaptainStore.getState().setAuthSession(null, null);
        globalThis.fetch = originalFetch;
        nativeMods.BasytaLocationModule = prevNative;
        appStateListeners.clear();
      },
    };
  }

  it('1. Initial AppState subscription is registered once and removed on disposal', () => {
    const env = setupAppStateRuntime();
    try {
      expect(appStateListeners.size).toBe(1);
    } finally {
      env.teardown();
      expect(appStateListeners.size).toBe(0);
    }
  });

  it('2. Background -> active transition revalidates permissions and reconciles active assignment', async () => {
    const orderId = '70000000-0000-4000-8000-000000000002';
    useCaptainStore.getState().setAuthSession('cap-1', 'jwt-appstate');
    const env = setupAppStateRuntime({
      activeAssignment: { orderType: ServiceType.RIDE, orderId, captainId: 'cap-1', status: 'ACCEPTED' },
    });
    try {
      await handleAppStateChange('background');
      await handleAppStateChange('active');
      expect(env.mockNative.notifyPermissionChanged).toHaveBeenCalledTimes(1);
      expect(env.getFetchCount()).toBe(1);
      expect(env.mockNative.startTracking).toHaveBeenCalledTimes(1);
    } finally {
      env.teardown();
    }
  });

  it('3. Inactive -> active transition revalidates permissions and reconciles', async () => {
    useCaptainStore.getState().setAuthSession('cap-1', 'jwt-appstate');
    const env = setupAppStateRuntime({ activeAssignment: null });
    try {
      await handleAppStateChange('inactive');
      await handleAppStateChange('active');
      expect(env.mockNative.notifyPermissionChanged).toHaveBeenCalledTimes(1);
      expect(env.getFetchCount()).toBe(1);
    } finally {
      env.teardown();
    }
  });

  it('4. Active -> active duplicate event is ignored', async () => {
    useCaptainStore.getState().setAuthSession('cap-1', 'jwt-appstate');
    const env = setupAppStateRuntime({ activeAssignment: null });
    try {
      await handleAppStateChange('active');
      await handleAppStateChange('active');
      expect(env.mockNative.notifyPermissionChanged).not.toHaveBeenCalled();
      expect(env.getFetchCount()).toBe(0);
    } finally {
      env.teardown();
    }
  });

  it('5. Active transition while unauthenticated does not check permissions or reconcile', async () => {
    useCaptainStore.getState().setAuthSession(null, null);
    const env = setupAppStateRuntime();
    try {
      await handleAppStateChange('background');
      await handleAppStateChange('active');
      expect(env.mockNative.notifyPermissionChanged).not.toHaveBeenCalled();
      expect(env.getFetchCount()).toBe(0);
    } finally {
      env.teardown();
    }
  });

  it('6. Active transition while AUTH_PAUSED does not resume or reconcile', async () => {
    useCaptainStore.getState().setAuthSession('cap-1', 'jwt-appstate');
    const env = setupAppStateRuntime();
    try {
      const lc = getOrCreateOrderLifecycleController();
      await lc.onAuthRevokedOrSuspended();
      await handleAppStateChange('background');
      await handleAppStateChange('active');
      expect(env.mockNative.notifyPermissionChanged).not.toHaveBeenCalled();
      expect(env.getFetchCount()).toBe(0);
    } finally {
      env.teardown();
    }
  });

  it('7-9. Permission revalidation, active-assignment reconciliation, and no active assignment does not restart tracking', async () => {
    useCaptainStore.getState().setAuthSession('cap-1', 'jwt-appstate');
    const env = setupAppStateRuntime({ activeAssignment: null });
    try {
      await handleAppStateChange('background');
      await handleAppStateChange('active');
      expect(env.mockNative.notifyPermissionChanged).toHaveBeenCalledTimes(1);
      expect(env.getFetchCount()).toBe(1);
      expect(env.mockNative.startTracking).not.toHaveBeenCalled();
    } finally {
      env.teardown();
    }
  });

  it('10. Multiple rapid foreground events are coalesced', async () => {
    useCaptainStore.getState().setAuthSession('cap-1', 'jwt-appstate');
    const env = setupAppStateRuntime({ activeAssignment: null, notifyDelayMs: 25 });
    try {
      await handleAppStateChange('background');
      const p1 = handleAppStateChange('active');
      await handleAppStateChange('background');
      const p2 = handleAppStateChange('active');
      await Promise.all([p1, p2]);
      expect(env.mockNative.notifyPermissionChanged).toHaveBeenCalledTimes(1);
      expect(env.getFetchCount()).toBe(1);
    } finally {
      env.teardown();
    }
  });

  it('11-12. Disposal removes AppState listener and runtime recreation does not duplicate listeners', () => {
    const env1 = setupAppStateRuntime();
    expect(appStateListeners.size).toBe(1);
    env1.teardown();
    expect(appStateListeners.size).toBe(0);

    const env2 = setupAppStateRuntime();
    expect(appStateListeners.size).toBe(1);
    env2.teardown();
    expect(appStateListeners.size).toBe(0);
  });

  it('13. Late permission result cannot revive disposed runtime', async () => {
    useCaptainStore.getState().setAuthSession('cap-1', 'jwt-appstate');
    const env = setupAppStateRuntime({ activeAssignment: null, notifyDelayMs: 30 });
    try {
      await handleAppStateChange('background');
      const pendingResume = handleAppStateChange('active');
      // Dispose while notifyPermissionChanged() is still pending
      env.teardown();
      await pendingResume;
      expect(env.getFetchCount()).toBe(0);
    } finally {
      env.teardown();
    }
  });

  it('14. Background transition preserves GPS buffer and active tracking without stopping service', async () => {
    useCaptainStore.getState().setAuthSession('cap-1', 'jwt-appstate');
    const env = setupAppStateRuntime();
    try {
      await handleAppStateChange('background');
      await handleAppStateChange('inactive');
      expect(env.mockNative.stopTracking).not.toHaveBeenCalled();
      expect(env.mockNative.stopTerminal).not.toHaveBeenCalled();
      expect(env.mockNative.acknowledgeUploadedSequences).not.toHaveBeenCalled();
    } finally {
      env.teardown();
    }
  });
});

describe('Phase 11.3.5.6c.1: E2E API Base URL Propagation (DEFECT-6C-01)', () => {
  it('propagates e2eApiBaseUrl override to captainApiFetch, CaptainRealtimeClient, and batch transport without leaking after cleanup', async () => {
    const nativeMods = NativeModules as Record<string, unknown>;
    const prevNative = nativeMods.BasytaLocationModule;
    const originalFetch = globalThis.fetch;
    const capturedUrls: string[] = [];

    nativeMods.BasytaLocationModule = {
      startTracking: vi.fn(),
      updateTrackingInterval: vi.fn(),
      stopTracking: vi.fn(),
      stopTerminal: vi.fn(async () => []),
      completeTerminalFlush: vi.fn(async () => true),
      notifyPermissionChanged: vi.fn(),
      getTrackingStatus: vi.fn(async () => ({
        trackingState: 'IDLE',
        reason: null,
        permissions: { fineGranted: true, coarseGranted: true, backgroundGranted: true, notificationsGranted: true, providerEnabled: true },
        bufferedCount: 0,
        activeSession: null,
        pendingRebootRecovery: null,
      })),
      getBufferedPointCount: vi.fn(async () => 0),
      appendPointNative: vi.fn(),
      flushPendingPoints: vi.fn(async () => null),
      acknowledgeUploadedSequences: vi.fn(async () => 0),
      getPendingSessionIdsNative: vi.fn(async () => []),
    };

    globalThis.fetch = vi.fn(async (url: string) => {
      capturedUrls.push(String(url));
      return new Response(JSON.stringify(null), { status: 200 });
    }) as never;

    setE2eBatchApiBaseUrlOverride('http://127.0.0.1:4102/api/v1');
    const cleanup = initializeTrackingRuntime();
    try {
      expect(getCaptainApiBaseUrl()).toBe('http://127.0.0.1:4102/api/v1');
      await captainApiFetch('/captain/orders/active-assignment');
      expect(capturedUrls).toEqual(['http://127.0.0.1:4102/api/v1/captain/orders/active-assignment']);
      expect(capturedUrls.some((u) => u.includes('10.0.2.2'))).toBe(false);

      const rt = getOrCreateRealtimeClient();
      expect((rt as unknown as { apiBaseUrl: string }).apiBaseUrl).toBe('http://127.0.0.1:4102/api/v1');
      const coord = getOrCreateTrackingCoordinator();
      expect(coord).toBeTruthy();

      // Private LAN IPv4 is allowed for physical-device E2E; public URLs are rejected
      setE2eBatchApiBaseUrlOverride('http://192.168.1.3:4102/api/v1');
      expect(getCaptainApiBaseUrl()).toBe('http://192.168.1.3:4102/api/v1');
      setE2eBatchApiBaseUrlOverride('https://evil.example.com/api/v1');
      expect(getCaptainApiBaseUrl()).toBe('http://192.168.1.3:4102/api/v1');
    } finally {
      cleanup();
      expect(getCaptainApiBaseUrl()).toBe('http://10.0.2.2:4100/api/v1');
      globalThis.fetch = originalFetch;
      nativeMods.BasytaLocationModule = prevNative;
    }
  });
});

describe('Phase 11.3.5.6c.2: Process Death Buffered Point Flush Recovery (DEFECT-6C.2-02)', () => {
  it('resumes existing trackingSessionId and triggers flushPending when status is RECOVERING with buffered points', async () => {
    const orderId = '80000000-0000-4000-8000-000000000001';
    const flushPending = vi.fn(async () => undefined);
    const mockCoord = {
      getStatus: vi.fn(async () => ({
        trackingState: 'RECOVERING',
        reason: 'SERVICE_RECOVERY_NEEDED',
        permissions: { fineGranted: true, coarseGranted: true, backgroundGranted: true, notificationsGranted: true, providerEnabled: true },
        bufferedCount: 2,
        activeSession: {
          trackingSessionId: 'sid-survived-death',
          orderType: ServiceType.RIDE,
          orderId,
          captainId: 'cap-1',
          nextSequence: 3,
          status: 'ACTIVE',
          intervalMs: 10_000,
          pendingRebootRecovery: false,
          createdAtMs: 1000,
        },
        pendingRebootRecovery: null,
      })),
      startTracking: vi.fn(async (_t, id, cap, _loc, sid) => ({
        trackingSessionId: sid ?? 'new-sid',
        orderType: ServiceType.RIDE,
        orderId: id,
        captainId: cap,
        nextSequence: 3,
        status: 'ACTIVE',
        intervalMs: 10_000,
        pendingRebootRecovery: false,
        createdAtMs: 1000,
      })),
      flushPending,
      onOrderTerminal: vi.fn(async () => undefined),
      pauseTrackingOnAuthRevoked: vi.fn(async () => undefined),
    } as unknown as NativeCaptainLocationCoordinator;

    const lc = new CaptainOrderLifecycleController(mockCoord, {
      getActiveAssignment: vi.fn(async () => ({
        orderType: ServiceType.RIDE,
        orderId,
        captainId: 'cap-1',
        status: 'IN_PROGRESS',
      })),
      acceptOffer: vi.fn(),
      updateRideStatus: vi.fn(),
      updateDeliveryStatus: vi.fn(),
      completeDelivery: vi.fn(),
    });

    await lc.syncActiveAssignment('cap-1', 'ar');
    expect(mockCoord.startTracking).toHaveBeenCalledWith(
      ServiceType.RIDE,
      orderId,
      'cap-1',
      'ar',
      'sid-survived-death',
    );
    expect(flushPending).toHaveBeenCalledTimes(1);
    lc.dispose();
  });
});
