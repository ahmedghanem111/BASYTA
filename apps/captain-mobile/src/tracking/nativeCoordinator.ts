import {
  BatchLocationUploadRequest,
  BatchLocationUploadResponse,
  ServiceType,
  TRACKING_LIMITS,
} from '@basyta/shared-types';
import { TrackingUiState } from './adaptiveLocationCollector';
import { BatchAckDecision, classifyBatchResponse } from './batchAcknowledgment';
import { BatchHttpResult, BatchTransportFn } from './locationBatchUploader';
import {
  NativeTrackingSessionSnapshot,
  NativeTrackingStatus,
  ReactNativeBasytaLocationBridge,
} from './nativeBridge';

export type RevalidateAssignmentFn = (params: {
  orderType: ServiceType;
  orderId: string;
  captainId: string;
  trackingSessionId: string;
}) => Promise<boolean>;

export interface RejectionDiagnostic {
  trackingSessionId: string;
  locationSequence: number;
  code: string;
  recordedAtMs: number;
}

function utf8ByteLength(str: string): number {
  return new TextEncoder().encode(str).length;
}

function generateSessionUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function createFetchBatchTransport(
  apiBaseUrl: string,
  requestTimeoutMs: number = TRACKING_LIMITS.TERMINAL_FINAL_FLUSH_TIMEOUT_MS,
): BatchTransportFn {
  return async (
    payload: BatchLocationUploadRequest,
    accessToken: string,
  ): Promise<BatchHttpResult> => {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), requestTimeoutMs) : null;
    try {
      const base = apiBaseUrl.replace(/\/api\/v1\/?$/, '').replace(/\/$/, '');
    const response = await fetch(`${base}/api/v1/tracking/locations/batch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify(payload),
        ...(controller ? { signal: controller.signal } : {}),
      });

      const text = await response.text();
      let parsed: Record<string, unknown> | undefined;
      try {
        parsed = text ? (JSON.parse(text) as Record<string, unknown>) : undefined;
      } catch {
        parsed = undefined;
      }

      return {
        status: response.status,
        body: response.status === 200 ? (parsed as unknown as BatchLocationUploadResponse) : undefined,
        errorCode: typeof parsed?.code === 'string' ? parsed.code : undefined,
      };
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
}

/**
 * Production Android coordinator backed 100% by native Kotlin SQLite (BasytaLocationModule)
 * and BasytaLocationService. No InMemorySessionPersistence or InMemoryBufferPersistence is used.
 */
export class NativeCaptainLocationCoordinator {
  private unsubTerminalFlush: (() => void) | null = null;
  private unsubStateChanged: (() => void) | null = null;
  private unsubPointBuffered: (() => void) | null = null;
  private unsubNetworkChanged: (() => void) | null = null;
  private pendingFlushPromise: Promise<void> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private isNetworkOnline = true;
  private authPaused = false;
  private disposed = false;
  private inFlight = false;
  private pendingFlushRequested = false;
  private consecutiveFailures = 0;
  private readonly submittedSequencesBySession = new Map<string, Set<number>>();
  private readonly rejectionDiagnostics: RejectionDiagnostic[] = [];

  constructor(
    private readonly bridge: ReactNativeBasytaLocationBridge,
    private readonly transport: BatchTransportFn,
    private readonly getAccessToken: () => string | null,
    private readonly onStateChange?: (event: {
      trackingState: TrackingUiState;
      reason: string | null;
      trackingSessionId: string | null;
    }) => void,
  ) {}

  attachNativeListeners(): void {
    if (this.disposed) return;
    this.detachNativeListeners();
    this.unsubStateChanged = this.bridge.subscribeStateChanged((ev) => {
      if (this.disposed) return;
      this.onStateChange?.(ev);
    });
    this.unsubPointBuffered = this.bridge.subscribePointBuffered((ev) => {
      if (this.disposed) return;
      if (!ev || typeof ev.trackingSessionId !== 'string' || !ev.trackingSessionId || ev.locationSequence <= 0) {
        return;
      }
      if (this.inFlight) {
        this.pendingFlushRequested = true;
        return;
      }
      void this.flushPending();
    });
    this.unsubTerminalFlush = this.bridge.subscribeTerminalFlushRequested(async (ev) => {
      if (this.disposed) return;
      await this.flushTerminalWithTimeout(ev.trackingSessionId, ev.timeoutMs);
    });

    if (typeof (this.bridge as { subscribeNetworkChanged?: unknown }).subscribeNetworkChanged === 'function') {
      this.unsubNetworkChanged = this.bridge.subscribeNetworkChanged((ev) => {
        if (this.disposed) return;
        this.isNetworkOnline = ev.isConnected;
        console.info(`[BasytaTracking] NetworkChanged isConnected=${ev.isConnected}`);
        if (ev.isConnected) {
          console.info('[BasytaTracking] Event-driven flush starting from NetworkChanged(true)');
          this.onNetworkReconnected();
        } else {
          this.clearRetryTimer();
        }
      });
    }
  }

  detachNativeListeners(): void {
    this.unsubStateChanged?.();
    this.unsubStateChanged = null;
    this.unsubPointBuffered?.();
    this.unsubPointBuffered = null;
    this.unsubTerminalFlush?.();
    this.unsubTerminalFlush = null;
    this.unsubNetworkChanged?.();
    this.unsubNetworkChanged = null;
    this.pendingFlushRequested = false;
  }

  dispose(): void {
    this.disposed = true;
    this.clearRetryTimer();
    this.detachNativeListeners();
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private scheduleRetry(): void {
    if (this.disposed || this.authPaused || !this.isNetworkOnline || this.retryTimer !== null) return;
    const exp = Math.max(0, this.consecutiveFailures - 1);
    const delayMs = Math.min(60_000, 1000 * Math.pow(2, exp));
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (!this.disposed && !this.authPaused && this.isNetworkOnline && !this.inFlight) {
        console.info('[BasytaTracking] Fallback retry timer fired');
        void this.flushPending();
      }
    }, delayMs);
  }

  getRejectionDiagnostics(): readonly RejectionDiagnostic[] {
    return this.rejectionDiagnostics;
  }

  onNetworkReconnected(): void {
    if (this.disposed || this.authPaused) return;
    this.isNetworkOnline = true;
    this.consecutiveFailures = 0;
    this.clearRetryTimer();
    if (this.inFlight) {
      this.pendingFlushRequested = true;
      return;
    }
    void this.flushPending();
  }

  async pauseTrackingOnAuthRevoked(trackingSessionId: string): Promise<void> {
    this.authPaused = true;
    await this.bridge.stopTracking(trackingSessionId);
    this.onStateChange?.({
      trackingState: 'AUTH_PAUSED',
      reason: 'AUTH_REVOKED_OR_SUSPENDED',
      trackingSessionId,
    });
  }

  resumeAfterTokenRefresh(): void {
    this.authPaused = false;
    this.consecutiveFailures = 0;
  }

  async startTracking(
    orderType: ServiceType,
    orderId: string,
    captainId: string,
    locale = 'ar',
    trackingSessionId: string = generateSessionUuid(),
  ): Promise<NativeTrackingSessionSnapshot> {
    return this.bridge.getNativeModule().startTracking({
      trackingSessionId,
      orderType,
      orderId,
      captainId,
      locale,
    });
  }

  async notifyPermissionChanged() {
    return this.bridge.getNativeModule().notifyPermissionChanged();
  }

  async getStatus(): Promise<NativeTrackingStatus> {
    return this.bridge.getTrackingStatus();
  }

  async flushPending(): Promise<void> {
    if (this.disposed) return;
    if (this.pendingFlushPromise) {
      this.pendingFlushRequested = true;
      return this.pendingFlushPromise;
    }
    this.pendingFlushPromise = (async () => {
      try {
        const sessionIds = await this.bridge.getPendingSessionIds();
        for (const sid of sessionIds) {
          if (this.disposed) return;
          await this.flushSession(sid);
        }
      } finally {
        this.pendingFlushPromise = null;
      }
    })();
    return this.pendingFlushPromise;
  }

  async flushSession(trackingSessionId: string): Promise<'FLUSHED' | 'TRANSIENT_RETRY' | 'AUTH_PAUSED' | 'TERMINAL_ORDER'> {
    if (this.disposed) return 'TRANSIENT_RETRY';
    if (this.inFlight) {
      this.pendingFlushRequested = true;
      return 'TRANSIENT_RETRY';
    }
    if (this.authPaused) return 'AUTH_PAUSED';
    const token = this.getAccessToken();
    if (!token) {
      this.authPaused = true;
      this.onStateChange?.({ trackingState: 'AUTH_PAUSED', reason: 'MISSING_TOKEN', trackingSessionId });
      return 'AUTH_PAUSED';
    }

    this.inFlight = true;
    let shouldFollowUp = false;
    try {
      while (true) {
        let previouslySubmitted = this.submittedSequencesBySession.get(trackingSessionId);
        if (!previouslySubmitted) {
          const persistedSubmitted =
            typeof this.bridge.getPreviouslySubmittedSequences === 'function'
              ? await this.bridge.getPreviouslySubmittedSequences(trackingSessionId)
              : [];
          previouslySubmitted = new Set<number>(persistedSubmitted);
          this.submittedSequencesBySession.set(trackingSessionId, previouslySubmitted);
        }

        const batch = await this.bridge.flushPendingBatch(trackingSessionId);
        if (!batch || batch.points.length === 0) {
          this.consecutiveFailures = 0;
          this.clearRetryTimer();
          return 'FLUSHED';
        }

        if (
          batch.points.length > TRACKING_LIMITS.MAX_BATCH_POINTS ||
          utf8ByteLength(JSON.stringify(batch)) > TRACKING_LIMITS.MAX_BATCH_BYTES
        ) {
          this.consecutiveFailures += 1;
          this.scheduleRetry();
          return 'TRANSIENT_RETRY';
        }

        const sentSeqs = batch.points.map((p) => p.locationSequence);
        const priorSnapshot = new Set(previouslySubmitted);

        // Persist submitted state only at the actual HTTP dispatch boundary (after token & size checks pass)
        if (typeof this.bridge.markSequencesSubmitted === 'function') {
          await this.bridge.markSequencesSubmitted(trackingSessionId, sentSeqs);
        }
        sentSeqs.forEach((s) => previouslySubmitted!.add(s));

        let res: BatchHttpResult;
        try {
          res = await this.transport(batch, token);
        } catch (err) {
          console.info('[BasytaTracking] batch transport error:', err instanceof Error ? err.message : String(err));
          this.consecutiveFailures += 1;
          this.scheduleRetry();
          return 'TRANSIENT_RETRY';
        }

        const decision: BatchAckDecision = classifyBatchResponse(
          sentSeqs,
          res.status,
          res.body,
          res.errorCode,
          priorSnapshot,
        );

        if (decision.outcome === 'AUTH_PAUSED') {
          this.authPaused = true;
          this.clearRetryTimer();
          this.onStateChange?.({ trackingState: 'AUTH_PAUSED', reason: 'HTTP_UNAUTHORIZED', trackingSessionId });
          return 'AUTH_PAUSED';
        }

        if (decision.outcome === 'TERMINAL_ORDER') {
          this.clearRetryTimer();
          this.submittedSequencesBySession.delete(trackingSessionId);
          await this.bridge.stopTerminal(trackingSessionId, batch.orderType, batch.orderId, false);
          return 'TERMINAL_ORDER';
        }

        if (decision.outcome === 'RETRYABLE' || decision.outcome === 'MALFORMED_RESPONSE') {
          console.info('[BasytaTracking] batch retryable status=', res.status, 'outcome=', decision.outcome);
          this.consecutiveFailures += 1;
          this.scheduleRetry();
          return 'TRANSIENT_RETRY';
        }

        // Delete ONLY confirmed (ACCEPTED / DUPLICATE_CONFIRMED); quarantine REJECTED_PERMANENT; preserve UNKNOWN_RESULT
        this.consecutiveFailures = 0;
        const rejectedToQuarantine: Array<{ locationSequence: number; code: string }> = [];
        for (const item of decision.perPoint) {
          if (item.classification === 'REJECTED_PERMANENT' && item.rejectionCode) {
            rejectedToQuarantine.push({
              locationSequence: item.locationSequence,
              code: item.rejectionCode,
            });
            this.rejectionDiagnostics.push({
              trackingSessionId,
              locationSequence: item.locationSequence,
              code: item.rejectionCode,
              recordedAtMs: Date.now(),
            });
            if (this.rejectionDiagnostics.length > 200) {
              this.rejectionDiagnostics.splice(0, this.rejectionDiagnostics.length - 200);
            }
          }
        }
        let quarantinedInBridge = 0;
        if (rejectedToQuarantine.length > 0) {
          if (typeof this.bridge.quarantineRejectedPoints === 'function') {
            quarantinedInBridge = await this.bridge.quarantineRejectedPoints(trackingSessionId, rejectedToQuarantine);
          }
          rejectedToQuarantine.forEach((r) => previouslySubmitted!.delete(r.locationSequence));
          console.info(`[BasytaTracking] quarantined permanent rejections count=${rejectedToQuarantine.length}`);
        }
        const toDelete = [...decision.deleteConfirmedSequences];
        if (toDelete.length > 0) {
          await this.bridge.acknowledgeUploadedSequences(trackingSessionId, toDelete);
          toDelete.forEach((s) => previouslySubmitted!.delete(s));
          console.info(`[BasytaTracking] uploaded & acked count=${toDelete.length}`);
        }
        if (decision.recommendedIntervalSeconds) {
          const nextInterval =
            decision.recommendedIntervalSeconds === 30
              ? TRACKING_LIMITS.STATIONARY_INTERVAL_MS
              : TRACKING_LIMITS.MOVING_INTERVAL_MS;
          await this.bridge.updateInterval(nextInterval);
        }
        if (decision.preserveSequences.length > 0) {
          this.scheduleRetry();
          return 'TRANSIENT_RETRY';
        }
        // Prevent tight-looping if a test mock does not implement SQLite quarantine persistence
        if (rejectedToQuarantine.length > 0 && quarantinedInBridge === 0 && toDelete.length === 0) {
          this.consecutiveFailures = 0;
          this.clearRetryTimer();
          return 'FLUSHED';
        }
      }
    } finally {
      this.inFlight = false;
      if (this.pendingFlushRequested) {
        this.pendingFlushRequested = false;
        shouldFollowUp = !this.authPaused;
      }
      if (shouldFollowUp) {
        void this.flushPending();
      }
    }
  }

  async onOrderTerminal(
    orderType: ServiceType,
    orderId: string,
    trackingSessionId: string,
    isOnline: boolean,
  ): Promise<void> {
    await this.bridge.stopTerminal(trackingSessionId, orderType, orderId, isOnline);
    if (isOnline) {
      await this.flushTerminalWithTimeout(trackingSessionId, TRACKING_LIMITS.TERMINAL_FINAL_FLUSH_TIMEOUT_MS);
    }
  }

  async flushTerminalWithTimeout(
    trackingSessionId: string,
    timeoutMs: number = TRACKING_LIMITS.TERMINAL_FINAL_FLUSH_TIMEOUT_MS,
  ): Promise<void> {
    const bounded = Math.min(Math.max(0, timeoutMs), TRACKING_LIMITS.TERMINAL_FINAL_FLUSH_TIMEOUT_MS);
    const flushPromise = this.flushSession(trackingSessionId).catch(() => undefined);
    const timeoutPromise = new Promise<void>((resolve) => {
      setTimeout(resolve, bounded);
    });
    await Promise.race([flushPromise, timeoutPromise]);
    await this.bridge.completeTerminalFlush(trackingSessionId);
  }

  /**
   * Authenticated reboot recovery: never trusts stale local SQLite state alone.
   * Revalidates order & captain assignment with the backend before resuming.
   */
  async recoverAfterReboot(
    revalidateAssignment: RevalidateAssignmentFn,
    locale = 'ar',
  ): Promise<'RESUMED' | 'TERMINATED' | 'NONE' | 'DEFERRED'> {
    const status = await this.bridge.getTrackingStatus();
    const pending = status.pendingRebootRecovery;
    if (!pending) return 'NONE';

    if (!status.permissions.fineGranted || !status.permissions.providerEnabled) {
      return 'DEFERRED';
    }

    let stillActive = false;
    try {
      stillActive = await revalidateAssignment({
        orderType: pending.orderType,
        orderId: pending.orderId,
        captainId: pending.captainId,
        trackingSessionId: pending.trackingSessionId,
      });
    } catch {
      return 'DEFERRED';
    }

    if (!stillActive) {
      await this.bridge.stopTerminal(pending.trackingSessionId, pending.orderType, pending.orderId, true);
      return 'TERMINATED';
    }

    await this.startTracking(
      pending.orderType,
      pending.orderId,
      pending.captainId,
      locale,
      pending.trackingSessionId,
    );
    return 'RESUMED';
  }
}
