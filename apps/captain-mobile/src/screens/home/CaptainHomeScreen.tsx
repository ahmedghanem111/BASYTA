import { SupportedLocale, translate } from '@basyta/localization';
import { QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, AppStateStatus, PixelRatio, StyleSheet, Text, View } from 'react-native';
import {
  BasytaHeader,
  EmptyState,
  ErrorBanner,
  LoadingState,
  PrimaryButton,
  ScreenContainer,
  SecondaryButton,
  SectionHeader,
  StatusBadge,
} from '../../components/ui';
import { resolveHeaderLayout } from '../../components/ui/BasytaHeader';
import { resolveBadgePalette } from '../../components/ui/DataDisplay';
import {
  CaptainWalletDto,
  fetchCaptainProfile,
  fetchCaptainWallet,
  updateCaptainAvailability,
} from '../../lib/apiClient';
import { CaptainOrderLifecycleController } from '../../orders/captainOrderLifecycle';
import {
  CaptainOrderOfferDto,
  declineCaptainOffer,
  fetchCaptainActiveAssignment,
  fetchCaptainOffers,
  fetchDestinationCatalog,
} from '../../orders/captainOrdersApi';
import { CaptainAvailability, CaptainProfileDto, useCaptainStore } from '../../store/useAppStore';
import { captainFont, captainTheme } from '../../theme/theme';
import { getOrCreateOrderLifecycleController } from '../../tracking/trackingRuntime';
import {
  getApprovalLabel,
  getApprovalTone,
  getAvailabilityLabel,
} from '../profile/CaptainProfileScreen';
import {
  ActiveOfferAction,
  createOfferActionLock,
  createSequentialOffersPoller,
  DESTINATIONS_GC_TIME_MS,
  DESTINATIONS_STALE_TIME_MS,
  extractCaptainErrorCode,
  findUnknownDestinationIds,
  formatFareDisplay,
  formatOfferOrderNumber,
  indexDestinationsById,
  isCaptainProfileNotFoundError,
  isOfferExpired,
  isTrackingStartupError,
  isWalletFinanciallyRestricted,
  mapCaptainHomeError,
  mergeAvailabilityIntoProfile,
  OfferActionLock,
  resolveActiveAssignmentSummary,
  SequentialOffersPoller,
  shouldPollCaptainOffers,
} from './captainHomeHelpers';
import { OfferCard, resolveOfferCardVisualMeta } from './OfferCard';

export type OrderLifecycleAcceptController = Pick<
  CaptainOrderLifecycleController,
  'acceptOfferAndStartTracking'
>;

export interface CaptainHomeScreenProps {
  onOpenProfileTab?: () => void;
  onOpenFinanceTab?: () => void;
  getLifecycleController?: () => OrderLifecycleAcceptController;
}

export interface LocalizedBannerDescriptor {
  key: string;
  params?: Record<string, string | number>;
}

export const TRANSIENT_NOTICE_DURATION_MS = 6_000;

export function resolveLocalizedBannerText(
  descriptor: LocalizedBannerDescriptor | null,
  locale: SupportedLocale,
): string | null {
  if (!descriptor) return null;
  let text = translate(locale, descriptor.key);
  if (descriptor.params) {
    for (const [paramKey, paramValue] of Object.entries(descriptor.params)) {
      text = text.replace(new RegExp(`\\{\\{${paramKey}\\}\\}`, 'g'), String(paramValue));
    }
  }
  return text;
}

export function resolveAvailabilityButtonLayout(
  fontScale: number = typeof PixelRatio?.getFontScale === 'function'
    ? PixelRatio.getFontScale()
    : 1,
): { flexBasis: number; stackVertically: boolean } {
  const stackVertically = Number.isFinite(fontScale) && fontScale >= 1.5;
  return {
    flexBasis: stackVertically ? 220 : 132,
    stackVertically,
  };
}

export function syncOffersPollingForEligibility(
  poller: SequentialOffersPoller | null,
  prevEligible: boolean,
  nextEligible: boolean,
): boolean {
  if (!poller) return false;
  if (nextEligible) {
    if (!prevEligible) {
      poller.start();
      void poller.triggerNow(true);
      return true;
    }
    return false;
  }
  poller.stop();
  return false;
}

export interface AvailabilityMutationResult {
  executed: boolean;
  ok: boolean;
  notice?: string;
  noticeKey?: string;
  errorMessage?: string;
  errorKey?: string;
  rawError?: unknown;
}

export async function executeAvailabilityChange(params: {
  nextAvailability: CaptainAvailability;
  currentProfile: CaptainProfileDto | undefined;
  inFlightRef: { current: boolean };
  queryClient: QueryClient;
  locale: SupportedLocale;
  setCaptainProfile: (profile: CaptainProfileDto | null) => void;
  onBecameAvailable?: () => void;
  updateAvailabilityFn?: typeof updateCaptainAvailability;
}): Promise<AvailabilityMutationResult> {
  if (params.inFlightRef.current) {
    return { executed: false, ok: false };
  }
  if (!params.currentProfile || params.currentProfile.approvalStatus !== 'APPROVED') {
    const errorKey = 'captainApp.errors.captainNotApproved';
    return {
      executed: false,
      ok: false,
      errorKey,
      errorMessage: translate(params.locale, errorKey),
    };
  }
  if (params.currentProfile.availability === params.nextAvailability) {
    return { executed: false, ok: true };
  }

  params.inFlightRef.current = true;
  const updateFn = params.updateAvailabilityFn ?? updateCaptainAvailability;
  try {
    const updated = await updateFn(params.nextAvailability);
    const merged = mergeAvailabilityIntoProfile(
      params.queryClient.getQueryData<CaptainProfileDto>(['captain', 'profile']) ??
        params.currentProfile,
      updated.availability,
    );
    if (merged) {
      params.queryClient.setQueryData<CaptainProfileDto>(['captain', 'profile'], merged);
      params.setCaptainProfile(merged);
    }
    await params.queryClient.invalidateQueries({ queryKey: ['captain', 'profile'] });
    if (updated.availability === 'AVAILABLE') {
      params.onBecameAvailable?.();
    }
    const noticeKey =
      updated.availability === 'AVAILABLE'
        ? 'captainApp.home.availabilityUpdatedAvailable'
        : 'captainApp.home.availabilityUpdatedUnavailable';
    return {
      executed: true,
      ok: true,
      noticeKey,
      notice: translate(params.locale, noticeKey),
    };
  } catch (err) {
    return {
      executed: true,
      ok: false,
      rawError: err,
      errorMessage: mapCaptainHomeError(err, params.locale, 'availability'),
    };
  } finally {
    params.inFlightRef.current = false;
  }
}

export interface OfferActionResult {
  executed: boolean;
  ok: boolean;
  notice?: string;
  noticeKey?: string;
  warningMessage?: string;
  warningKey?: string;
  errorMessage?: string;
  errorKey?: string;
  rawError?: unknown;
}

export async function executeAcceptOfferFlow(params: {
  offer: CaptainOrderOfferDto;
  captainId: string | null;
  locale: SupportedLocale;
  nowMs: number;
  isFinanciallyRestricted: boolean;
  actionLock: OfferActionLock;
  queryClient: QueryClient;
  getLifecycleController: () => OrderLifecycleAcceptController;
  onActionStateChange?: (action: ActiveOfferAction | null) => void;
  onRefreshOffers?: () => void;
}): Promise<OfferActionResult> {
  if (!params.actionLock.tryAcquire(params.offer.offerId, 'accept')) {
    return { executed: false, ok: false };
  }

  if (isOfferExpired(params.offer.expiresAt, params.nowMs)) {
    params.actionLock.release();
    params.onRefreshOffers?.();
    const errorKey = 'captainApp.errors.offerExpired';
    return {
      executed: true,
      ok: false,
      errorKey,
      errorMessage: translate(params.locale, errorKey),
    };
  }

  if (params.isFinanciallyRestricted) {
    params.actionLock.release();
    const errorKey = 'errors.captainFinancialRestriction';
    return {
      executed: true,
      ok: false,
      errorKey,
      errorMessage: translate(params.locale, errorKey),
    };
  }

  if (!params.captainId) {
    params.actionLock.release();
    const errorKey = 'captainApp.errors.authPaused';
    return {
      executed: true,
      ok: false,
      errorKey,
      errorMessage: translate(params.locale, errorKey),
    };
  }

  params.onActionStateChange?.({ offerId: params.offer.offerId, kind: 'accept' });
  let errorCode: string | null = null;
  try {
    const controller = params.getLifecycleController();
    await controller.acceptOfferAndStartTracking(
      params.offer.orderType,
      params.offer.orderId,
      params.captainId,
      params.locale,
    );
    const noticeKey = 'captainApp.offers.acceptedNotice';
    return {
      executed: true,
      ok: true,
      noticeKey,
      notice: translate(params.locale, noticeKey),
    };
  } catch (err) {
    errorCode = extractCaptainErrorCode(err);
    if (isTrackingStartupError(err)) {
      const warningKey = 'captainApp.errors.trackingStartWarning';
      return {
        executed: true,
        ok: false,
        warningKey,
        warningMessage: translate(params.locale, warningKey),
      };
    }
    return {
      executed: true,
      ok: false,
      rawError: err,
      errorMessage: mapCaptainHomeError(err, params.locale, 'accept'),
    };
  } finally {
    const invalidations: Array<Promise<unknown>> = [
      params.queryClient.invalidateQueries({ queryKey: ['captain', 'active-assignment'] }),
      params.queryClient.invalidateQueries({ queryKey: ['captain', 'profile'] }),
      params.queryClient.invalidateQueries({ queryKey: ['captain', 'offers'] }),
    ];
    if (errorCode === 'CAPTAIN_FINANCIAL_RESTRICTION') {
      invalidations.push(
        params.queryClient.invalidateQueries({ queryKey: ['captain', 'wallet'] }),
      );
    }
    await Promise.allSettled(invalidations);
    params.actionLock.release();
    params.onActionStateChange?.(null);
  }
}

export async function executeDeclineOfferFlow(params: {
  offer: CaptainOrderOfferDto;
  locale: SupportedLocale;
  actionLock: OfferActionLock;
  queryClient: QueryClient;
  declineOfferFn?: typeof declineCaptainOffer;
  onActionStateChange?: (action: ActiveOfferAction | null) => void;
}): Promise<OfferActionResult> {
  if (!params.actionLock.tryAcquire(params.offer.offerId, 'decline')) {
    return { executed: false, ok: false };
  }

  params.onActionStateChange?.({ offerId: params.offer.offerId, kind: 'decline' });
  const declineFn = params.declineOfferFn ?? declineCaptainOffer;

  try {
    await declineFn(params.offer.orderType, params.offer.orderId);
    params.queryClient.setQueryData<CaptainOrderOfferDto[]>(['captain', 'offers'], (prev) =>
      Array.isArray(prev) ? prev.filter((item) => item.offerId !== params.offer.offerId) : [],
    );
    await params.queryClient.invalidateQueries({ queryKey: ['captain', 'offers'] });
    const noticeKey = 'captainApp.offers.declinedNotice';
    return {
      executed: true,
      ok: true,
      noticeKey,
      notice: translate(params.locale, noticeKey),
    };
  } catch (err) {
    const code = extractCaptainErrorCode(err);
    if (code === 'OFFER_NOT_FOUND' || code === 'OFFER_NOT_PENDING') {
      await params.queryClient.invalidateQueries({ queryKey: ['captain', 'offers'] });
      const warningKey = 'captainApp.errors.offerUnavailable';
      return {
        executed: true,
        ok: false,
        warningKey,
        warningMessage: translate(params.locale, warningKey),
      };
    }
    return {
      executed: true,
      ok: false,
      rawError: err,
      errorMessage: mapCaptainHomeError(err, params.locale, 'decline'),
    };
  } finally {
    params.actionLock.release();
    params.onActionStateChange?.(null);
  }
}

function getTrackingLabelKey(trackingState: string): string {
  switch (trackingState) {
    case 'ACTIVE':
      return 'tracking.stateActive';
    case 'PAUSED_PERMISSION':
      return 'tracking.statePausedPermission';
    case 'PAUSED_PROVIDER':
      return 'tracking.statePausedProvider';
    case 'AUTH_PAUSED':
      return 'tracking.stateAuthPaused';
    case 'RECOVERING':
      return 'tracking.stateRecovering';
    case 'ERROR':
      return 'tracking.stateError';
    default:
      return 'tracking.stateTerminal';
  }
}

export const CaptainHomeScreen: React.FC<CaptainHomeScreenProps> = ({
  onOpenProfileTab,
  onOpenFinanceTab,
  getLifecycleController = getOrCreateOrderLifecycleController,
}) => {
  const { locale, accessToken, captainId, trackingState, captainProfile, setCaptainProfile } =
    useCaptainStore();
  const queryClient = useQueryClient();

  const layout = resolveHeaderLayout(locale);
  const textDirectionStyle = {
    textAlign: layout.textAlign,
    writingDirection: layout.writingDirection,
  };

  const [appState, setAppState] = useState<string>(AppState.currentState ?? 'active');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [isUpdatingAvailability, setIsUpdatingAvailability] = useState(false);
  const [isManualRefreshing, setIsManualRefreshing] = useState(false);
  const [activeAction, setActiveAction] = useState<ActiveOfferAction | null>(null);
  const [actionNotice, setActionNotice] = useState<LocalizedBannerDescriptor | null>(null);
  const [actionWarning, setActionWarning] = useState<LocalizedBannerDescriptor | null>(null);
  const [actionError, setActionError] = useState<
    | { kind: 'key'; descriptor: LocalizedBannerDescriptor }
    | { kind: 'raw'; error: unknown; context: 'availability' | 'accept' | 'decline' }
    | null
  >(null);
  const [offersPollErrorSource, setOffersPollErrorSource] = useState<unknown | null>(null);

  const mountedRef = useRef(true);
  const availabilityLockRef = useRef(false);
  const actionLockRef = useRef<OfferActionLock>(createOfferActionLock());
  const retriedUnknownDestinationIdsRef = useRef<Set<string>>(new Set());
  const destRefetchInFlightRef = useRef(false);
  const expiredRefreshIdsRef = useRef<Set<string>>(new Set());
  const pollerRef = useRef<SequentialOffersPoller | null>(null);
  const isPollingEligibleRef = useRef(false);
  const prevPollingEligibleRef = useRef(false);

  const isAuthenticated = Boolean(accessToken && captainId);

  const profileQuery = useQuery({
    queryKey: ['captain', 'profile'],
    queryFn: fetchCaptainProfile,
    enabled: isAuthenticated,
    staleTime: 30_000,
    retry: false,
  });

  const isProfileNotFound = profileQuery.isError && isCaptainProfileNotFoundError(profileQuery.error);
  const profile = profileQuery.data;
  const isApproved = profile?.approvalStatus === 'APPROVED';

  useEffect(() => {
    if (profileQuery.data) {
      setCaptainProfile(profileQuery.data);
    }
  }, [profileQuery.data, setCaptainProfile]);

  const walletQuery = useQuery<CaptainWalletDto>({
    queryKey: ['captain', 'wallet'],
    queryFn: fetchCaptainWallet,
    enabled: isAuthenticated && isApproved,
    staleTime: 60_000,
    retry: false,
  });

  const activeAssignmentQuery = useQuery({
    queryKey: ['captain', 'active-assignment'],
    queryFn: fetchCaptainActiveAssignment,
    enabled: isAuthenticated && isApproved,
    staleTime: 10_000,
    retry: false,
  });

  const destinationsQuery = useQuery({
    queryKey: ['maps', 'destinations'],
    queryFn: () => fetchDestinationCatalog(),
    enabled: isAuthenticated && isApproved,
    staleTime: DESTINATIONS_STALE_TIME_MS,
    gcTime: DESTINATIONS_GC_TIME_MS,
    retry: false,
  });

  const offersQuery = useQuery({
    queryKey: ['captain', 'offers'],
    queryFn: fetchCaptainOffers,
    enabled: false,
    retry: false,
  });

  const isFinanciallyRestricted = useMemo(
    () => isWalletFinanciallyRestricted(walletQuery.data),
    [walletQuery.data],
  );

  const activeAssignment = useMemo(
    () => resolveActiveAssignmentSummary(activeAssignmentQuery.data, profile?.activeAssignment),
    [activeAssignmentQuery.data, profile?.activeAssignment],
  );

  const offers = useMemo(() => offersQuery.data ?? [], [offersQuery.data]);
  const destinationsById = useMemo(
    () => indexDestinationsById(destinationsQuery.data),
    [destinationsQuery.data],
  );

  const isPollingEligible = shouldPollCaptainOffers({
    isAuthenticated,
    approvalStatus: profile?.approvalStatus,
    availability: profile?.availability,
    hasActiveAssignment: Boolean(activeAssignment),
    isFinanciallyRestricted,
    appState,
    isScreenFocused: true,
    isMutatingOffer: activeAction !== null,
  });
  isPollingEligibleRef.current = isPollingEligible;

  // Keep unmount guard accurate
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      pollerRef.current?.stop();
    };
  }, []);

  // Create sequential poller with shared in-flight lock and bounded error backoff
  const offersRefetchRef = useRef(offersQuery.refetch);
  offersRefetchRef.current = offersQuery.refetch;

  useEffect(() => {
    const poller = createSequentialOffersPoller({
      fetchOffers: async () => {
        const result = await offersRefetchRef.current({ throwOnError: true });
        return result.data;
      },
      isEligible: () => mountedRef.current && isPollingEligibleRef.current,
      onSuccess: () => {
        if (mountedRef.current) {
          setOffersPollErrorSource(null);
          setNowMs(Date.now());
        }
      },
      onError: (err) => {
        if (mountedRef.current) {
          setOffersPollErrorSource(err);
        }
      },
    });
    pollerRef.current = poller;
    return () => {
      prevPollingEligibleRef.current = false;
      poller.stop();
      if (pollerRef.current === poller) {
        pollerRef.current = null;
      }
    };
  }, []);

  // Single owner of initial polling trigger & teardown whenever eligibility changes (K04-V4)
  useEffect(() => {
    const prev = prevPollingEligibleRef.current;
    prevPollingEligibleRef.current = isPollingEligible;
    syncOffersPollingForEligibility(pollerRef.current, prev, isPollingEligible);
  }, [isPollingEligible]);

  // Transient action notice auto-expiration (K04-V1)
  useEffect(() => {
    if (!actionNotice) return;
    const timer = setTimeout(() => {
      if (mountedRef.current) {
        setActionNotice(null);
      }
    }, TRANSIENT_NOTICE_DURATION_MS);
    return () => clearTimeout(timer);
  }, [actionNotice]);

  // Listen to AppState for safe foreground/background transitions
  const prevAppStateRef = useRef<string>(appState);
  useEffect(() => {
    if (typeof AppState?.addEventListener !== 'function') return;
    const sub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      const prevState = prevAppStateRef.current;
      prevAppStateRef.current = nextState;
      if (!mountedRef.current) return;
      setAppState(nextState);
      if (nextState === 'active') {
        setNowMs(Date.now());
        if (prevState !== 'active' && isAuthenticated) {
          void queryClient.invalidateQueries({ queryKey: ['captain', 'profile'] });
          if (isApproved) {
            void queryClient.invalidateQueries({ queryKey: ['captain', 'active-assignment'] });
            void queryClient.invalidateQueries({ queryKey: ['captain', 'wallet'] });
          }
        }
      } else {
        pollerRef.current?.stop();
      }
    });
    return () => {
      sub?.remove?.();
    };
  }, [isApproved, isAuthenticated, queryClient]);

  // Single screen-level 1-second countdown clock (runs only when offers exist and app is active)
  useEffect(() => {
    if (offers.length === 0 || appState !== 'active') {
      return;
    }
    setNowMs(Date.now());
    const intervalId = setInterval(() => {
      if (mountedRef.current) {
        setNowMs(Date.now());
      }
    }, 1_000);
    return () => clearInterval(intervalId);
  }, [offers.length, appState]);

  // Deduplicated expiry-triggered offer reconciliation
  useEffect(() => {
    if (!isPollingEligible || offers.length === 0) return;
    let shouldTrigger = false;
    for (const offer of offers) {
      if (
        isOfferExpired(offer.expiresAt, nowMs) &&
        !expiredRefreshIdsRef.current.has(offer.offerId)
      ) {
        expiredRefreshIdsRef.current.add(offer.offerId);
        shouldTrigger = true;
      }
    }
    if (shouldTrigger) {
      void pollerRef.current?.triggerNow(false);
    }
  }, [isPollingEligible, nowMs, offers]);

  // Bounded single refetch per unknown destinationPointId
  const refetchDestinations = destinationsQuery.refetch;
  useEffect(() => {
    if (!isApproved || offers.length === 0 || !destinationsQuery.isFetched) return;
    const unknownIds = findUnknownDestinationIds(
      offers,
      destinationsById,
      retriedUnknownDestinationIdsRef.current,
    );
    if (unknownIds.length === 0 || destRefetchInFlightRef.current) return;

    for (const id of unknownIds) {
      retriedUnknownDestinationIdsRef.current.add(id);
    }
    destRefetchInFlightRef.current = true;
    void refetchDestinations().finally(() => {
      destRefetchInFlightRef.current = false;
    });
  }, [destinationsById, destinationsQuery.isFetched, isApproved, offers, refetchDestinations]);

  const handleAvailabilityChange = useCallback(
    async (nextAvailability: CaptainAvailability) => {
      setActionError(null);
      setActionWarning(null);
      setActionNotice(null);
      setIsUpdatingAvailability(true);
      try {
        // K04-V4: Do not pass onBecameAvailable here; useEffect([isPollingEligible])
        // owns the single initial offers fetch when availability becomes AVAILABLE.
        const result = await executeAvailabilityChange({
          nextAvailability,
          currentProfile: profile,
          inFlightRef: availabilityLockRef,
          queryClient,
          locale,
          setCaptainProfile,
        });
        if (!mountedRef.current) return;
        if (result.noticeKey) {
          setActionNotice({ key: result.noticeKey });
        }
        if (result.errorKey) {
          setActionError({ kind: 'key', descriptor: { key: result.errorKey } });
        } else if (result.rawError !== undefined) {
          setActionError({ kind: 'raw', error: result.rawError, context: 'availability' });
        }
      } finally {
        if (mountedRef.current) {
          setIsUpdatingAvailability(false);
        }
      }
    },
    [locale, profile, queryClient, setCaptainProfile],
  );

  const handleManualRefresh = useCallback(async () => {
    if (isManualRefreshing) return;
    setIsManualRefreshing(true);
    setOffersPollErrorSource(null);
    try {
      await profileQuery.refetch();
      if (isApproved) {
        await Promise.allSettled([
          walletQuery.refetch(),
          activeAssignmentQuery.refetch(),
        ]);
      }
      if (isPollingEligibleRef.current) {
        await pollerRef.current?.triggerNow(true);
      }
    } finally {
      if (mountedRef.current) {
        setIsManualRefreshing(false);
        setNowMs(Date.now());
      }
    }
  }, [activeAssignmentQuery, isApproved, isManualRefreshing, profileQuery, walletQuery]);

  const handleAcceptOffer = useCallback(
    async (offer: CaptainOrderOfferDto) => {
      setActionError(null);
      setActionWarning(null);
      setActionNotice(null);
      const result = await executeAcceptOfferFlow({
        offer,
        captainId,
        locale,
        nowMs: Date.now(),
        isFinanciallyRestricted,
        actionLock: actionLockRef.current,
        queryClient,
        getLifecycleController,
        onActionStateChange: (next) => {
          if (mountedRef.current) {
            setActiveAction(next);
          }
        },
        onRefreshOffers: () => {
          void pollerRef.current?.triggerNow(true);
        },
      });
      if (!mountedRef.current) return;
      if (result.noticeKey) {
        setActionNotice({ key: result.noticeKey });
      }
      if (result.warningKey) {
        setActionWarning({ key: result.warningKey });
      }
      if (result.errorKey) {
        setActionError({ kind: 'key', descriptor: { key: result.errorKey } });
      } else if (result.rawError !== undefined) {
        setActionError({ kind: 'raw', error: result.rawError, context: 'accept' });
      }
    },
    [captainId, getLifecycleController, isFinanciallyRestricted, locale, queryClient],
  );

  const handleDeclineOffer = useCallback(
    async (offer: CaptainOrderOfferDto) => {
      setActionError(null);
      setActionWarning(null);
      setActionNotice(null);
      const result = await executeDeclineOfferFlow({
        offer,
        locale,
        actionLock: actionLockRef.current,
        queryClient,
        onActionStateChange: (next) => {
          if (mountedRef.current) {
            setActiveAction(next);
          }
        },
      });
      if (!mountedRef.current) return;
      if (result.noticeKey) {
        setActionNotice({ key: result.noticeKey });
      }
      if (result.warningKey) {
        setActionWarning({ key: result.warningKey });
      }
      if (result.errorKey) {
        setActionError({ kind: 'key', descriptor: { key: result.errorKey } });
      } else if (result.rawError !== undefined) {
        setActionError({ kind: 'raw', error: result.rawError, context: 'decline' });
      }
    },
    [locale, queryClient],
  );

  const resolvedActionNotice = resolveLocalizedBannerText(actionNotice, locale);
  const resolvedActionWarning = resolveLocalizedBannerText(actionWarning, locale);
  const resolvedActionError = actionError
    ? actionError.kind === 'key'
      ? resolveLocalizedBannerText(actionError.descriptor, locale)
      : mapCaptainHomeError(actionError.error, locale, actionError.context)
    : null;
  const resolvedOffersPollError =
    offersPollErrorSource !== null
      ? mapCaptainHomeError(offersPollErrorSource, locale, 'offers')
      : null;
  const availabilityButtonLayout = resolveAvailabilityButtonLayout();
  const trackingBadgePalette = resolveBadgePalette(
    trackingState === 'ACTIVE' ? 'turquoise' : 'neutral',
  );

  const vehicleLabel =
    profile?.vehicleType === 'TRICYCLE'
      ? translate(locale, 'captainApp.profile.vehicleTricycle')
      : translate(locale, 'captainApp.profile.vehicleMotorcycle');

  const activeAssignmentVisual = activeAssignment
    ? resolveOfferCardVisualMeta(activeAssignment.orderType)
    : null;

  return (
    <ScreenContainer
      header={
        <BasytaHeader
          title={translate(locale, 'captainApp.nav.home')}
          subtitle={
            profile?.fullName ??
            captainProfile?.fullName ??
            translate(locale, 'captainApp.home.welcome')
          }
          showLanguageToggle
        />
      }
    >
      {resolvedActionNotice ? (
        <View style={captainHomeStyles.noticeBanner} testID="home-action-notice">
          <Text style={[captainHomeStyles.noticeText, textDirectionStyle]}>
            {resolvedActionNotice}
          </Text>
        </View>
      ) : null}

      {resolvedActionWarning ? (
        <View style={captainHomeStyles.warningBanner} testID="home-action-warning">
          <Text style={[captainHomeStyles.warningText, textDirectionStyle]}>
            {resolvedActionWarning}
          </Text>
        </View>
      ) : null}

      {resolvedActionError ? (
        <ErrorBanner
          message={resolvedActionError}
          retryLabel={translate(locale, 'common.retry')}
          onRetry={() => {
            setActionError(null);
            void handleManualRefresh();
          }}
        />
      ) : null}

      {profileQuery.isLoading ? (
        <LoadingState label={translate(locale, 'common.loading')} />
      ) : isProfileNotFound ? (
        <View style={captainHomeStyles.card} testID="home-unapproved-card">
          <Text style={[captainHomeStyles.cardTitle, textDirectionStyle]}>
            {translate(locale, 'captainApp.home.unapprovedTitle')}
          </Text>
          <Text style={[captainHomeStyles.bodyText, textDirectionStyle]}>
            {translate(locale, 'captainApp.home.unapprovedBody')}
          </Text>
          {onOpenProfileTab ? (
            <PrimaryButton
              testID="home-go-profile-button"
              label={translate(locale, 'captainApp.home.goToProfile')}
              onPress={onOpenProfileTab}
            />
          ) : null}
        </View>
      ) : profileQuery.isError ? (
        <ErrorBanner
          message={mapCaptainHomeError(profileQuery.error, locale, 'profile')}
          retryLabel={translate(locale, 'common.retry')}
          onRetry={() => void profileQuery.refetch()}
        />
      ) : profile ? (
        <>
          <View style={captainHomeStyles.card} testID="home-status-card">
            <SectionHeader title={translate(locale, 'captainApp.home.dashboardSectionTitle')} />

            <View style={[captainHomeStyles.rowBetween, { flexDirection: layout.flexDirection }]}>
              <Text style={[captainHomeStyles.labelText, textDirectionStyle]}>
                {translate(locale, 'captainApp.profile.approvalStatus')}
              </Text>
              <StatusBadge
                label={getApprovalLabel(profile.approvalStatus, locale)}
                tone={getApprovalTone(profile.approvalStatus)}
              />
            </View>

            <View style={[captainHomeStyles.rowBetween, { flexDirection: layout.flexDirection }]}>
              <Text style={[captainHomeStyles.labelText, textDirectionStyle]}>
                {translate(locale, 'captainApp.profile.vehicleType')}
              </Text>
              <Text style={[captainHomeStyles.valueText, textDirectionStyle]}>{vehicleLabel}</Text>
            </View>

            <View style={[captainHomeStyles.rowBetween, { flexDirection: layout.flexDirection }]}>
              <Text style={[captainHomeStyles.labelText, textDirectionStyle]}>
                {translate(locale, 'captainApp.profile.availabilityStatus')}
              </Text>
              <StatusBadge
                label={getAvailabilityLabel(profile.availability, locale)}
                tone={profile.availability === 'AVAILABLE' ? 'turquoise' : 'neutral'}
              />
            </View>

            <Text style={[captainHomeStyles.hintText, textDirectionStyle]}>
              {isApproved
                ? translate(locale, 'captainApp.home.availabilityHintApproved')
                : translate(locale, 'captainApp.home.availabilityHintNotApproved')}
            </Text>

            <View
              style={[
                captainHomeStyles.availabilityRow,
                {
                  flexDirection: availabilityButtonLayout.stackVertically
                    ? 'column'
                    : layout.flexDirection,
                },
              ]}
            >
              <View
                style={[
                  captainHomeStyles.availabilityButtonWrap,
                  availabilityButtonLayout.stackVertically
                    ? captainHomeStyles.availabilityButtonWrapStacked
                    : { flexBasis: availabilityButtonLayout.flexBasis },
                ]}
              >
                <SecondaryButton
                  testID="home-availability-available"
                  label={translate(locale, 'captainApp.profile.availabilityAvailable')}
                  selected={profile.availability === 'AVAILABLE'}
                  disabled={!isApproved || isUpdatingAvailability}
                  loading={isUpdatingAvailability && profile.availability !== 'AVAILABLE'}
                  onPress={() => void handleAvailabilityChange('AVAILABLE')}
                />
              </View>
              <View
                style={[
                  captainHomeStyles.availabilityButtonWrap,
                  availabilityButtonLayout.stackVertically
                    ? captainHomeStyles.availabilityButtonWrapStacked
                    : { flexBasis: availabilityButtonLayout.flexBasis },
                ]}
              >
                <SecondaryButton
                  testID="home-availability-unavailable"
                  label={translate(locale, 'captainApp.profile.availabilityUnavailable')}
                  selected={profile.availability === 'UNAVAILABLE'}
                  disabled={!isApproved || isUpdatingAvailability}
                  loading={isUpdatingAvailability && profile.availability !== 'UNAVAILABLE'}
                  onPress={() => void handleAvailabilityChange('UNAVAILABLE')}
                />
              </View>
            </View>

            {!isApproved && onOpenProfileTab ? (
              <PrimaryButton
                testID="home-unapproved-profile-link"
                label={translate(locale, 'captainApp.home.goToProfile')}
                onPress={onOpenProfileTab}
              />
            ) : null}
          </View>

          {isApproved && isFinanciallyRestricted && walletQuery.data ? (
            <View style={captainHomeStyles.restrictionCard} testID="home-financial-restriction">
              <Text style={[captainHomeStyles.restrictionTitle, textDirectionStyle]}>
                {translate(locale, 'financial.financialRestrictionTitle')}
              </Text>
              <Text style={[captainHomeStyles.bodyText, textDirectionStyle]}>
                {translate(locale, 'errors.captainFinancialRestriction')}
              </Text>
              <View style={[captainHomeStyles.rowBetween, { flexDirection: layout.flexDirection }]}>
                <Text style={[captainHomeStyles.labelText, textDirectionStyle]}>
                  {translate(locale, 'captainApp.home.walletDebtSummary')}
                </Text>
                <Text style={[captainHomeStyles.valueText, textDirectionStyle]}>
                  {formatFareDisplay(walletQuery.data.platformDebt, walletQuery.data.currency, locale)}
                </Text>
              </View>
              {walletQuery.data.debtThreshold.configured &&
              walletQuery.data.debtThreshold.amount !== null ? (
                <View
                  style={[captainHomeStyles.rowBetween, { flexDirection: layout.flexDirection }]}
                >
                  <Text style={[captainHomeStyles.labelText, textDirectionStyle]}>
                    {translate(locale, 'captainApp.home.walletThresholdLabel')}
                  </Text>
                  <Text style={[captainHomeStyles.valueText, textDirectionStyle]}>
                    {formatFareDisplay(
                      walletQuery.data.debtThreshold.amount,
                      walletQuery.data.currency,
                      locale,
                    )}
                  </Text>
                </View>
              ) : null}
              <View
                style={[captainHomeStyles.availabilityRow, { flexDirection: layout.flexDirection }]}
              >
                {onOpenFinanceTab ? (
                  <View style={captainHomeStyles.availabilityButtonWrap}>
                    <PrimaryButton
                      testID="home-go-finance-button"
                      label={translate(locale, 'captainApp.home.goToFinance')}
                      onPress={onOpenFinanceTab}
                    />
                  </View>
                ) : null}
                <View style={captainHomeStyles.availabilityButtonWrap}>
                  <SecondaryButton
                    testID="home-recheck-wallet-button"
                    label={translate(locale, 'captainApp.home.refresh')}
                    loading={isManualRefreshing}
                    onPress={() => void handleManualRefresh()}
                  />
                </View>
              </View>
            </View>
          ) : null}

          {isApproved && activeAssignment && activeAssignmentVisual ? (
            <View
              style={[
                captainHomeStyles.activeAssignmentCard,
                { borderColor: activeAssignmentVisual.accentColor },
              ]}
              testID="home-active-assignment-card"
            >
              <View style={[captainHomeStyles.rowBetween, { flexDirection: layout.flexDirection }]}>
                <Text style={[captainHomeStyles.cardTitle, textDirectionStyle]}>
                  {translate(locale, 'captainApp.home.activeAssignmentTitle')}
                </Text>
                <StatusBadge
                  label={translate(locale, activeAssignmentVisual.serviceLabelKey)}
                  tone={activeAssignmentVisual.badgeTone}
                />
              </View>

              <View style={[captainHomeStyles.rowBetween, { flexDirection: layout.flexDirection }]}>
                <Text style={[captainHomeStyles.labelText, textDirectionStyle]}>
                  {translate(locale, 'captainApp.home.activeAssignmentOrderRef')}
                </Text>
                <Text style={[captainHomeStyles.valueText, textDirectionStyle]}>
                  {formatOfferOrderNumber(undefined, activeAssignment.orderId)}
                </Text>
              </View>

              {activeAssignment.assignedAt ? (
                <View
                  style={[captainHomeStyles.rowBetween, { flexDirection: layout.flexDirection }]}
                >
                  <Text style={[captainHomeStyles.labelText, textDirectionStyle]}>
                    {translate(locale, 'captainApp.home.activeAssignmentAssignedAt')}
                  </Text>
                  <Text style={[captainHomeStyles.valueText, textDirectionStyle]}>
                    {activeAssignment.assignedAt}
                  </Text>
                </View>
              ) : null}

              <Text style={[captainHomeStyles.hintText, textDirectionStyle]}>
                {translate(locale, 'captainApp.home.activeAssignmentOffersPaused')}
              </Text>
              <Text style={[captainHomeStyles.bodyText, textDirectionStyle]}>
                {translate(locale, 'captainApp.home.activeAssignmentNextStageHint')}
              </Text>
            </View>
          ) : null}

          <View style={captainHomeStyles.offersSection}>
            <View style={[captainHomeStyles.rowBetween, { flexDirection: layout.flexDirection }]}>
              <View style={captainHomeStyles.sectionHeaderWrap}>
                <SectionHeader title={translate(locale, 'captainApp.offers.sectionTitle')} />
              </View>
              <SecondaryButton
                testID="home-refresh-offers-button"
                label={
                  isManualRefreshing
                    ? translate(locale, 'captainApp.home.refreshing')
                    : translate(locale, 'captainApp.home.refresh')
                }
                disabled={isManualRefreshing}
                loading={isManualRefreshing}
                onPress={() => void handleManualRefresh()}
              />
            </View>

            {!isApproved ? (
              <EmptyState
                title={translate(locale, 'captainApp.home.unapprovedTitle')}
                description={translate(locale, 'captainApp.home.notApprovedOffersGate')}
              />
            ) : activeAssignment ? (
              <EmptyState
                title={translate(locale, 'captainApp.home.activeAssignmentTitle')}
                description={translate(locale, 'captainApp.home.activeAssignmentOffersPaused')}
              />
            ) : isFinanciallyRestricted ? (
              <EmptyState
                title={translate(locale, 'captainApp.offers.restrictedTitle')}
                description={translate(locale, 'captainApp.offers.restrictedBody')}
              />
            ) : profile.availability !== 'AVAILABLE' ? (
              <EmptyState
                title={translate(locale, 'captainApp.offers.unavailableTitle')}
                description={translate(locale, 'captainApp.offers.unavailableBody')}
              />
            ) : (
              <>
                {resolvedOffersPollError ? (
                  <ErrorBanner
                    message={resolvedOffersPollError}
                    retryLabel={translate(locale, 'common.retry')}
                    onRetry={() => void handleManualRefresh()}
                  />
                ) : null}

                {offersQuery.isFetching && offers.length === 0 ? (
                  <LoadingState label={translate(locale, 'captainApp.offers.loading')} />
                ) : offers.length === 0 ? (
                  <EmptyState
                    title={translate(locale, 'captainApp.offers.emptyTitle')}
                    description={translate(locale, 'captainApp.offers.emptyBody')}
                  />
                ) : (
                  <View style={captainHomeStyles.offersList}>
                    {offers.map((offer) => (
                      <OfferCard
                        key={offer.offerId}
                        offer={offer}
                        locale={locale}
                        nowMs={nowMs}
                        destinationsById={destinationsById}
                        activeAction={activeAction}
                        isFinanciallyRestricted={isFinanciallyRestricted}
                        onAccept={(item) => void handleAcceptOffer(item)}
                        onDecline={(item) => void handleDeclineOffer(item)}
                      />
                    ))}
                  </View>
                )}
              </>
            )}
          </View>
        </>
      ) : null}

      <View
        style={[captainHomeStyles.trackingRow, { flexDirection: layout.flexDirection }]}
        testID="home-tracking-status-row"
      >
        <Text style={[captainHomeStyles.labelText, textDirectionStyle]}>
          {translate(locale, 'captainApp.home.trackingLabel')}:
        </Text>
        <View
          testID="home-tracking-status-badge"
          style={[
            captainHomeStyles.trackingBadge,
            { backgroundColor: trackingBadgePalette.bg },
          ]}
        >
          <Text
            style={[
              captainHomeStyles.trackingBadgeText,
              { color: trackingBadgePalette.fg },
              textDirectionStyle,
            ]}
          >
            {translate(locale, getTrackingLabelKey(trackingState))}
          </Text>
        </View>
      </View>
    </ScreenContainer>
  );
};

export const captainHomeStyles = StyleSheet.create({
  card: {
    backgroundColor: captainTheme.colors.surface,
    borderWidth: 1,
    borderColor: captainTheme.colors.border,
    borderRadius: captainTheme.radius.lg,
    padding: captainTheme.spacing.md,
    gap: captainTheme.spacing.sm,
  },
  activeAssignmentCard: {
    backgroundColor: captainTheme.colors.surface,
    borderWidth: 2,
    borderRadius: captainTheme.radius.lg,
    padding: captainTheme.spacing.md,
    gap: captainTheme.spacing.sm,
  },
  restrictionCard: {
    backgroundColor: '#FEF4E6',
    borderWidth: 1,
    borderColor: captainTheme.colors.orange,
    borderRadius: captainTheme.radius.lg,
    padding: captainTheme.spacing.md,
    gap: captainTheme.spacing.sm,
  },
  restrictionTitle: {
    color: captainTheme.colors.navy,
    fontSize: 16,
    ...captainFont('extraBold'),
  },
  noticeBanner: {
    backgroundColor: '#E3F7F6',
    borderWidth: 1,
    borderColor: captainTheme.colors.turquoise,
    borderRadius: captainTheme.radius.md,
    padding: captainTheme.spacing.md,
  },
  noticeText: {
    color: captainTheme.colors.navy,
    fontSize: 14,
    ...captainFont('bold'),
  },
  warningBanner: {
    backgroundColor: '#FEF4E6',
    borderWidth: 1,
    borderColor: captainTheme.colors.golden,
    borderRadius: captainTheme.radius.md,
    padding: captainTheme.spacing.md,
  },
  warningText: {
    color: captainTheme.colors.navy,
    fontSize: 14,
    ...captainFont('bold'),
  },
  cardTitle: {
    flexShrink: 1,
    minWidth: 0,
    color: captainTheme.colors.navy,
    fontSize: 16,
    ...captainFont('extraBold'),
  },
  rowBetween: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: captainTheme.spacing.xs,
  },
  sectionHeaderWrap: {
    flex: 1,
    minWidth: 0,
  },
  labelText: {
    flexShrink: 1,
    minWidth: 0,
    color: captainTheme.colors.textMuted,
    fontSize: 14,
    ...captainFont('semiBold'),
  },
  valueText: {
    flexShrink: 1,
    minWidth: 0,
    color: captainTheme.colors.navy,
    fontSize: 14,
    ...captainFont('bold'),
  },
  bodyText: {
    flexShrink: 1,
    minWidth: 0,
    color: captainTheme.colors.textSecondary,
    fontSize: 14,
    ...captainFont('regular'),
  },
  hintText: {
    flexShrink: 1,
    minWidth: 0,
    color: captainTheme.colors.textMuted,
    fontSize: 13,
    ...captainFont('regular'),
  },
  availabilityRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: captainTheme.spacing.sm,
  },
  availabilityButtonWrap: {
    flexGrow: 1,
    flexBasis: 132,
    minWidth: 0,
  },
  availabilityButtonWrapStacked: {
    flexGrow: 0,
    flexBasis: 'auto',
    width: '100%',
    minWidth: 0,
  },
  offersSection: {
    gap: captainTheme.spacing.sm,
  },
  offersList: {
    gap: captainTheme.spacing.md,
  },
  trackingRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: captainTheme.spacing.sm,
    backgroundColor: captainTheme.colors.surface,
    borderWidth: 1,
    borderColor: captainTheme.colors.border,
    borderRadius: captainTheme.radius.md,
    padding: captainTheme.spacing.md,
  },
  trackingBadge: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    flexShrink: 1,
    minHeight: 36,
    borderRadius: captainTheme.radius.lg,
    paddingHorizontal: captainTheme.spacing.md,
    paddingVertical: 8,
    justifyContent: 'center',
  },
  trackingBadgeText: {
    fontSize: 12,
    lineHeight: 18,
    flexShrink: 1,
    minWidth: 0,
    ...captainFont('bold'),
  },
});
