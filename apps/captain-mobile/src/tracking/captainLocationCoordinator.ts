import { ServiceType, TRACKING_LIMITS } from '@basyta/shared-types';
import {
  AdaptiveLocationCollector,
  LocationPermissionStatus,
  NativeForegroundBridge,
  RawGpsFix,
} from './adaptiveLocationCollector';
import { DurableLocationBuffer } from './durableLocationBuffer';
import { LocationBatchUploader, UploadOutcome } from './locationBatchUploader';
import { TrackingSessionManager } from './trackingSessionManager';

export class CaptainLocationCoordinator {
  readonly collector: AdaptiveLocationCollector;

  constructor(
    readonly sessionManager: TrackingSessionManager,
    readonly buffer: DurableLocationBuffer,
    readonly uploader: LocationBatchUploader,
    bridge?: NativeForegroundBridge,
  ) {
    this.collector = new AdaptiveLocationCollector(sessionManager, buffer, bridge);
  }

  async onActiveAssignmentStarted(
    orderType: ServiceType,
    orderId: string,
    captainId: string,
    permissions: LocationPermissionStatus,
    locale = 'ar',
    nowMs: number = Date.now(),
  ): Promise<{ trackingSessionId: string; collecting: boolean }> {
    const session = await this.sessionManager.startSession(orderType, orderId, captainId, nowMs);
    const collecting = await this.collector.start(permissions, locale);
    return { trackingSessionId: session.trackingSessionId, collecting };
  }

  async onGpsFix(
    fix: RawGpsFix,
    permissions: LocationPermissionStatus,
    nowMs: number = Date.now(),
  ) {
    return this.collector.onLocationFix(fix, permissions, nowMs);
  }

  async flushPending(nowMs: number = Date.now()): Promise<UploadOutcome[]> {
    const outcomes: UploadOutcome[] = [];
    for (const sessionId of this.buffer.getPendingSessionIds()) {
      const session = this.sessionManager.getSession(sessionId);
      if (session?.status === 'TERMINAL') {
        await this.buffer.purgeSession(sessionId, 'TERMINAL_GUARD_PURGE', nowMs);
        continue;
      }
      const outcome = await this.uploader.flushSession(sessionId, nowMs);
      if (outcome.recommendedIntervalSeconds) {
        await this.collector.setRecommendedInterval(outcome.recommendedIntervalSeconds);
      }
      outcomes.push(outcome);
    }
    return outcomes;
  }

  async onOrderTerminal(
    orderType: ServiceType,
    orderId: string,
    isOnline: boolean,
    nowMs: number = Date.now(),
  ): Promise<void> {
    const affectedSessionIds = await this.sessionManager.markTerminal(orderType, orderId);
    for (const sessionId of affectedSessionIds) {
      await this.collector.stopForTerminal(sessionId, orderType, orderId, isOnline);
      if (isOnline) {
        await this.uploader.flushTerminalWithTimeout(
          sessionId,
          TRACKING_LIMITS.TERMINAL_FINAL_FLUSH_TIMEOUT_MS,
          nowMs,
        );
        await this.collector['bridge']?.completeTerminalFlush?.(sessionId);
      } else {
        await this.buffer.purgeSession(sessionId, 'OFFLINE_TERMINAL_PURGE', nowMs);
      }
    }
  }
}
