import { SupportedLocale, translate } from '@basyta/localization';
import { TRACKING_LIMITS } from '@basyta/shared-types';
import { DurableLocationBuffer } from './durableLocationBuffer';
import { TrackingSessionManager } from './trackingSessionManager';

export type MovementMode = 'MOVING' | 'STATIONARY';

export type TrackingUiState =
  | 'ACTIVE'
  | 'PAUSED_PERMISSION'
  | 'PAUSED_PROVIDER'
  | 'AUTH_PAUSED'
  | 'RECOVERING'
  | 'TERMINAL'
  | 'ERROR';

export interface LocationPermissionStatus {
  fineGranted: boolean;
  coarseGranted: boolean;
  backgroundGranted?: boolean;
  notificationsGranted?: boolean;
  providerEnabled: boolean;
}

export interface RawGpsFix {
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  speedMps?: number | null;
  headingDegrees?: number | null;
  capturedAtMs: number;
}

export interface NativeForegroundBridge {
  startForegroundService(params: {
    trackingSessionId: string;
    orderType: string;
    orderId: string;
    captainId: string;
    locale: string;
  }): Promise<void>;
  updateInterval(intervalMs: number): Promise<void>;
  stopTerminal(
    trackingSessionId: string,
    orderType?: string,
    orderId?: string,
    isOnline?: boolean,
  ): Promise<void>;
  completeTerminalFlush?(trackingSessionId: string): Promise<void>;
  notifyPermissionRevoked(): Promise<void>;
}

export class AdaptiveLocationCollector {
  private currentIntervalMs: number = TRACKING_LIMITS.MOVING_INTERVAL_MS;
  private isCollecting = false;
  private lastAcceptedFixMs: number | null = null;
  private unavailableReason: 'PERMISSION_REVOKED' | 'APPROXIMATE_ONLY' | 'GPS_DISABLED' | null = null;
  private trackingState: TrackingUiState = 'TERMINAL';

  constructor(
    private readonly sessionManager: TrackingSessionManager,
    private readonly buffer: DurableLocationBuffer,
    private readonly bridge?: NativeForegroundBridge,
  ) {}

  getTrackingState(): TrackingUiState {
    return this.trackingState;
  }

  getLocalizedStateMessage(locale: SupportedLocale = 'ar'): string {
    switch (this.trackingState) {
      case 'ACTIVE':
        return translate(locale, 'tracking.stateActive');
      case 'PAUSED_PERMISSION':
        return this.unavailableReason === 'APPROXIMATE_ONLY'
          ? translate(locale, 'tracking.approximateOnly')
          : translate(locale, 'tracking.statePausedPermission');
      case 'PAUSED_PROVIDER':
        return translate(locale, 'tracking.statePausedProvider');
      case 'AUTH_PAUSED':
        return translate(locale, 'tracking.stateAuthPaused');
      case 'RECOVERING':
        return translate(locale, 'tracking.stateRecovering');
      case 'ERROR':
        return translate(locale, 'tracking.stateError');
      case 'TERMINAL':
      default:
        return translate(locale, 'tracking.stateTerminal');
    }
  }

  getCurrentIntervalMs(): number {
    return this.currentIntervalMs;
  }

  getIsCollecting(): boolean {
    return this.isCollecting;
  }

  getUnavailableReason(): 'PERMISSION_REVOKED' | 'APPROXIMATE_ONLY' | 'GPS_DISABLED' | null {
    return this.unavailableReason;
  }

  async start(permissions: LocationPermissionStatus, locale = 'ar'): Promise<boolean> {
    const active = this.sessionManager.getActiveSession();
    if (!active) {
      this.isCollecting = false;
      return false;
    }

    if (!permissions.fineGranted) {
      this.unavailableReason = permissions.coarseGranted ? 'APPROXIMATE_ONLY' : 'PERMISSION_REVOKED';
      this.trackingState = 'PAUSED_PERMISSION';
      this.isCollecting = false;
      return false;
    }
    if (!permissions.providerEnabled) {
      this.unavailableReason = 'GPS_DISABLED';
      this.trackingState = 'PAUSED_PROVIDER';
      this.isCollecting = false;
      return false;
    }

    this.unavailableReason = null;
    this.trackingState = 'ACTIVE';
    this.isCollecting = true;
    await this.bridge?.startForegroundService({
      trackingSessionId: active.trackingSessionId,
      orderType: active.orderType,
      orderId: active.orderId,
      captainId: active.captainId,
      locale,
    });
    return true;
  }

  async setRecommendedInterval(seconds: 10 | 30): Promise<void> {
    const nextMs =
      seconds === 30 ? TRACKING_LIMITS.STATIONARY_INTERVAL_MS : TRACKING_LIMITS.MOVING_INTERVAL_MS;
    if (nextMs !== this.currentIntervalMs) {
      this.currentIntervalMs = nextMs;
      await this.bridge?.updateInterval(nextMs);
    }
  }

  async handlePermissionChange(permissions: LocationPermissionStatus): Promise<void> {
    if (!permissions.fineGranted) {
      this.unavailableReason = permissions.coarseGranted ? 'APPROXIMATE_ONLY' : 'PERMISSION_REVOKED';
      this.trackingState = 'PAUSED_PERMISSION';
      this.isCollecting = false;
      await this.bridge?.notifyPermissionRevoked();
    } else if (!permissions.providerEnabled) {
      this.unavailableReason = 'GPS_DISABLED';
      this.trackingState = 'PAUSED_PROVIDER';
      this.isCollecting = false;
    } else {
      this.unavailableReason = null;
      if (this.sessionManager.getActiveSession()) {
        this.trackingState = 'ACTIVE';
      }
    }
  }

  async onLocationFix(
    fix: RawGpsFix,
    permissions: LocationPermissionStatus,
    nowMs: number = Date.now(),
  ): Promise<{ accepted: boolean; reason?: string; sequence?: number }> {
    const active = this.sessionManager.getActiveSession();
    if (!active || !this.isCollecting) {
      return { accepted: false, reason: 'NO_ACTIVE_TRACKING' };
    }

    if (!permissions.fineGranted) {
      const reason = permissions.coarseGranted ? 'APPROXIMATE_ONLY' : 'PERMISSION_REVOKED';
      this.unavailableReason = reason;
      this.trackingState = 'PAUSED_PERMISSION';
      this.isCollecting = false;
      await this.bridge?.notifyPermissionRevoked();
      return { accepted: false, reason };
    }

    if (!permissions.providerEnabled) {
      this.unavailableReason = 'GPS_DISABLED';
      this.trackingState = 'PAUSED_PROVIDER';
      this.isCollecting = false;
      return { accepted: false, reason: 'GPS_DISABLED' };
    }

    if (
      !Number.isFinite(fix.accuracyMeters) ||
      fix.accuracyMeters <= 0 ||
      fix.accuracyMeters > TRACKING_LIMITS.MAX_ACCURACY_METERS
    ) {
      return { accepted: false, reason: 'ACCURACY_EXCEEDED' };
    }

    if (
      !Number.isFinite(fix.latitude) ||
      !Number.isFinite(fix.longitude) ||
      fix.latitude < -90 ||
      fix.latitude > 90 ||
      fix.longitude < -180 ||
      fix.longitude > 180 ||
      (fix.latitude === 0 && fix.longitude === 0)
    ) {
      return { accepted: false, reason: 'INVALID_COORDINATES' };
    }

    // Respect adaptive collection interval (allow small 500ms clock jitter)
    if (this.lastAcceptedFixMs !== null && nowMs - this.lastAcceptedFixMs < this.currentIntervalMs - 500) {
      return { accepted: false, reason: 'INTERVAL_THROTTLED' };
    }

    const seq = await this.sessionManager.allocateNextSequence(active.trackingSessionId);
    if (seq === null) {
      return { accepted: false, reason: 'SESSION_NOT_ACTIVE' };
    }

    await this.buffer.enqueuePoint(
      {
        trackingSessionId: active.trackingSessionId,
        orderType: active.orderType,
        orderId: active.orderId,
        captainId: active.captainId,
        locationSequence: seq,
        latitude: fix.latitude,
        longitude: fix.longitude,
        accuracyMeters: fix.accuracyMeters,
        speedMps: fix.speedMps ?? null,
        headingDegrees: fix.headingDegrees ?? null,
        isBuffered: false,
        capturedAt: new Date(fix.capturedAtMs).toISOString(),
        capturedAtMs: fix.capturedAtMs,
      },
      nowMs,
    );

    this.lastAcceptedFixMs = nowMs;
    return { accepted: true, sequence: seq };
  }

  async stopForTerminal(
    trackingSessionId: string,
    orderType?: string,
    orderId?: string,
    isOnline = true,
  ): Promise<void> {
    this.isCollecting = false;
    this.trackingState = 'TERMINAL';
    this.lastAcceptedFixMs = null;
    await this.bridge?.stopTerminal(trackingSessionId, orderType, orderId, isOnline);
  }
}
