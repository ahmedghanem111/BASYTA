import * as ReactNative from 'react-native';
import { AppStateStatus, NativeModules } from 'react-native';
import { getCaptainApiBaseUrl, setE2eApiBaseUrlOverride } from '../config/env';
import {
  CaptainOrderLifecycleController,
  isTrackableOrderStatus,
} from '../orders/captainOrderLifecycle';
import {
  acceptCaptainOffer,
  completeDeliveryOrder,
  fetchCaptainActiveAssignment,
  updateDeliveryOrderStatus,
  updateRideOrderStatus,
} from '../orders/captainOrdersApi';
import { useCaptainStore } from '../store/useAppStore';
import { CaptainRealtimeClient } from '../realtime/captainRealtimeClient';
import { ReactNativeBasytaLocationBridge } from './nativeBridge';
import { createFetchBatchTransport, NativeCaptainLocationCoordinator } from './nativeCoordinator';

let coordinatorInstance: NativeCaptainLocationCoordinator | null = null;
let lifecycleInstance: CaptainOrderLifecycleController | null = null;
let realtimeInstance: CaptainRealtimeClient | null = null;
let recoveryInFlight: Promise<'RESUMED' | 'TERMINATED' | 'NONE' | 'DEFERRED'> | null = null;
let pausedForAccessToken: string | null = null;
let appStateSubscription: { remove: () => void } | null = null;
let lastAppState: AppStateStatus = 'active';
let foregroundResumeInFlight: Promise<void> | null = null;
let runtimeGeneration = 0;

export function setE2eBatchApiBaseUrlOverride(url?: string): void {
  setE2eApiBaseUrlOverride(url);
}

export function assertNativeTrackingAvailable(): void {
  if (!NativeModules?.BasytaLocationModule) {
    throw new Error('BASYTA_LOCATION_NATIVE_MODULE_UNAVAILABLE');
  }
}

export function getOrCreateTrackingCoordinator(): NativeCaptainLocationCoordinator {
  assertNativeTrackingAvailable();
  if (coordinatorInstance) {
    return coordinatorInstance;
  }

  const bridge = new ReactNativeBasytaLocationBridge();
  const transport = createFetchBatchTransport(getCaptainApiBaseUrl());
  coordinatorInstance = new NativeCaptainLocationCoordinator(
    bridge,
    transport,
    () => useCaptainStore.getState().accessToken,
    (ev) => {
      useCaptainStore
        .getState()
        .setTrackingStatus(ev.trackingState, ev.reason, ev.trackingSessionId);
    },
  );
  return coordinatorInstance;
}

export function getOrCreateRealtimeClient(): CaptainRealtimeClient {
  if (realtimeInstance) {
    return realtimeInstance;
  }
  realtimeInstance = new CaptainRealtimeClient(
    getCaptainApiBaseUrl(),
    async (ev) => {
      const lifecycle = getOrCreateOrderLifecycleController();
      await lifecycle.handleRealtimeTerminalEvent(ev.orderType, ev.orderId, ev.status, true);
    },
    () => {
      pausedForAccessToken = useCaptainStore.getState().accessToken ?? '__NO_TOKEN__';
      realtimeInstance?.disconnect();
      if (lifecycleInstance) {
        void lifecycleInstance.onAuthRevokedOrSuspended();
      }
    },
    undefined,
    async () => {
      const { accessToken, captainId, locale } = useCaptainStore.getState();
      if (!accessToken || !captainId) return;
      const lifecycle = getOrCreateOrderLifecycleController();
      await lifecycle.reconcileActiveAssignmentOnReconnect(captainId, locale, true);
    },
  );
  return realtimeInstance;
}

export function syncRealtimeConnection(): void {
  const { accessToken, captainId, locale } = useCaptainStore.getState();
  if (!NativeModules?.BasytaLocationModule) {
    return;
  }
  const realtime = getOrCreateRealtimeClient();
  if (accessToken && captainId) {
    if (lifecycleInstance?.isAuthPaused()) {
      if (pausedForAccessToken !== null && accessToken === pausedForAccessToken) {
        return;
      }
      pausedForAccessToken = null;
      coordinatorInstance?.resumeAfterTokenRefresh();
      lifecycleInstance.resumeAfterAuthRefresh();
      realtime.connect(accessToken);
      void lifecycleInstance
        .reconcileActiveAssignmentOnReconnect(captainId, locale, true)
        .catch(() => undefined);
      return;
    }
    pausedForAccessToken = null;
    realtime.connect(accessToken);
  } else {
    pausedForAccessToken = '__NO_TOKEN__';
    realtime.disconnect();
    if (lifecycleInstance) {
      void lifecycleInstance.onAuthRevokedOrSuspended();
    }
  }
}

export function getOrCreateOrderLifecycleController(): CaptainOrderLifecycleController {
  if (lifecycleInstance) {
    return lifecycleInstance;
  }
  const coordinator = getOrCreateTrackingCoordinator();
  const realtime = getOrCreateRealtimeClient();
  lifecycleInstance = new CaptainOrderLifecycleController(
    coordinator,
    {
      getActiveAssignment: fetchCaptainActiveAssignment,
      acceptOffer: acceptCaptainOffer,
      updateRideStatus: updateRideOrderStatus,
      updateDeliveryStatus: updateDeliveryOrderStatus,
      completeDelivery: completeDeliveryOrder,
    },
    {
      onOrderTracked: (orderType, orderId) => {
        realtime.subscribeOrderRoom(orderType, orderId);
      },
      onOrderUntracked: (orderType, orderId) => {
        realtime.leaveOrderRoom(orderType, orderId);
      },
      onAuthPause: () => {
        pausedForAccessToken = useCaptainStore.getState().accessToken ?? '__NO_TOKEN__';
        realtime.disconnect();
      },
    },
  );
  return lifecycleInstance;
}

export async function runStartupRecoveryIfAuthenticated(): Promise<
  'RESUMED' | 'TERMINATED' | 'NONE' | 'DEFERRED'
> {
  if (recoveryInFlight) {
    return recoveryInFlight;
  }

  const { accessToken, captainId, locale } = useCaptainStore.getState();
  if (!accessToken || !captainId || !NativeModules?.BasytaLocationModule) {
    return 'DEFERRED';
  }

  const coordinator = getOrCreateTrackingCoordinator();
  recoveryInFlight = coordinator
    .recoverAfterReboot(async (pending) => {
      const assignment = await fetchCaptainActiveAssignment();
      if (!assignment) return false;
      if (assignment.orderType !== pending.orderType || assignment.orderId !== pending.orderId) {
        return false;
      }
      if (assignment.captainId && assignment.captainId !== captainId) {
        return false;
      }
      return isTrackableOrderStatus(assignment.orderType, assignment.status);
    }, locale)
    .finally(() => {
      recoveryInFlight = null;
    });

  return recoveryInFlight;
}

export async function syncActiveAssignmentIfAuthenticated(): Promise<void> {
  const { accessToken, captainId, locale } = useCaptainStore.getState();
  if (!accessToken || !captainId || !NativeModules?.BasytaLocationModule) {
    console.warn('[BasytaTracking] syncActiveAssignment skipped: missing auth or native module');
    return;
  }
  try {
    const lifecycle = getOrCreateOrderLifecycleController();
    const assignment = await lifecycle.syncActiveAssignment(captainId, locale);
    console.info(
      `[BasytaTracking] syncActiveAssignment result=${assignment ? `${assignment.orderType}:${assignment.status}` : 'NONE'}`,
    );
  } catch (err) {
    console.warn(
      `[BasytaTracking] syncActiveAssignment failed: ${err instanceof Error ? err.message : 'UNKNOWN'}`,
    );
  }
}

export async function handleAppStateChange(nextState: AppStateStatus): Promise<void> {
  const prevState = lastAppState;
  lastAppState = nextState;

  // Background / inactive transitions preserve active tracking, SQLite buffers, and Foreground Service
  if (nextState !== 'active' || prevState === 'active') {
    return;
  }

  if (!NativeModules?.BasytaLocationModule) {
    return;
  }

  const { accessToken, captainId } = useCaptainStore.getState();
  if (!accessToken || !captainId) {
    return;
  }

  if (lifecycleInstance?.isAuthPaused()) {
    return;
  }

  if (foregroundResumeInFlight) {
    return foregroundResumeInFlight;
  }

  const gen = runtimeGeneration;
  foregroundResumeInFlight = (async () => {
    const coordinator = getOrCreateTrackingCoordinator();
    await coordinator.notifyPermissionChanged();
    if (gen !== runtimeGeneration) {
      return;
    }

    const latest = useCaptainStore.getState();
    if (!latest.accessToken || !latest.captainId) {
      return;
    }

    const lifecycle = getOrCreateOrderLifecycleController();
    if (lifecycle.isAuthPaused()) {
      return;
    }

    await lifecycle.reconcileActiveAssignmentOnReconnect(latest.captainId, latest.locale, true);
  })().finally(() => {
    foregroundResumeInFlight = null;
  });

  return foregroundResumeInFlight;
}

export function initializeTrackingRuntime(): () => void {
  if (!NativeModules?.BasytaLocationModule) {
    useCaptainStore
      .getState()
      .setTrackingStatus('ERROR', 'BASYTA_LOCATION_NATIVE_MODULE_UNAVAILABLE', null);
    return () => undefined;
  }

  runtimeGeneration += 1;
  appStateSubscription?.remove();
  appStateSubscription = null;
  const appState = (ReactNative as { AppState?: typeof ReactNative.AppState }).AppState;
  lastAppState = appState?.currentState ?? 'active';

  const coordinator = getOrCreateTrackingCoordinator();
  coordinator.attachNativeListeners();
  syncRealtimeConnection();
  void coordinator.getStatus().then((status) => {
    useCaptainStore
      .getState()
      .setTrackingStatus(
        status.trackingState,
        status.reason,
        status.activeSession?.trackingSessionId ?? null,
      );
  });
  void runStartupRecoveryIfAuthenticated();

  if (typeof appState?.addEventListener === 'function') {
    appStateSubscription = appState.addEventListener('change', (nextState) => {
      void handleAppStateChange(nextState).catch(() => undefined);
    });
  }

  return () => {
    runtimeGeneration += 1;
    appStateSubscription?.remove();
    appStateSubscription = null;
    foregroundResumeInFlight = null;
    lifecycleInstance?.dispose();
    lifecycleInstance = null;
    coordinator.detachNativeListeners();
    coordinatorInstance = null;
    realtimeInstance?.dispose();
    realtimeInstance = null;
    pausedForAccessToken = null;
    setE2eApiBaseUrlOverride(undefined);
  };
}
