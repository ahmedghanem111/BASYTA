import { ServiceType } from '@basyta/shared-types';
import { NativeCaptainLocationCoordinator } from '../tracking/nativeCoordinator';
import { CaptainActiveAssignmentDto } from './captainOrdersApi';

export const TRACKABLE_RIDE_STATUSES = new Set(['ACCEPTED', 'CAPTAIN_ARRIVING', 'IN_PROGRESS']);
export const TRACKABLE_DELIVERY_STATUSES = new Set([
  'ACCEPTED',
  'CAPTAIN_GOING_TO_PICKUP',
  'PACKAGE_PICKED_UP',
  'IN_DELIVERY',
]);
export const TERMINAL_ORDER_STATUSES = new Set([
  'COMPLETED',
  'DELIVERED',
  'CANCELLED',
  'EXPIRED',
]);

export function isTrackableOrderStatus(orderType: ServiceType, status: string): boolean {
  if (orderType === ServiceType.RIDE) {
    return TRACKABLE_RIDE_STATUSES.has(status);
  }
  return TRACKABLE_DELIVERY_STATUSES.has(status);
}

export function isTerminalOrderStatus(status: string): boolean {
  return TERMINAL_ORDER_STATUSES.has(status);
}

export type ReconcileOutcome =
  | 'ACTIVE_RECONCILED'
  | 'TERMINAL_CONFIRMED'
  | 'TRANSIENT_RETRY'
  | 'RETRY_EXHAUSTED'
  | 'AUTH_PAUSED'
  | 'MISMATCH'
  | 'STALE'
  | 'DISPOSED';

export interface ReconcileDiagnostic {
  code: string;
  orderType?: ServiceType;
  orderId?: string;
}

export interface CaptainOrderApiDeps {
  getActiveAssignment: () => Promise<CaptainActiveAssignmentDto | null>;
  acceptOffer: (orderType: ServiceType, orderId: string) => Promise<CaptainActiveAssignmentDto>;
  updateRideStatus: (orderId: string, status: string) => Promise<{ id: string; status: string }>;
  updateDeliveryStatus: (orderId: string, status: string) => Promise<{ id: string; status: string }>;
  completeDelivery: (orderId: string, otpCode: string) => Promise<{ id: string; status: string }>;
}

export interface CaptainOrderLifecycleHooks {
  onOrderTracked?: (orderType: ServiceType, orderId: string) => void;
  onOrderUntracked?: (orderType: ServiceType, orderId: string) => void;
  onAuthPause?: () => Promise<void> | void;
  onDiagnostic?: (diag: ReconcileDiagnostic) => void;
}

export interface CaptainOrderLifecycleOptions {
  maxReconnectAttempts?: number;
  baseRetryDelayMs?: number;
  maxRetryDelayMs?: number;
  randomFn?: () => number;
}

function isAuthError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('CAPTAIN_API_ERROR_401') ||
    msg.includes('CAPTAIN_API_ERROR_403') ||
    msg.includes('UNAUTHORIZED') ||
    msg.includes('SESSION_REVOKED') ||
    msg.includes('TOKEN_EXPIRED')
  );
}

function isValidServiceType(value: unknown): value is ServiceType {
  return value === ServiceType.RIDE || value === ServiceType.DELIVERY;
}

/**
 * Authoritative Captain order lifecycle controller that connects real order state
 * transitions directly to NativeCaptainLocationCoordinator (SQLite-backed) and
 * implements the 5-case Socket.IO reconnect REST reconciliation state machine.
 */
export class CaptainOrderLifecycleController {
  private currentOrder: {
    orderType: ServiceType;
    orderId: string;
    trackingSessionId: string;
  } | null = null;
  private startInFlightKey: string | null = null;
  private readonly terminalHandledKeys = new Set<string>();
  private reconcileEpoch = 0;
  private reconcileInFlight: { epoch: number; promise: Promise<ReconcileOutcome> } | null = null;
  private reconcileRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private reconcileAttempt = 0;
  private authPaused = false;
  private disposed = false;

  private readonly maxReconnectAttempts: number;
  private readonly baseRetryDelayMs: number;
  private readonly maxRetryDelayMs: number;
  private readonly randomFn: () => number;

  constructor(
    private readonly coordinator: NativeCaptainLocationCoordinator,
    private readonly api: CaptainOrderApiDeps,
    private readonly hooks?: CaptainOrderLifecycleHooks,
    options?: CaptainOrderLifecycleOptions,
  ) {
    this.maxReconnectAttempts = options?.maxReconnectAttempts ?? 5;
    this.baseRetryDelayMs = options?.baseRetryDelayMs ?? 1_000;
    this.maxRetryDelayMs = options?.maxRetryDelayMs ?? 30_000;
    this.randomFn = options?.randomFn ?? Math.random;
  }

  getCurrentTrackedOrder() {
    return this.currentOrder ? { ...this.currentOrder } : null;
  }

  isAuthPaused(): boolean {
    return this.authPaused;
  }

  resumeAfterAuthRefresh(): void {
    if (this.disposed) return;
    this.authPaused = false;
    this.reconcileAttempt = 0;
    this.reconcileEpoch += 1;
    this.clearReconcileTimer();
  }

  private recordTerminalHandledKey(key: string): void {
    this.terminalHandledKeys.add(key);
  }

  private clearReconcileTimer(): void {
    if (this.reconcileRetryTimer !== null) {
      clearTimeout(this.reconcileRetryTimer);
      this.reconcileRetryTimer = null;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.reconcileEpoch += 1;
    this.clearReconcileTimer();
    this.terminalHandledKeys.clear();
  }

  async syncActiveAssignment(
    captainId: string | null,
    locale = 'ar',
    isOnline = true,
  ): Promise<CaptainActiveAssignmentDto | null> {
    if (this.disposed || this.authPaused) {
      return null;
    }
    if (!captainId) {
      await this.onAuthRevokedOrSuspended();
      return null;
    }

    let assignment: CaptainActiveAssignmentDto | null;
    try {
      assignment = await this.api.getActiveAssignment();
    } catch (err) {
      if (isAuthError(err)) {
        await this.onAuthRevokedOrSuspended();
        await Promise.resolve(this.hooks?.onAuthPause?.()).catch(() => undefined);
        return null;
      }
      throw err;
    }
    if (this.disposed || this.authPaused) {
      return null;
    }
    if (!assignment) {
      if (this.currentOrder) {
        const prev = this.currentOrder;
        this.currentOrder = null;
        await this.triggerTerminalOnce(prev.orderType, prev.orderId, prev.trackingSessionId, isOnline);
      }
      return null;
    }

    if (assignment.captainId && assignment.captainId !== captainId) {
      this.hooks?.onDiagnostic?.({ code: 'ASSIGNMENT_MISMATCH' });
      return null;
    }

    if (isTerminalOrderStatus(assignment.status)) {
      if (
        this.currentOrder &&
        this.currentOrder.orderType === assignment.orderType &&
        this.currentOrder.orderId === assignment.orderId
      ) {
        const prev = this.currentOrder;
        this.currentOrder = null;
        await this.triggerTerminalOnce(prev.orderType, prev.orderId, prev.trackingSessionId, isOnline);
      }
      return assignment;
    }

    if (isTrackableOrderStatus(assignment.orderType, assignment.status)) {
      const key = `${assignment.orderType}:${assignment.orderId}`;
      if (!this.terminalHandledKeys.has(key)) {
        await this.ensureTrackingStarted(
          assignment.orderType,
          assignment.orderId,
          assignment.captainId ?? captainId,
          locale,
        );
      }
    }

    return assignment;
  }

  async reconcileActiveAssignmentOnReconnect(
    captainId: string | null,
    locale = 'ar',
    isOnline = true,
  ): Promise<ReconcileOutcome> {
    if (this.disposed) return 'DISPOSED';
    if (this.authPaused) return 'AUTH_PAUSED';
    if (this.reconcileInFlight && this.reconcileInFlight.epoch === this.reconcileEpoch) {
      return this.reconcileInFlight.promise;
    }

    this.clearReconcileTimer();
    const epoch = ++this.reconcileEpoch;
    const entry = {
      epoch,
      promise: Promise.resolve('STALE' as ReconcileOutcome),
    };
    entry.promise = this.runReconciliation(epoch, captainId, locale, isOnline).finally(() => {
      if (this.reconcileInFlight === entry) {
        this.reconcileInFlight = null;
      }
    });
    this.reconcileInFlight = entry;
    return entry.promise;
  }

  private isStaleEpoch(epoch: number): boolean {
    return this.disposed || this.authPaused || epoch !== this.reconcileEpoch;
  }

  private async runReconciliation(
    epoch: number,
    captainId: string | null,
    locale: string,
    isOnline: boolean,
  ): Promise<ReconcileOutcome> {
    if (!captainId) {
      return this.handleReconcileAuthFailure();
    }

    let assignment: CaptainActiveAssignmentDto | null;
    try {
      assignment = await this.api.getActiveAssignment();
    } catch (err) {
      if (this.isStaleEpoch(epoch)) {
        return this.disposed ? 'DISPOSED' : this.authPaused ? 'AUTH_PAUSED' : 'STALE';
      }
      if (isAuthError(err)) {
        return this.handleReconcileAuthFailure();
      }
      return this.scheduleReconcileRetry(captainId, locale, isOnline);
    }

    if (this.isStaleEpoch(epoch)) {
      return this.disposed ? 'DISPOSED' : this.authPaused ? 'AUTH_PAUSED' : 'STALE';
    }

    // Case 2: Authoritatively confirmed absence (200 empty body or null)
    if (!assignment) {
      this.reconcileAttempt = 0;
      this.clearReconcileTimer();
      const status = await this.coordinator.getStatus();
      if (this.isStaleEpoch(epoch)) {
        return this.disposed ? 'DISPOSED' : this.authPaused ? 'AUTH_PAUSED' : 'STALE';
      }
      const active = this.currentOrder ?? (status.activeSession
        ? {
            orderType: status.activeSession.orderType,
            orderId: status.activeSession.orderId,
            trackingSessionId: status.activeSession.trackingSessionId,
          }
        : null);
      if (active) {
        this.currentOrder = null;
        await this.triggerTerminalOnce(active.orderType, active.orderId, active.trackingSessionId, isOnline);
      }
      return 'TERMINAL_CONFIRMED';
    }

    // Case 5: Ownership or structure mismatch -> fail closed
    if (
      !isValidServiceType(assignment.orderType) ||
      typeof assignment.orderId !== 'string' ||
      !assignment.orderId.trim() ||
      (assignment.captainId && assignment.captainId !== captainId)
    ) {
      this.reconcileAttempt = 0;
      this.clearReconcileTimer();
      this.hooks?.onDiagnostic?.({ code: 'ASSIGNMENT_MISMATCH' });
      if (
        this.currentOrder &&
        assignment.orderId &&
        this.currentOrder.orderId === assignment.orderId &&
        this.currentOrder.orderType === assignment.orderType
      ) {
        const prev = this.currentOrder;
        this.currentOrder = null;
        this.hooks?.onOrderUntracked?.(prev.orderType, prev.orderId);
        await this.coordinator.onOrderTerminal(prev.orderType, prev.orderId, prev.trackingSessionId, isOnline);
      }
      return 'MISMATCH';
    }

    const orderKey = `${assignment.orderType}:${assignment.orderId}`;

    // Terminal order returned by REST or already handled locally -> never revive
    if (isTerminalOrderStatus(assignment.status) || this.terminalHandledKeys.has(orderKey)) {
      this.reconcileAttempt = 0;
      this.clearReconcileTimer();
      if (
        this.currentOrder &&
        this.currentOrder.orderType === assignment.orderType &&
        this.currentOrder.orderId === assignment.orderId
      ) {
        const prev = this.currentOrder;
        this.currentOrder = null;
        await this.triggerTerminalOnce(prev.orderType, prev.orderId, prev.trackingSessionId, isOnline);
      }
      return this.terminalHandledKeys.has(orderKey) && !isTerminalOrderStatus(assignment.status)
        ? 'STALE'
        : 'TERMINAL_CONFIRMED';
    }

    if (!isTrackableOrderStatus(assignment.orderType, assignment.status)) {
      this.hooks?.onDiagnostic?.({
        code: 'UNTRACKABLE_ORDER_STATUS',
        orderType: assignment.orderType,
        orderId: assignment.orderId,
      });
      return 'MISMATCH';
    }

    // Check local activeSession ownership conflict
    const status = await this.coordinator.getStatus();
    if (this.isStaleEpoch(epoch) || this.terminalHandledKeys.has(orderKey)) {
      return this.disposed ? 'DISPOSED' : this.authPaused ? 'AUTH_PAUSED' : 'STALE';
    }

    const existing = status.activeSession;
    if (existing && existing.captainId !== captainId) {
      this.hooks?.onDiagnostic?.({ code: 'LOCAL_SESSION_OWNERSHIP_MISMATCH' });
      return 'MISMATCH';
    }
    if (
      existing &&
      (existing.orderType !== assignment.orderType || existing.orderId !== assignment.orderId)
    ) {
      // Old local session differs from authoritative backend assignment -> stop old session safely
      if (
        this.currentOrder &&
        this.currentOrder.orderType === existing.orderType &&
        this.currentOrder.orderId === existing.orderId
      ) {
        this.currentOrder = null;
      }
      await this.triggerTerminalOnce(existing.orderType, existing.orderId, existing.trackingSessionId, isOnline);
      if (this.isStaleEpoch(epoch) || this.terminalHandledKeys.has(orderKey)) {
        return this.disposed ? 'DISPOSED' : this.authPaused ? 'AUTH_PAUSED' : 'STALE';
      }
    }

    // Case 1: Active Assignment
    this.reconcileAttempt = 0;
    this.clearReconcileTimer();
    await this.ensureTrackingStarted(
      assignment.orderType,
      assignment.orderId,
      assignment.captainId ?? captainId,
      locale,
      epoch,
    );
    return this.isStaleEpoch(epoch) ? 'STALE' : 'ACTIVE_RECONCILED';
  }

  private async handleReconcileAuthFailure(): Promise<ReconcileOutcome> {
    this.authPaused = true;
    this.reconcileAttempt = 0;
    this.clearReconcileTimer();
    await this.onAuthRevokedOrSuspended();
    await Promise.resolve(this.hooks?.onAuthPause?.()).catch(() => undefined);
    return 'AUTH_PAUSED';
  }

  private scheduleReconcileRetry(captainId: string, locale: string, isOnline: boolean): ReconcileOutcome {
    if (this.disposed) return 'DISPOSED';
    if (this.authPaused) return 'AUTH_PAUSED';

    if (this.reconcileAttempt >= this.maxReconnectAttempts) {
      this.reconcileAttempt = 0;
      this.clearReconcileTimer();
      this.hooks?.onDiagnostic?.({ code: 'RECONCILE_RETRY_EXHAUSTED' });
      return 'RETRY_EXHAUSTED';
    }

    this.reconcileAttempt += 1;
    const exp = Math.min(this.maxRetryDelayMs, this.baseRetryDelayMs * Math.pow(2, this.reconcileAttempt - 1));
    const jitter = Math.floor(Math.min(1_000, exp * 0.25) * this.randomFn());
    const delayMs = Math.min(this.maxRetryDelayMs, exp + jitter);

    this.clearReconcileTimer();
    this.reconcileRetryTimer = setTimeout(() => {
      this.reconcileRetryTimer = null;
      if (!this.disposed && !this.authPaused) {
        void this.reconcileActiveAssignmentOnReconnect(captainId, locale, isOnline).catch(() => undefined);
      }
    }, delayMs);

    return 'TRANSIENT_RETRY';
  }

  async acceptOfferAndStartTracking(
    orderType: ServiceType,
    orderId: string,
    captainId: string,
    locale = 'ar',
  ): Promise<CaptainActiveAssignmentDto> {
    if (this.disposed) {
      throw new Error('CAPTAIN_LIFECYCLE_DISPOSED');
    }
    if (this.authPaused) {
      throw new Error('CAPTAIN_AUTH_PAUSED');
    }
    const accepted = await this.api.acceptOffer(orderType, orderId);
    if (isTrackableOrderStatus(accepted.orderType, accepted.status)) {
      await this.ensureTrackingStarted(
        accepted.orderType,
        accepted.orderId,
        accepted.captainId ?? captainId,
        locale,
      );
    }
    return accepted;
  }

  async transitionOrderStatus(
    orderType: ServiceType,
    orderId: string,
    nextStatus: string,
    captainId: string,
    isOnline = true,
    locale = 'ar',
    otpCode?: string,
  ): Promise<{ id: string; status: string }> {
    if (this.disposed) {
      throw new Error('CAPTAIN_LIFECYCLE_DISPOSED');
    }
    if (this.authPaused) {
      throw new Error('CAPTAIN_AUTH_PAUSED');
    }
    const updated =
      orderType === ServiceType.RIDE
        ? await this.api.updateRideStatus(orderId, nextStatus)
        : nextStatus === 'DELIVERED' && otpCode
          ? await this.api.completeDelivery(orderId, otpCode)
          : await this.api.updateDeliveryStatus(orderId, nextStatus);

    if (isTerminalOrderStatus(updated.status)) {
      this.reconcileEpoch += 1;
      this.clearReconcileTimer();
      const activeSid =
        this.currentOrder?.orderType === orderType && this.currentOrder?.orderId === orderId
          ? this.currentOrder.trackingSessionId
          : (await this.coordinator.getStatus()).activeSession?.trackingSessionId ?? '';
      if (this.currentOrder?.orderType === orderType && this.currentOrder?.orderId === orderId) {
        this.currentOrder = null;
      }
      if (activeSid) {
        await this.triggerTerminalOnce(orderType, orderId, activeSid, isOnline);
      }
    } else if (isTrackableOrderStatus(orderType, updated.status)) {
      await this.ensureTrackingStarted(orderType, orderId, captainId, locale);
    }

    return updated;
  }

  async handleRealtimeTerminalEvent(
    orderType: ServiceType,
    orderId: string,
    status: string,
    isOnline = true,
  ): Promise<boolean> {
    if (!isTerminalOrderStatus(status)) {
      return false;
    }
    this.reconcileEpoch += 1;
    this.clearReconcileTimer();
    const activeSid =
      this.currentOrder?.orderType === orderType && this.currentOrder?.orderId === orderId
        ? this.currentOrder.trackingSessionId
        : (await this.coordinator.getStatus()).activeSession?.trackingSessionId ?? '';
    if (this.currentOrder?.orderType === orderType && this.currentOrder?.orderId === orderId) {
      this.currentOrder = null;
    }
    if (!activeSid) {
      this.recordTerminalHandledKey(`${orderType}:${orderId}`);
      this.hooks?.onOrderUntracked?.(orderType, orderId);
      return false;
    }
    return this.triggerTerminalOnce(orderType, orderId, activeSid, isOnline);
  }

  private async triggerTerminalOnce(
    orderType: ServiceType,
    orderId: string,
    trackingSessionId: string,
    isOnline: boolean,
  ): Promise<boolean> {
    const key = `${orderType}:${orderId}`;
    if (this.terminalHandledKeys.has(key)) {
      return false;
    }
    this.recordTerminalHandledKey(key);
    this.hooks?.onOrderUntracked?.(orderType, orderId);
    await this.coordinator.onOrderTerminal(orderType, orderId, trackingSessionId, isOnline);
    return true;
  }

  async onAuthRevokedOrSuspended(): Promise<void> {
    this.authPaused = true;
    this.reconcileEpoch += 1;
    this.clearReconcileTimer();
    const status = await this.coordinator.getStatus();
    const sid = this.currentOrder?.trackingSessionId ?? status.activeSession?.trackingSessionId;
    if (sid) {
      await this.coordinator.pauseTrackingOnAuthRevoked(sid);
    }
  }

  async ensureTrackingStarted(
    orderType: ServiceType,
    orderId: string,
    captainId: string,
    locale = 'ar',
    expectedEpoch?: number,
  ): Promise<string> {
    const key = `${orderType}:${orderId}`;
    if (this.terminalHandledKeys.has(key) || this.disposed || this.authPaused) {
      return '';
    }
    if (expectedEpoch !== undefined && expectedEpoch !== this.reconcileEpoch) {
      return '';
    }
    if (
      this.currentOrder &&
      this.currentOrder.orderType === orderType &&
      this.currentOrder.orderId === orderId
    ) {
      return this.currentOrder.trackingSessionId;
    }
    if (this.startInFlightKey === key) {
      return this.currentOrder?.trackingSessionId ?? '';
    }

    this.startInFlightKey = key;
    try {
      const status = await this.coordinator.getStatus();
      if (
        this.terminalHandledKeys.has(key) ||
        this.disposed ||
        this.authPaused ||
        (expectedEpoch !== undefined && expectedEpoch !== this.reconcileEpoch)
      ) {
        return '';
      }

      const existingActive = status.activeSession;
      if (
        existingActive &&
        status.trackingState === 'ACTIVE' &&
        existingActive.orderType === orderType &&
        existingActive.orderId === orderId &&
        existingActive.captainId === captainId
      ) {
        this.currentOrder = {
          orderType,
          orderId,
          trackingSessionId: existingActive.trackingSessionId,
        };
        this.hooks?.onOrderTracked?.(orderType, orderId);
        if (status.bufferedCount > 0 && !this.authPaused && !this.disposed && typeof this.coordinator.flushPending === 'function') {
          void this.coordinator.flushPending().catch(() => undefined);
        }
        return existingActive.trackingSessionId;
      }

      const snapshot = await this.coordinator.startTracking(
        orderType,
        orderId,
        captainId,
        locale,
        existingActive && existingActive.orderType === orderType && existingActive.orderId === orderId
          ? existingActive.trackingSessionId
          : undefined,
      );
      if (
        this.terminalHandledKeys.has(key) ||
        this.disposed ||
        this.authPaused ||
        (expectedEpoch !== undefined && expectedEpoch !== this.reconcileEpoch)
      ) {
        return '';
      }
      this.currentOrder = {
        orderType,
        orderId,
        trackingSessionId: snapshot.trackingSessionId,
      };
      this.hooks?.onOrderTracked?.(orderType, orderId);
      if (status.bufferedCount > 0 && !this.authPaused && !this.disposed && typeof this.coordinator.flushPending === 'function') {
        void this.coordinator.flushPending().catch(() => undefined);
      }
      return snapshot.trackingSessionId;
    } finally {
      this.startInFlightKey = null;
    }
  }
}
