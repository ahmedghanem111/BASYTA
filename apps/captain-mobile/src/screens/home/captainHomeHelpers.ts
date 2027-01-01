import { SupportedLocale, translate } from '@basyta/localization';
import { DeliveryPayer, ServiceType } from '@basyta/shared-types';
import { CaptainApiError, CaptainWalletDto } from '../../lib/apiClient';
import {
  CaptainActiveAssignmentDto,
  CaptainOrderOfferDto,
  ServicePointDestinationDto,
} from '../../orders/captainOrdersApi';
import {
  CaptainApprovalStatus,
  CaptainAvailability,
  CaptainProfileActiveAssignmentDto,
  CaptainProfileDto,
} from '../../store/useAppStore';

export const OFFERS_POLL_BASE_INTERVAL_MS = 5_000;
export const OFFERS_POLL_BACKOFF_STEPS_MS = [5_000, 10_000, 15_000] as const;
export const DESTINATIONS_STALE_TIME_MS = 10 * 60 * 1000;
export const DESTINATIONS_GC_TIME_MS = 30 * 60 * 1000;
export const COUNTDOWN_URGENT_SECONDS = 15;

export interface OfferPollingEligibilityInput {
  isAuthenticated: boolean;
  approvalStatus?: CaptainApprovalStatus | string | null;
  availability?: CaptainAvailability | string | null;
  hasActiveAssignment: boolean;
  isFinanciallyRestricted: boolean;
  appState: string;
  isScreenFocused: boolean;
  isMutatingOffer: boolean;
}

export interface ResolvedActiveAssignmentSummary {
  orderType: ServiceType;
  orderId: string;
  assignedAt?: string;
}

export type OfferActionKind = 'accept' | 'decline';

export interface ActiveOfferAction {
  offerId: string;
  kind: OfferActionKind;
}

export interface OfferActionLock {
  tryAcquire: (offerId: string, kind: OfferActionKind) => boolean;
  release: () => void;
  getCurrent: () => ActiveOfferAction | null;
  isBusy: () => boolean;
}

export function createOfferActionLock(): OfferActionLock {
  let current: ActiveOfferAction | null = null;
  return {
    tryAcquire(offerId: string, kind: OfferActionKind) {
      if (current !== null) return false;
      current = { offerId, kind };
      return true;
    },
    release() {
      current = null;
    },
    getCurrent() {
      return current ? { ...current } : null;
    },
    isBusy() {
      return current !== null;
    },
  };
}

/**
 * Isolates LTR tokens (order numbers, GPS coordinates, MM:SS countdowns) with
 * Unicode LRI (U+2066) and PDI (U+2069) so punctuation never reverses in Arabic RTL.
 */
export function isolateLtrForBidi(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  return `\u2066${trimmed}\u2069`;
}

export function isCaptainProfileNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const apiErr = error as CaptainApiError;
  return apiErr.status === 404 || apiErr.code === 'CAPTAIN_PROFILE_NOT_FOUND';
}

export function isWalletFinanciallyRestricted(wallet: CaptainWalletDto | null | undefined): boolean {
  if (!wallet) return false;
  if (wallet.financialRestricted === true) {
    return true;
  }
  if (wallet.debtThreshold?.configured === true && wallet.debtThreshold.amount !== null) {
    const debt = Number(wallet.platformDebt);
    const threshold = Number(wallet.debtThreshold.amount);
    if (Number.isFinite(debt) && Number.isFinite(threshold) && debt > threshold) {
      return true;
    }
  }
  return false;
}

export function mergeAvailabilityIntoProfile(
  previous: CaptainProfileDto | undefined,
  availability: CaptainAvailability,
): CaptainProfileDto | undefined {
  if (!previous) return previous;
  return {
    ...previous,
    availability,
  };
}

export function shouldPollCaptainOffers(input: OfferPollingEligibilityInput): boolean {
  return (
    input.isAuthenticated &&
    input.approvalStatus === 'APPROVED' &&
    input.availability === 'AVAILABLE' &&
    !input.hasActiveAssignment &&
    !input.isFinanciallyRestricted &&
    input.appState === 'active' &&
    input.isScreenFocused &&
    !input.isMutatingOffer
  );
}

export function computeNextPollDelayMs(consecutiveFailures: number): number {
  const normalized = Math.max(0, Math.floor(consecutiveFailures));
  const idx = Math.min(normalized, OFFERS_POLL_BACKOFF_STEPS_MS.length - 1);
  return OFFERS_POLL_BACKOFF_STEPS_MS[idx] ?? OFFERS_POLL_BASE_INTERVAL_MS;
}

export function computeOfferRemainingSeconds(
  expiresAt: string | undefined,
  nowMs: number,
): number {
  if (!expiresAt) return 0;
  const expiryMs = Date.parse(expiresAt);
  if (!Number.isFinite(expiryMs)) return 0;
  const remainingMs = expiryMs - nowMs;
  if (remainingMs <= 0) return 0;
  return Math.ceil(remainingMs / 1000);
}

export function isOfferExpired(expiresAt: string | undefined, nowMs: number): boolean {
  return computeOfferRemainingSeconds(expiresAt, nowMs) <= 0;
}

export function formatCountdownMmSs(remainingSeconds: number): string {
  const clamped = Number.isFinite(remainingSeconds) && remainingSeconds > 0
    ? Math.floor(remainingSeconds)
    : 0;
  const minutes = Math.floor(clamped / 60);
  const seconds = clamped % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function formatCountdownForBidiDisplay(remainingSeconds: number): string {
  return isolateLtrForBidi(formatCountdownMmSs(remainingSeconds));
}

export function indexDestinationsById(
  destinations: ReadonlyArray<ServicePointDestinationDto> | null | undefined,
): Record<string, ServicePointDestinationDto> {
  const map: Record<string, ServicePointDestinationDto> = {};
  if (!Array.isArray(destinations)) return map;
  for (const point of destinations) {
    if (point && typeof point.id === 'string' && point.id.trim().length > 0) {
      map[point.id] = point;
    }
  }
  return map;
}

export function resolveDestinationLabel(
  destinationPointId: string | undefined,
  destinationsById: Record<string, ServicePointDestinationDto>,
  locale: SupportedLocale,
): { label: string; isResolved: boolean } {
  if (destinationPointId && Object.prototype.hasOwnProperty.call(destinationsById, destinationPointId)) {
    const point = destinationsById[destinationPointId];
    const primary = locale === 'ar' ? point.nameAr : point.nameEn;
    const secondary = locale === 'ar' ? point.nameEn : point.nameAr;
    if (typeof primary === 'string' && primary.trim().length > 0) {
      return { label: primary.trim(), isResolved: true };
    }
    if (typeof secondary === 'string' && secondary.trim().length > 0) {
      return { label: secondary.trim(), isResolved: true };
    }
  }
  return {
    label: translate(locale, 'captainApp.offers.destinationFallback'),
    isResolved: false,
  };
}

export function findUnknownDestinationIds(
  offers: ReadonlyArray<CaptainOrderOfferDto>,
  destinationsById: Record<string, ServicePointDestinationDto>,
  alreadyRetriedIds: ReadonlySet<string>,
): string[] {
  const missing: string[] = [];
  const seen = new Set<string>();
  for (const offer of offers) {
    const id = offer.destinationPointId?.trim();
    if (!id || seen.has(id) || alreadyRetriedIds.has(id)) continue;
    if (!Object.prototype.hasOwnProperty.call(destinationsById, id)) {
      seen.add(id);
      missing.push(id);
    }
  }
  return missing;
}

export function formatPickupCoordinates(
  pickupLat: number | undefined,
  pickupLng: number | undefined,
  locale: SupportedLocale,
): string {
  if (
    typeof pickupLat === 'number' &&
    Number.isFinite(pickupLat) &&
    typeof pickupLng === 'number' &&
    Number.isFinite(pickupLng)
  ) {
    return isolateLtrForBidi(`${pickupLat.toFixed(4)}, ${pickupLng.toFixed(4)}`);
  }
  return translate(locale, 'captainApp.offers.pickupUnavailable');
}

export function formatOfferOrderNumber(
  orderNumber: string | undefined,
  orderId: string,
): string {
  if (orderNumber && orderNumber.trim().length > 0) {
    return isolateLtrForBidi(orderNumber.trim());
  }
  const shortRef = orderId.trim().slice(0, 8).toUpperCase();
  return isolateLtrForBidi(shortRef || orderId);
}

export function formatFareDisplay(
  fareAmount: string | undefined,
  currency: string | undefined,
  locale: SupportedLocale,
): string {
  const normalizedAmount = fareAmount && fareAmount.trim().length > 0 ? fareAmount.trim() : '—';
  const currencyLabel =
    !currency || currency.trim().toUpperCase() === 'EGP'
      ? translate(locale, 'financial.currency')
      : currency.trim();
  return `${isolateLtrForBidi(normalizedAmount)} ${currencyLabel}`;
}

export function resolveDeliveryPayerLabel(
  payer: `${DeliveryPayer}` | undefined,
  locale: SupportedLocale,
): string | null {
  if (payer === DeliveryPayer.SENDER) {
    return translate(locale, 'captainApp.offers.payerSender');
  }
  if (payer === DeliveryPayer.RECEIVER) {
    return translate(locale, 'captainApp.offers.payerReceiver');
  }
  return null;
}

/**
 * Merges authoritative active assignment references from GET /captain/orders/active-assignment
 * and GET /captains/me without exposing any fabricated order status.
 */
export function resolveActiveAssignmentSummary(
  activeAssignment: CaptainActiveAssignmentDto | null | undefined,
  profileActiveAssignment: CaptainProfileActiveAssignmentDto | null | undefined,
): ResolvedActiveAssignmentSummary | null {
  if (activeAssignment && activeAssignment.orderId) {
    return {
      orderType: activeAssignment.orderType,
      orderId: activeAssignment.orderId,
      ...(activeAssignment.assignedAt
        ? { assignedAt: activeAssignment.assignedAt }
        : profileActiveAssignment &&
            profileActiveAssignment.orderId === activeAssignment.orderId &&
            profileActiveAssignment.assignedAt
          ? { assignedAt: profileActiveAssignment.assignedAt }
          : {}),
    };
  }
  if (profileActiveAssignment && profileActiveAssignment.orderId) {
    return {
      orderType: profileActiveAssignment.orderType,
      orderId: profileActiveAssignment.orderId,
      ...(profileActiveAssignment.assignedAt ? { assignedAt: profileActiveAssignment.assignedAt } : {}),
    };
  }
  return null;
}

export function extractCaptainErrorCode(error: unknown): string | null {
  if (!error) return null;
  if (typeof error === 'object') {
    const apiErr = error as CaptainApiError;
    if (typeof apiErr.code === 'string' && apiErr.code.trim().length > 0) {
      return apiErr.code.trim();
    }
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim();
  }
  return null;
}

export function isTrackingStartupError(error: unknown): boolean {
  if (error && typeof error === 'object' && typeof (error as CaptainApiError).status === 'number') {
    return false;
  }
  const code = extractCaptainErrorCode(error);
  if (!code) return false;
  if (
    code.startsWith('CAPTAIN_API_') ||
    code === 'CAPTAIN_AUTH_PAUSED' ||
    code === 'CAPTAIN_LIFECYCLE_DISPOSED'
  ) {
    return false;
  }
  const upper = code.toUpperCase();
  return (
    upper.startsWith('BASYTA_LOCATION_') ||
    upper.startsWith('TRACKING_') ||
    upper.includes('LOCATION_PERMISSION') ||
    upper.includes('LOCATION_PROVIDER') ||
    upper.includes('FOREGROUND_SERVICE')
  );
}

export function mapCaptainHomeError(
  error: unknown,
  locale: SupportedLocale,
  context: 'profile' | 'availability' | 'offers' | 'accept' | 'decline',
): string {
  const code = extractCaptainErrorCode(error);
  switch (code) {
    case 'CAPTAIN_FINANCIAL_RESTRICTION':
      return translate(locale, 'errors.captainFinancialRestriction');
    case 'OFFER_EXPIRED':
      return translate(locale, 'captainApp.errors.offerExpired');
    case 'ORDER_ALREADY_TAKEN':
      return translate(locale, 'captainApp.errors.orderAlreadyTaken');
    case 'OFFER_NOT_PENDING':
    case 'OFFER_NOT_FOUND':
      return translate(locale, 'captainApp.errors.offerUnavailable');
    case 'CAPTAIN_BUSY':
      return translate(locale, 'captainApp.errors.captainBusy');
    case 'CAPTAIN_UNAVAILABLE':
      return translate(locale, 'captainApp.errors.captainUnavailable');
    case 'CAPTAIN_NOT_APPROVED':
      return translate(locale, 'captainApp.errors.captainNotApproved');
    case 'ORDER_NOT_FOUND':
      return translate(locale, 'captainApp.errors.orderNotFound');
    case 'CAPTAIN_API_TIMEOUT':
      return translate(locale, 'captainApp.errors.requestTimeout');
    case 'CAPTAIN_AUTH_PAUSED':
    case 'CAPTAIN_LIFECYCLE_DISPOSED':
      return translate(locale, 'captainApp.errors.authPaused');
    default:
      if (context === 'accept' && isTrackingStartupError(error)) {
        return translate(locale, 'captainApp.errors.trackingStartWarning');
      }
      return translate(locale, 'common.errorGeneric');
  }
}

export type PollTimerHandle = ReturnType<typeof setTimeout>;

export interface SequentialOffersPollerOptions {
  fetchOffers: () => Promise<unknown>;
  isEligible: () => boolean;
  onSuccess?: () => void;
  onError?: (error: unknown) => void;
  scheduleTimer?: (fn: () => void, delayMs: number) => PollTimerHandle;
  clearTimer?: (timer: PollTimerHandle) => void;
}

export interface SequentialOffersPoller {
  start: () => void;
  stop: () => void;
  triggerNow: (resetBackoff?: boolean) => Promise<boolean>;
  isInFlight: () => boolean;
  getConsecutiveFailures: () => number;
}

/**
 * Sequential setTimeout-based polling controller with shared in-flight guard and
 * bounded error backoff (5s -> 10s -> 15s). Guarantees zero overlapping offer
 * requests between automatic polling, foreground resume, and manual refresh.
 */
export function createSequentialOffersPoller(
  options: SequentialOffersPollerOptions,
): SequentialOffersPoller {
  const schedule: (fn: () => void, delayMs: number) => PollTimerHandle =
    options.scheduleTimer ?? ((fn, delayMs) => setTimeout(fn, delayMs));
  const clear: (timer: PollTimerHandle) => void =
    options.clearTimer ?? ((id) => clearTimeout(id));

  let active = false;
  let inFlight = false;
  let consecutiveFailures = 0;
  let timer: PollTimerHandle | null = null;

  const clearScheduled = () => {
    if (timer !== null) {
      clear(timer);
      timer = null;
    }
  };

  const scheduleNext = () => {
    clearScheduled();
    if (!active || !options.isEligible()) return;
    const delayMs = computeNextPollDelayMs(consecutiveFailures);
    timer = schedule(() => {
      timer = null;
      if (!active || !options.isEligible()) return;
      void runFetch(false);
    }, delayMs);
  };

  const runFetch = async (resetBackoff: boolean): Promise<boolean> => {
    if (inFlight) return false;
    if (resetBackoff) {
      consecutiveFailures = 0;
    }
    clearScheduled();
    inFlight = true;
    try {
      await options.fetchOffers();
      consecutiveFailures = 0;
      options.onSuccess?.();
      return true;
    } catch (err) {
      consecutiveFailures += 1;
      options.onError?.(err);
      return true;
    } finally {
      inFlight = false;
      if (active && options.isEligible()) {
        scheduleNext();
      }
    }
  };

  return {
    start() {
      if (active) return;
      active = true;
      if (!inFlight && options.isEligible()) {
        scheduleNext();
      }
    },
    stop() {
      active = false;
      clearScheduled();
    },
    triggerNow(resetBackoff = true) {
      return runFetch(resetBackoff);
    },
    isInFlight() {
      return inFlight;
    },
    getConsecutiveFailures() {
      return consecutiveFailures;
    },
  };
}
