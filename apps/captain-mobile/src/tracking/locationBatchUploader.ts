import {
  BatchLocationUploadRequest,
  BatchLocationUploadResponse,
  TRACKING_LIMITS,
} from '@basyta/shared-types';
import { classifyBatchResponse } from './batchAcknowledgment';
import { DurableLocationBuffer } from './durableLocationBuffer';

export interface BatchHttpResult {
  status: number;
  body?: BatchLocationUploadResponse;
  errorCode?: string;
}

export type BatchTransportFn = (
  payload: BatchLocationUploadRequest,
  accessToken: string,
) => Promise<BatchHttpResult>;

export interface UploadOutcome {
  status: 'FLUSHED' | 'EMPTY' | 'TRANSIENT_RETRY' | 'AUTH_PAUSED' | 'TERMINAL_ORDER';
  nextRetryDelayMs?: number;
  recommendedIntervalSeconds?: 10 | 30;
}

export class LocationBatchUploader {
  private inFlight = false;
  private consecutiveFailures = 0;
  private authPaused = false;
  private readonly submittedSequencesBySession = new Map<string, Set<number>>();

  constructor(
    private readonly buffer: DurableLocationBuffer,
    private readonly transport: BatchTransportFn,
    private readonly getAccessToken: () => string | null,
    private readonly randomFn: () => number = () => Math.random(),
  ) {}

  isAuthPaused(): boolean {
    return this.authPaused;
  }

  resumeAfterTokenRefresh(): void {
    this.authPaused = false;
    this.consecutiveFailures = 0;
  }

  computeBackoffMs(attempt: number): number {
    const exp = Math.min(60_000, 1000 * Math.pow(2, Math.max(0, attempt - 1)));
    const jitter = Math.floor(this.randomFn() * Math.min(1000, exp * 0.2));
    return exp + jitter;
  }

  async flushSession(
    trackingSessionId: string,
    nowMs: number = Date.now(),
  ): Promise<UploadOutcome> {
    if (this.inFlight) {
      return { status: 'TRANSIENT_RETRY', nextRetryDelayMs: 500 };
    }
    if (this.authPaused) {
      return { status: 'AUTH_PAUSED' };
    }

    const token = this.getAccessToken();
    if (!token) {
      this.authPaused = true;
      return { status: 'AUTH_PAUSED' };
    }

    this.inFlight = true;
    try {
      await this.buffer.purgeExpired(nowMs);
      let recommendedIntervalSeconds: 10 | 30 | undefined;

      while (true) {
        const batch = this.buffer.extractBatch(
          trackingSessionId,
          TRACKING_LIMITS.MAX_BATCH_POINTS,
          TRACKING_LIMITS.MAX_BATCH_BYTES,
          nowMs,
        );
        if (!batch) {
          this.consecutiveFailures = 0;
          return { status: 'FLUSHED', recommendedIntervalSeconds };
        }

        const sentSeqs = batch.points.map((p) => p.locationSequence);
        let previouslySubmitted = this.submittedSequencesBySession.get(trackingSessionId);
        if (!previouslySubmitted) {
          previouslySubmitted = new Set<number>();
          this.submittedSequencesBySession.set(trackingSessionId, previouslySubmitted);
        }
        const priorSnapshot = new Set(previouslySubmitted);
        sentSeqs.forEach((s) => previouslySubmitted!.add(s));

        let res: BatchHttpResult;
        try {
          res = await this.transport(batch, token);
        } catch {
          this.consecutiveFailures += 1;
          return {
            status: 'TRANSIENT_RETRY',
            nextRetryDelayMs: this.computeBackoffMs(this.consecutiveFailures),
          };
        }

        const decision = classifyBatchResponse(sentSeqs, res.status, res.body, res.errorCode, priorSnapshot);

        if (decision.outcome === 'AUTH_PAUSED') {
          this.authPaused = true;
          return { status: 'AUTH_PAUSED' };
        }

        if (decision.outcome === 'TERMINAL_ORDER') {
          this.submittedSequencesBySession.delete(trackingSessionId);
          await this.buffer.purgeSession(trackingSessionId, 'BACKEND_409_ORDER_NOT_ACTIVE', nowMs);
          this.consecutiveFailures = 0;
          return { status: 'TERMINAL_ORDER' };
        }

        if (decision.outcome === 'RETRYABLE' || decision.outcome === 'MALFORMED_RESPONSE') {
          this.consecutiveFailures += 1;
          return {
            status: 'TRANSIENT_RETRY',
            nextRetryDelayMs: this.computeBackoffMs(this.consecutiveFailures),
          };
        }

        // Delete ONLY confirmed (ACCEPTED / DUPLICATE_CONFIRMED); preserve REJECTED_PERMANENT and UNKNOWN_RESULT
        this.consecutiveFailures = 0;
        recommendedIntervalSeconds = decision.recommendedIntervalSeconds;
        const toDelete = [...decision.deleteConfirmedSequences];
        if (toDelete.length > 0) {
          await this.buffer.deleteSequences(trackingSessionId, toDelete);
          toDelete.forEach((s) => previouslySubmitted!.delete(s));
        }
        if (
          decision.preserveSequences.length > 0 ||
          decision.deleteRejectedPermanentSequences.length > 0
        ) {
          this.consecutiveFailures += 1;
          return {
            status: 'TRANSIENT_RETRY',
            nextRetryDelayMs: this.computeBackoffMs(this.consecutiveFailures),
          };
        }
      }
    } finally {
      this.inFlight = false;
    }
  }

  async flushTerminalWithTimeout(
    trackingSessionId: string,
    timeoutMs: number = TRACKING_LIMITS.TERMINAL_FINAL_FLUSH_TIMEOUT_MS,
    nowMs: number = Date.now(),
  ): Promise<void> {
    const flushPromise = this.flushSession(trackingSessionId, nowMs).catch(() => undefined);
    const timeoutPromise = new Promise<void>((resolve) => {
      setTimeout(resolve, timeoutMs);
    });
    await Promise.race([flushPromise, timeoutPromise]);
    await this.buffer.purgeSession(trackingSessionId, 'TERMINAL_SHUTDOWN_PURGE', nowMs);
  }
}
