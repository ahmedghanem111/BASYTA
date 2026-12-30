import { BatchLocationUploadRequest, ServiceType, TRACKING_LIMITS } from '@basyta/shared-types';
import { NativeEventEmitter, NativeModules } from 'react-native';
import {
  LocationPermissionStatus,
  NativeForegroundBridge,
  TrackingUiState,
} from './adaptiveLocationCollector';

export interface NativeTrackingSessionSnapshot {
  trackingSessionId: string;
  orderType: ServiceType;
  orderId: string;
  captainId: string;
  nextSequence: number;
  status: 'ACTIVE' | 'STOPPED' | 'TERMINAL';
  intervalMs: number;
  pendingRebootRecovery: boolean;
  createdAtMs: number;
  trackingState?: TrackingUiState;
}

export interface NativeTrackingStatus {
  trackingState: TrackingUiState;
  reason: string | null;
  permissions: LocationPermissionStatus;
  bufferedCount: number;
  activeSession: NativeTrackingSessionSnapshot | null;
  pendingRebootRecovery: NativeTrackingSessionSnapshot | null;
}

export interface BasytaLocationNativeInterface {
  startTracking(params: {
    trackingSessionId: string;
    orderType: string;
    orderId: string;
    captainId: string;
    locale: string;
  }): Promise<NativeTrackingSessionSnapshot>;
  updateTrackingInterval(intervalMs: number): Promise<number>;
  stopTracking(trackingSessionId: string): Promise<boolean>;
  stopTerminal(params: {
    orderType: string;
    orderId: string;
    trackingSessionId?: string | null;
    isOnline: boolean;
    timeoutMs: number;
  }): Promise<string[]>;
  completeTerminalFlush(trackingSessionId: string): Promise<boolean>;
  notifyPermissionChanged(): Promise<LocationPermissionStatus>;
  getTrackingStatus(): Promise<NativeTrackingStatus>;
  getBufferedPointCount(trackingSessionId: string | null): Promise<number>;
  appendPointNative(point: {
    trackingSessionId: string;
    orderType: string;
    orderId: string;
    captainId: string;
    latitude: number;
    longitude: number;
    accuracyMeters: number;
    speedMps?: number | null;
    headingDegrees?: number | null;
    isBuffered?: boolean;
    capturedAtMs: number;
  }): Promise<number | null>;
  flushPendingPoints(trackingSessionId: string | null): Promise<BatchLocationUploadRequest | null>;
  acknowledgeUploadedSequences(trackingSessionId: string, sequences: number[]): Promise<number>;
  quarantineRejectedPoints?(
    trackingSessionId: string,
    rejections: Array<{ locationSequence: number; code: string }>,
  ): Promise<number>;
  getPreviouslySubmittedSequencesNative?(trackingSessionId: string): Promise<number[]>;
  markSequencesSubmittedNative?(trackingSessionId: string, sequences: number[]): Promise<number>;
  getPendingSessionIdsNative(): Promise<string[]>;
}

export function getBasytaLocationNativeModule(): BasytaLocationNativeInterface {
  const mod = NativeModules?.BasytaLocationModule as BasytaLocationNativeInterface | undefined;
  if (!mod) {
    throw new Error('BASYTA_LOCATION_NATIVE_MODULE_UNAVAILABLE');
  }
  return mod;
}

export class ReactNativeBasytaLocationBridge implements NativeForegroundBridge {
  private readonly nativeModule: BasytaLocationNativeInterface;
  private readonly emitter: NativeEventEmitter | null;

  constructor(nativeModule?: BasytaLocationNativeInterface) {
    this.nativeModule = nativeModule ?? getBasytaLocationNativeModule();
    this.emitter =
      typeof NativeEventEmitter === 'function'
        ? new NativeEventEmitter(this.nativeModule as never)
        : null;
  }

  getNativeModule(): BasytaLocationNativeInterface {
    return this.nativeModule;
  }

  async startForegroundService(params: {
    trackingSessionId: string;
    orderType: string;
    orderId: string;
    captainId: string;
    locale: string;
  }): Promise<void> {
    await this.nativeModule.startTracking(params);
  }

  async updateInterval(intervalMs: number): Promise<void> {
    await this.nativeModule.updateTrackingInterval(intervalMs);
  }

  async stopTracking(trackingSessionId: string): Promise<void> {
    await this.nativeModule.stopTracking(trackingSessionId);
  }

  async stopTerminal(
    trackingSessionId: string,
    orderType?: string,
    orderId?: string,
    isOnline = true,
  ): Promise<void> {
    if (orderType && orderId) {
      await this.nativeModule.stopTerminal({
        orderType,
        orderId,
        trackingSessionId,
        isOnline,
        timeoutMs: TRACKING_LIMITS.TERMINAL_FINAL_FLUSH_TIMEOUT_MS,
      });
    } else {
      await this.nativeModule.stopTracking(trackingSessionId);
    }
  }

  async completeTerminalFlush(trackingSessionId: string): Promise<void> {
    await this.nativeModule.completeTerminalFlush(trackingSessionId);
  }

  async notifyPermissionRevoked(): Promise<void> {
    await this.nativeModule.notifyPermissionChanged();
  }

  async getTrackingStatus(): Promise<NativeTrackingStatus> {
    return this.nativeModule.getTrackingStatus();
  }

  async getBufferedPointCount(trackingSessionId: string | null = null): Promise<number> {
    return this.nativeModule.getBufferedPointCount(trackingSessionId);
  }

  async flushPendingBatch(trackingSessionId: string | null): Promise<BatchLocationUploadRequest | null> {
    return this.nativeModule.flushPendingPoints(trackingSessionId);
  }

  async acknowledgeUploadedSequences(trackingSessionId: string, sequences: number[]): Promise<number> {
    return this.nativeModule.acknowledgeUploadedSequences(trackingSessionId, sequences);
  }

  async quarantineRejectedPoints(
    trackingSessionId: string,
    rejections: Array<{ locationSequence: number; code: string }>,
  ): Promise<number> {
    if (rejections.length === 0 || typeof this.nativeModule.quarantineRejectedPoints !== 'function') {
      return 0;
    }
    return this.nativeModule.quarantineRejectedPoints(trackingSessionId, rejections);
  }

  async getPreviouslySubmittedSequences(trackingSessionId: string): Promise<number[]> {
    if (typeof this.nativeModule.getPreviouslySubmittedSequencesNative !== 'function') {
      return [];
    }
    return this.nativeModule.getPreviouslySubmittedSequencesNative(trackingSessionId);
  }

  async markSequencesSubmitted(trackingSessionId: string, sequences: number[]): Promise<number> {
    if (sequences.length === 0 || typeof this.nativeModule.markSequencesSubmittedNative !== 'function') {
      return 0;
    }
    return this.nativeModule.markSequencesSubmittedNative(trackingSessionId, sequences);
  }

  async getPendingSessionIds(): Promise<string[]> {
    return this.nativeModule.getPendingSessionIdsNative();
  }

  subscribeStateChanged(
    cb: (event: { trackingState: TrackingUiState; reason: string | null; trackingSessionId: string | null }) => void,
  ): () => void {
    if (!this.emitter) return () => undefined;
    const sub = this.emitter.addListener('BasytaLocation:StateChanged', cb);
    return () => sub.remove();
  }

  subscribeTerminalFlushRequested(
    cb: (event: { trackingSessionId: string; orderType: ServiceType; orderId: string; timeoutMs: number }) => void,
  ): () => void {
    if (!this.emitter) return () => undefined;
    const sub = this.emitter.addListener('BasytaLocation:TerminalFlushRequested', cb);
    return () => sub.remove();
  }

  subscribePointBuffered(
    cb: (event: { trackingSessionId: string; locationSequence: number }) => void,
  ): () => void {
    if (!this.emitter) return () => undefined;
    const sub = this.emitter.addListener('BasytaLocation:PointBuffered', cb);
    return () => sub.remove();
  }

  subscribeNetworkChanged(cb: (event: { isConnected: boolean }) => void): () => void {
    if (!this.emitter) return () => undefined;
    const sub = this.emitter.addListener('BasytaLocation:NetworkChanged', cb);
    return () => sub.remove();
  }
}
