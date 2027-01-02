import { DeliveryPayer, ServiceType } from '@basyta/shared-types';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  AppState: {
    currentState: 'active',
    addEventListener: vi.fn(() => ({ remove: vi.fn() })),
  },
  I18nManager: {
    isRTL: false,
    allowRTL: vi.fn(),
    forceRTL: vi.fn(),
  },
  BackHandler: {
    addEventListener: vi.fn(() => ({ remove: vi.fn() })),
  },
  Dimensions: {
    get: vi.fn(() => ({ width: 384, height: 853 })),
  },
  Keyboard: {
    addListener: vi.fn(() => ({ remove: vi.fn() })),
  },
  NativeModules: {},
  NativeEventEmitter: vi.fn(),
  Platform: { OS: 'android' },
  PixelRatio: { getFontScale: vi.fn(() => 1) },
  StyleSheet: { create: <T,>(styles: T) => styles },
  View: 'View',
  Text: 'Text',
  TextInput: 'TextInput',
  TouchableOpacity: 'TouchableOpacity',
  KeyboardAvoidingView: 'KeyboardAvoidingView',
  ScrollView: 'ScrollView',
  StatusBar: 'StatusBar',
  ActivityIndicator: 'ActivityIndicator',
  Modal: 'Modal',
  Pressable: 'Pressable',
  Image: 'Image',
}));

vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: 'SafeAreaView',
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

vi.mock('react-native-image-picker', () => ({
  launchImageLibrary: vi.fn(),
}));

vi.mock('@react-navigation/native', () => ({
  NavigationContainer: 'NavigationContainer',
}));

vi.mock('@react-navigation/native-stack', () => ({
  createNativeStackNavigator: () => ({
    Navigator: 'Navigator',
    Screen: 'Screen',
  }),
}));

import { translate } from '@basyta/localization';
import { PixelRatio } from 'react-native';
import { resolveHeaderFlexDirection, resolveHeaderLayout } from './components/ui/BasytaHeader';
import {
  CaptainApiError,
  CaptainWalletDto,
  fetchCaptainWallet,
  resetCaptainAuthClientForTests,
  updateCaptainAvailability,
} from './lib/apiClient';
import { resolveDirectionalRowLayout } from './navigation/RootNavigator';
import {
  CaptainOrderOfferDto,
  DESTINATIONS_PAGE_LIMIT,
  fetchDestinationCatalog,
  MAX_DESTINATIONS_PAGES,
  normalizeCaptainOffer,
  parseOfferCoordinate,
  ServicePointDestinationDto,
} from './orders/captainOrdersApi';
import {
  captainHomeStyles,
  executeAcceptOfferFlow,
  executeAvailabilityChange,
  executeDeclineOfferFlow,
  resolveAvailabilityButtonLayout,
  resolveLocalizedBannerText,
  syncOffersPollingForEligibility,
  TRANSIENT_NOTICE_DURATION_MS,
} from './screens/home/CaptainHomeScreen';
import {
  computeNextPollDelayMs,
  computeOfferRemainingSeconds,
  createOfferActionLock,
  createSequentialOffersPoller,
  DESTINATIONS_GC_TIME_MS,
  DESTINATIONS_STALE_TIME_MS,
  findUnknownDestinationIds,
  formatCountdownForBidiDisplay,
  formatCountdownMmSs,
  formatFareDisplay,
  formatOfferOrderNumber,
  formatPickupCoordinates,
  indexDestinationsById,
  isCaptainProfileNotFoundError,
  isOfferExpired,
  isWalletFinanciallyRestricted,
  mapCaptainHomeError,
  mergeAvailabilityIntoProfile,
  OFFERS_POLL_BASE_INTERVAL_MS,
  resolveActiveAssignmentSummary,
  resolveDeliveryPayerLabel,
  resolveDestinationLabel,
  shouldPollCaptainOffers,
} from './screens/home/captainHomeHelpers';
import {
  OfferCard,
  offerCardStyles,
  resolveOfferActionsLayout,
  resolveOfferCardVisualMeta,
} from './screens/home/OfferCard';
import { CaptainProfileDto, useCaptainStore } from './store/useAppStore';
import { captainTheme } from './theme/theme';

function makeProfile(overrides: Partial<CaptainProfileDto> = {}): CaptainProfileDto {
  return {
    userId: 'cap-1',
    fullName: 'أحمد الكابتن',
    vehicleType: 'MOTORCYCLE',
    approvalStatus: 'APPROVED',
    availability: 'UNAVAILABLE',
    rejectionReason: null,
    ratingAvg: '4.90',
    user: {
      id: 'cap-1',
      phone: '+201100000201',
      status: 'ACTIVE',
      preferredLang: 'ar',
    },
    documents: [],
    activeAssignment: null,
    ...overrides,
  };
}

function makeWallet(overrides: Partial<CaptainWalletDto> = {}): CaptainWalletDto {
  return {
    captainId: 'cap-1',
    currency: 'EGP',
    economicEntitlements: '500.00',
    directCashCollected: '400.00',
    heldByPlatform: '0.00',
    platformDebt: '50.00',
    netBalance: '450.00',
    totalConfirmedPayments: '0.00',
    financialRestricted: false,
    debtThreshold: {
      configured: true,
      amount: '200.00',
    },
    updatedAt: '2027-01-01T18:00:00.000Z',
    ...overrides,
  };
}

function makeOffer(overrides: Partial<CaptainOrderOfferDto> = {}): CaptainOrderOfferDto {
  return {
    offerId: 'offer-1',
    orderType: ServiceType.RIDE,
    orderId: 'order-ride-1',
    status: 'PENDING',
    orderNumber: 'RD-2027-001',
    fareAmount: '25.00',
    currency: 'EGP',
    pickupLat: 30.715,
    pickupLng: 31.255,
    destinationPointId: 'dest-main-station',
    expiresAt: '2027-01-01T18:01:30.000Z',
    createdAt: '2027-01-01T18:00:00.000Z',
    ...overrides,
  };
}

function makeApiError(status: number, code: string): CaptainApiError {
  const err = new Error(`CAPTAIN_API_ERROR_${status}`) as CaptainApiError;
  err.status = status;
  err.code = code;
  return err;
}

describe('Stage 5A — K-04 Captain Home Dashboard, Profile & Availability', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    resetCaptainAuthClientForTests();
    useCaptainStore.getState().setAuthenticatedSession({
      captainId: 'cap-1',
      accessToken: 'access-tok-1',
      refreshToken: 'refresh-tok-1',
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('sends exact PATCH /captains/me/availability payload', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ userId: 'cap-1', availability: 'AVAILABLE' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const result = await updateCaptainAvailability('AVAILABLE');
    expect(result.availability).toBe('AVAILABLE');

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('/captains/me/availability');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toEqual({ availability: 'AVAILABLE' });
  });

  it('fetches authoritative wallet snapshot via GET /captain/wallet', async () => {
    const walletPayload = makeWallet({ platformDebt: '250.00', financialRestricted: true });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(walletPayload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const wallet = await fetchCaptainWallet();
    expect(wallet.platformDebt).toBe('250.00');
    expect(wallet.financialRestricted).toBe(true);
    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toContain('/captain/wallet');
  });

  it('detects 404 CAPTAIN_PROFILE_NOT_FOUND gracefully', () => {
    expect(isCaptainProfileNotFoundError(makeApiError(404, 'CAPTAIN_PROFILE_NOT_FOUND'))).toBe(true);
    expect(isCaptainProfileNotFoundError(makeApiError(404, 'OTHER'))).toBe(true);
    expect(isCaptainProfileNotFoundError(makeApiError(500, 'INTERNAL_ERROR'))).toBe(false);
    expect(isCaptainProfileNotFoundError(null)).toBe(false);
  });

  it('merges partial PATCH availability into profile cache without losing user/documents and invalidates profile', async () => {
    const queryClient = new QueryClient();
    const initial = makeProfile({ availability: 'UNAVAILABLE' });
    queryClient.setQueryData(['captain', 'profile'], initial);

    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();
    const setCaptainProfile = vi.fn();
    const onBecameAvailable = vi.fn();
    const inFlightRef = { current: false };

    const res = await executeAvailabilityChange({
      nextAvailability: 'AVAILABLE',
      currentProfile: initial,
      inFlightRef,
      queryClient,
      locale: 'ar',
      setCaptainProfile,
      onBecameAvailable,
      updateAvailabilityFn: vi.fn().mockResolvedValue({
        userId: 'cap-1',
        availability: 'AVAILABLE',
      }),
    });

    expect(res.executed).toBe(true);
    expect(res.ok).toBe(true);
    expect(res.notice).toBe(translate('ar', 'captainApp.home.availabilityUpdatedAvailable'));

    const cached = queryClient.getQueryData<CaptainProfileDto>(['captain', 'profile']);
    expect(cached?.availability).toBe('AVAILABLE');
    expect(cached?.fullName).toBe('أحمد الكابتن');
    expect(cached?.user?.phone).toBe('+201100000201');
    expect(cached?.ratingAvg).toBe('4.90');
    expect(setCaptainProfile).toHaveBeenCalledWith(cached);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['captain', 'profile'] });
    expect(onBecameAvailable).toHaveBeenCalledTimes(1);
    expect(inFlightRef.current).toBe(false);
  });

  it('blocks availability toggle for non-approved captains and prevents duplicate concurrent mutations', async () => {
    const queryClient = new QueryClient();
    const inFlightRef = { current: false };

    for (const status of ['PENDING', 'UNDER_REVIEW', 'REJECTED', 'SUSPENDED'] as const) {
      const updateSpy = vi.fn();
      const res = await executeAvailabilityChange({
        nextAvailability: 'AVAILABLE',
        currentProfile: makeProfile({ approvalStatus: status }),
        inFlightRef,
        queryClient,
        locale: 'en',
        setCaptainProfile: vi.fn(),
        updateAvailabilityFn: updateSpy,
      });
      expect(res.executed).toBe(false);
      expect(res.ok).toBe(false);
      expect(updateSpy).not.toHaveBeenCalled();
    }

    // Duplicate mutation guard while first PATCH is still pending
    let resolveFirst!: (val: { userId: string; availability: 'AVAILABLE' }) => void;
    const slowUpdate = vi.fn(
      () =>
        new Promise<{ userId: string; availability: 'AVAILABLE' }>((resolve) => {
          resolveFirst = resolve;
        }),
    );
    const approved = makeProfile({ approvalStatus: 'APPROVED', availability: 'UNAVAILABLE' });
    queryClient.setQueryData(['captain', 'profile'], approved);
    vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();

    const firstPromise = executeAvailabilityChange({
      nextAvailability: 'AVAILABLE',
      currentProfile: approved,
      inFlightRef,
      queryClient,
      locale: 'en',
      setCaptainProfile: vi.fn(),
      updateAvailabilityFn: slowUpdate,
    });
    const secondResult = await executeAvailabilityChange({
      nextAvailability: 'AVAILABLE',
      currentProfile: approved,
      inFlightRef,
      queryClient,
      locale: 'en',
      setCaptainProfile: vi.fn(),
      updateAvailabilityFn: slowUpdate,
    });

    expect(secondResult.executed).toBe(false);
    expect(slowUpdate).toHaveBeenCalledTimes(1);

    resolveFirst({ userId: 'cap-1', availability: 'AVAILABLE' });
    const firstResult = await firstPromise;
    expect(firstResult.ok).toBe(true);
    expect(mergeAvailabilityIntoProfile(undefined, 'AVAILABLE')).toBeUndefined();
  });
});

describe('Stage 5A — Financial Restriction Evaluation', () => {
  it('evaluates financialRestricted flag, configured threshold comparison, and unconfigured threshold safely', () => {
    expect(isWalletFinanciallyRestricted(null)).toBe(false);
    expect(isWalletFinanciallyRestricted(undefined)).toBe(false);

    // Explicit flag
    expect(
      isWalletFinanciallyRestricted(
        makeWallet({ financialRestricted: true, platformDebt: '0.00' }),
      ),
    ).toBe(true);

    // Debt strictly above configured threshold
    expect(
      isWalletFinanciallyRestricted(
        makeWallet({
          financialRestricted: false,
          platformDebt: '200.01',
          debtThreshold: { configured: true, amount: '200.00' },
        }),
      ),
    ).toBe(true);

    // Debt equal to or below threshold -> NOT restricted
    expect(
      isWalletFinanciallyRestricted(
        makeWallet({
          financialRestricted: false,
          platformDebt: '200.00',
          debtThreshold: { configured: true, amount: '200.00' },
        }),
      ),
    ).toBe(false);

    // Unconfigured threshold -> NEVER falsely restrict even with large debt
    expect(
      isWalletFinanciallyRestricted(
        makeWallet({
          financialRestricted: false,
          platformDebt: '9999.00',
          debtThreshold: { configured: false, amount: null },
        }),
      ),
    ).toBe(false);
  });

  it('suppresses offer polling and blocks acceptance while financially restricted', async () => {
    expect(
      shouldPollCaptainOffers({
        isAuthenticated: true,
        approvalStatus: 'APPROVED',
        availability: 'AVAILABLE',
        hasActiveAssignment: false,
        isFinanciallyRestricted: true,
        appState: 'active',
        isScreenFocused: true,
        isMutatingOffer: false,
      }),
    ).toBe(false);

    const queryClient = new QueryClient();
    const acceptSpy = vi.fn();
    const res = await executeAcceptOfferFlow({
      offer: makeOffer(),
      captainId: 'cap-1',
      locale: 'ar',
      nowMs: Date.parse('2027-01-01T18:00:10.000Z'),
      isFinanciallyRestricted: true,
      actionLock: createOfferActionLock(),
      queryClient,
      getLifecycleController: () => ({ acceptOfferAndStartTracking: acceptSpy }),
    });

    expect(res.ok).toBe(false);
    expect(res.errorMessage).toBe(translate('ar', 'errors.captainFinancialRestriction'));
    expect(acceptSpy).not.toHaveBeenCalled();
  });
});

describe('Stage 5A — K-05 Offers, Destination Catalog & Countdown', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('differentiates Ride (Turquoise) vs Delivery (Orange) visual metadata and renders both cards safely', () => {
    const rideMeta = resolveOfferCardVisualMeta(ServiceType.RIDE);
    expect(rideMeta.accentColor).toBe(captainTheme.colors.turquoise);
    expect(rideMeta.badgeTone).toBe('turquoise');
    expect(rideMeta.serviceLabelKey).toBe('services.ride');

    const deliveryMeta = resolveOfferCardVisualMeta(ServiceType.DELIVERY);
    expect(deliveryMeta.accentColor).toBe(captainTheme.colors.orange);
    expect(deliveryMeta.badgeTone).toBe('orange');
    expect(deliveryMeta.serviceLabelKey).toBe('services.delivery');

    const catalog = indexDestinationsById([
      { id: 'dest-main-station', nameAr: 'الموقف الرئيسي', nameEn: 'Main Station' },
    ]);
    const nowMs = Date.parse('2027-01-01T18:00:30.000Z');

    const rideElement = OfferCard({
      offer: makeOffer({ orderType: ServiceType.RIDE }),
      locale: 'ar',
      nowMs,
      destinationsById: catalog,
      activeAction: null,
      isFinanciallyRestricted: false,
      onAccept: vi.fn(),
      onDecline: vi.fn(),
    });
    expect(rideElement).toBeTruthy();

    const deliveryElement = OfferCard({
      offer: makeOffer({
        offerId: 'offer-del-1',
        orderType: ServiceType.DELIVERY,
        orderId: 'order-del-1',
        orderNumber: 'DL-2027-002',
        payer: DeliveryPayer.RECEIVER,
        deliveryDescription: 'كيس أدوية من الصيدلية',
      }),
      locale: 'en',
      nowMs,
      destinationsById: catalog,
      activeAction: null,
      isFinanciallyRestricted: false,
      onAccept: vi.fn(),
      onDecline: vi.fn(),
    });
    expect(deliveryElement).toBeTruthy();
    expect(resolveDeliveryPayerLabel(DeliveryPayer.SENDER, 'ar')).toBe(
      translate('ar', 'captainApp.offers.payerSender'),
    );
    expect(resolveDeliveryPayerLabel(DeliveryPayer.RECEIVER, 'en')).toBe(
      translate('en', 'captainApp.offers.payerReceiver'),
    );
  });

  it('paginates GET /maps/destinations up to limit=100 within bounded max pages and deduplicates', async () => {
    const page1Items: ServicePointDestinationDto[] = Array.from(
      { length: DESTINATIONS_PAGE_LIMIT },
      (_, idx) => ({
        id: `dest-${idx + 1}`,
        nameAr: `وجهة ${idx + 1}`,
        nameEn: `Destination ${idx + 1}`,
      }),
    );
    const page2Items: ServicePointDestinationDto[] = [
      { id: 'dest-100', nameAr: 'وجهة 100', nameEn: 'Destination 100' }, // duplicate
      { id: 'dest-101', nameAr: 'المستشفى المركزي', nameEn: 'Central Hospital' },
    ];

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ items: page1Items, total: 101, page: 1, limit: 100 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ items: page2Items, total: 101, page: 2, limit: 100 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const all = await fetchDestinationCatalog();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('page=1&limit=100');
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain('page=2&limit=100');
    expect(all).toHaveLength(101);
    expect(MAX_DESTINATIONS_PAGES).toBe(10);
    expect(DESTINATIONS_STALE_TIME_MS).toBe(600_000);
    expect(DESTINATIONS_GC_TIME_MS).toBe(1_800_000);
  });

  it('resolves destination localization with alternate-language fallback, single unknown-ID refetch, and never exposes raw UUID', () => {
    const rawUuid = '550e8400-e29b-41d4-a716-446655440000';
    const catalog = indexDestinationsById([
      { id: 'dest-1', nameAr: 'الموقف الرئيسي', nameEn: 'Main Station' },
      { id: 'dest-ar-only', nameAr: 'سوق القرية', nameEn: '' },
      { id: 'dest-en-only', nameAr: '   ', nameEn: 'North Bridge' },
    ]);

    expect(resolveDestinationLabel('dest-1', catalog, 'ar')).toEqual({
      label: 'الموقف الرئيسي',
      isResolved: true,
    });
    expect(resolveDestinationLabel('dest-1', catalog, 'en')).toEqual({
      label: 'Main Station',
      isResolved: true,
    });
    // Alternate language fallback
    expect(resolveDestinationLabel('dest-ar-only', catalog, 'en')).toEqual({
      label: 'سوق القرية',
      isResolved: true,
    });
    expect(resolveDestinationLabel('dest-en-only', catalog, 'ar')).toEqual({
      label: 'North Bridge',
      isResolved: true,
    });

    // Unknown UUID -> localized fallback, NEVER raw UUID
    const fallbackAr = resolveDestinationLabel(rawUuid, catalog, 'ar');
    expect(fallbackAr).toEqual({
      label: translate('ar', 'captainApp.offers.destinationFallback'),
      isResolved: false,
    });
    expect(fallbackAr.label).not.toContain(rawUuid);

    // Bounded single deduplicated refetch per unknown ID
    const retried = new Set<string>();
    const offers = [
      makeOffer({ offerId: 'o1', destinationPointId: rawUuid }),
      makeOffer({ offerId: 'o2', destinationPointId: rawUuid }),
      makeOffer({ offerId: 'o3', destinationPointId: 'dest-1' }),
    ];
    const firstUnknown = findUnknownDestinationIds(offers, catalog, retried);
    expect(firstUnknown).toEqual([rawUuid]);

    retried.add(rawUuid);
    const secondUnknown = findUnknownDestinationIds(offers, catalog, retried);
    expect(secondUnknown).toEqual([]);
  });

  it('computes drift-free countdown from expiresAt - nowMs, clamps at 0, and rejects expired offers synchronously', async () => {
    const expiresAt = '2027-01-01T18:01:30.000Z';
    expect(computeOfferRemainingSeconds(expiresAt, Date.parse('2027-01-01T18:00:00.000Z'))).toBe(90);
    expect(computeOfferRemainingSeconds(expiresAt, Date.parse('2027-01-01T18:01:29.100Z'))).toBe(1);
    expect(computeOfferRemainingSeconds(expiresAt, Date.parse('2027-01-01T18:01:30.000Z'))).toBe(0);
    // Foreground jump past expiry never goes negative
    expect(computeOfferRemainingSeconds(expiresAt, Date.parse('2027-01-01T18:05:00.000Z'))).toBe(0);
    expect(computeOfferRemainingSeconds(undefined, Date.now())).toBe(0);
    expect(isOfferExpired(expiresAt, Date.parse('2027-01-01T18:01:30.000Z'))).toBe(true);
    expect(formatCountdownMmSs(90)).toBe('01:30');
    expect(formatCountdownMmSs(5)).toBe('00:05');
    expect(formatCountdownMmSs(-10)).toBe('00:00');

    // Synchronous expiry rejection inside executeAcceptOfferFlow
    const acceptSpy = vi.fn();
    const refreshOffers = vi.fn();
    const res = await executeAcceptOfferFlow({
      offer: makeOffer({ expiresAt }),
      captainId: 'cap-1',
      locale: 'en',
      nowMs: Date.parse('2027-01-01T18:01:30.000Z'),
      isFinanciallyRestricted: false,
      actionLock: createOfferActionLock(),
      queryClient: new QueryClient(),
      getLifecycleController: () => ({ acceptOfferAndStartTracking: acceptSpy }),
      onRefreshOffers: refreshOffers,
    });

    expect(res.ok).toBe(false);
    expect(res.errorMessage).toBe(translate('en', 'captainApp.errors.offerExpired'));
    expect(acceptSpy).not.toHaveBeenCalled();
    expect(refreshOffers).toHaveBeenCalledTimes(1);
  });
});

describe('Stage 5A — Sequential Polling Lifecycle & Backoff', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('enforces all 8 polling eligibility conditions strictly', () => {
    const base = {
      isAuthenticated: true,
      approvalStatus: 'APPROVED' as const,
      availability: 'AVAILABLE' as const,
      hasActiveAssignment: false,
      isFinanciallyRestricted: false,
      appState: 'active',
      isScreenFocused: true,
      isMutatingOffer: false,
    };

    expect(shouldPollCaptainOffers(base)).toBe(true);
    expect(shouldPollCaptainOffers({ ...base, isAuthenticated: false })).toBe(false);
    expect(shouldPollCaptainOffers({ ...base, approvalStatus: 'PENDING' })).toBe(false);
    expect(shouldPollCaptainOffers({ ...base, availability: 'UNAVAILABLE' })).toBe(false);
    expect(shouldPollCaptainOffers({ ...base, hasActiveAssignment: true })).toBe(false);
    expect(shouldPollCaptainOffers({ ...base, isFinanciallyRestricted: true })).toBe(false);
    expect(shouldPollCaptainOffers({ ...base, appState: 'background' })).toBe(false);
    expect(shouldPollCaptainOffers({ ...base, isScreenFocused: false })).toBe(false);
    expect(shouldPollCaptainOffers({ ...base, isMutatingOffer: true })).toBe(false);
  });

  it('polls sequentially every 5s, prevents overlapping requests with manual refresh, backs off 5s->10s->15s, and cleans up on stop', async () => {
    vi.useFakeTimers();
    expect(OFFERS_POLL_BASE_INTERVAL_MS).toBe(5_000);
    expect(computeNextPollDelayMs(0)).toBe(5_000);
    expect(computeNextPollDelayMs(1)).toBe(10_000);
    expect(computeNextPollDelayMs(2)).toBe(15_000);
    expect(computeNextPollDelayMs(9)).toBe(15_000);

    let eligible = true;
    let shouldFail = false;
    let resolveSlowFetch: (() => void) | null = null;
    const fetchOffers = vi.fn(() => {
      if (resolveSlowFetch !== null) {
        return new Promise<void>((resolve) => {
          resolveSlowFetch = resolve;
        });
      }
      if (shouldFail) {
        return Promise.reject(new Error('NETWORK_FAIL'));
      }
      return Promise.resolve([]);
    });

    const poller = createSequentialOffersPoller({
      fetchOffers,
      isEligible: () => eligible,
    });

    // 1. Eligible 5-second polling
    poller.start();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchOffers).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchOffers).toHaveBeenCalledTimes(2);

    // 2. Non-overlapping guard: slow fetch + manual refresh simultaneously
    let releaseSlow!: () => void;
    fetchOffers.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseSlow = resolve;
        }),
    );
    const manualFirst = poller.triggerNow(true);
    expect(poller.isInFlight()).toBe(true);
    const overlappingSecond = await poller.triggerNow(true);
    expect(overlappingSecond).toBe(false);
    expect(fetchOffers).toHaveBeenCalledTimes(3);

    // Even if 10 seconds elapse while fetch is still pending, no second poll starts
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchOffers).toHaveBeenCalledTimes(3);

    releaseSlow();
    expect(await manualFirst).toBe(true);
    expect(poller.isInFlight()).toBe(false);

    // 3. Error backoff: 5s -> 10s -> 15s cap
    shouldFail = true;
    await vi.advanceTimersByTimeAsync(5_000); // failure #1 -> next delay 10s
    expect(fetchOffers).toHaveBeenCalledTimes(4);
    expect(poller.getConsecutiveFailures()).toBe(1);

    await vi.advanceTimersByTimeAsync(5_000); // only 5s elapsed, must NOT fire yet
    expect(fetchOffers).toHaveBeenCalledTimes(4);

    await vi.advanceTimersByTimeAsync(5_000); // total 10s -> failure #2 -> next delay 15s
    expect(fetchOffers).toHaveBeenCalledTimes(5);
    expect(poller.getConsecutiveFailures()).toBe(2);

    await vi.advanceTimersByTimeAsync(10_000); // only 10s elapsed, must NOT fire yet
    expect(fetchOffers).toHaveBeenCalledTimes(5);

    await vi.advanceTimersByTimeAsync(5_000); // total 15s -> failure #3 -> stays capped at 15s
    expect(fetchOffers).toHaveBeenCalledTimes(6);
    expect(poller.getConsecutiveFailures()).toBe(3);

    // 4. Manual retry success resets backoff back to 5s
    shouldFail = false;
    await poller.triggerNow(true);
    expect(poller.getConsecutiveFailures()).toBe(0);
    expect(fetchOffers).toHaveBeenCalledTimes(7);

    // 5. Stop / background / unmount teardown clears timer completely
    poller.stop();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchOffers).toHaveBeenCalledTimes(7);

    // 6. Foreground resume triggers immediate guarded refresh & restarts 5s cadence
    poller.start();
    await poller.triggerNow(true);
    expect(fetchOffers).toHaveBeenCalledTimes(8);
    eligible = false;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchOffers).toHaveBeenCalledTimes(8);
    poller.stop();
  });
});

describe('Stage 5A — Accept / Decline Flows, Single-Flight Lock & Partial-Success Recovery', () => {
  it('delegates Accept to lifecycle controller, enforces single-flight lock, and invalidates required queries', async () => {
    const queryClient = new QueryClient();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();
    const actionLock = createOfferActionLock();

    let resolveAccept!: (val: {
      orderType: ServiceType;
      orderId: string;
      status: string;
    }) => void;
    const acceptSpy = vi.fn(
      () =>
        new Promise<{ orderType: ServiceType; orderId: string; status: string }>((resolve) => {
          resolveAccept = resolve;
        }),
    );

    const offer1 = makeOffer({ offerId: 'offer-1', orderId: 'order-1' });
    const offer2 = makeOffer({ offerId: 'offer-2', orderId: 'order-2' });
    const nowMs = Date.parse('2027-01-01T18:00:10.000Z');

    const p1 = executeAcceptOfferFlow({
      offer: offer1,
      captainId: 'cap-1',
      locale: 'ar',
      nowMs,
      isFinanciallyRestricted: false,
      actionLock,
      queryClient,
      getLifecycleController: () => ({ acceptOfferAndStartTracking: acceptSpy }),
    });

    // Double accept on same offer -> blocked synchronously
    const dupAccept = await executeAcceptOfferFlow({
      offer: offer1,
      captainId: 'cap-1',
      locale: 'ar',
      nowMs,
      isFinanciallyRestricted: false,
      actionLock,
      queryClient,
      getLifecycleController: () => ({ acceptOfferAndStartTracking: acceptSpy }),
    });
    expect(dupAccept.executed).toBe(false);

    // Simultaneous accept on another offer -> blocked synchronously
    const otherAccept = await executeAcceptOfferFlow({
      offer: offer2,
      captainId: 'cap-1',
      locale: 'ar',
      nowMs,
      isFinanciallyRestricted: false,
      actionLock,
      queryClient,
      getLifecycleController: () => ({ acceptOfferAndStartTracking: acceptSpy }),
    });
    expect(otherAccept.executed).toBe(false);

    // Accept + Decline race -> blocked synchronously
    const declineSpy = vi.fn();
    const raceDecline = await executeDeclineOfferFlow({
      offer: offer1,
      locale: 'ar',
      actionLock,
      queryClient,
      declineOfferFn: declineSpy,
    });
    expect(raceDecline.executed).toBe(false);
    expect(declineSpy).not.toHaveBeenCalled();

    expect(acceptSpy).toHaveBeenCalledTimes(1);
    expect(acceptSpy).toHaveBeenCalledWith(ServiceType.RIDE, 'order-1', 'cap-1', 'ar');

    resolveAccept({ orderType: ServiceType.RIDE, orderId: 'order-1', status: 'ACCEPTED' });
    const res1 = await p1;
    expect(res1.ok).toBe(true);
    expect(actionLock.isBusy()).toBe(false);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['captain', 'active-assignment'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['captain', 'profile'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['captain', 'offers'] });
  });

  it('recovers safely when backend accepts but native tracking startup fails (partial-success recovery)', async () => {
    const queryClient = new QueryClient();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();
    const acceptSpy = vi
      .fn()
      .mockRejectedValue(new Error('BASYTA_LOCATION_PERMISSION_DENIED'));

    const res = await executeAcceptOfferFlow({
      offer: makeOffer(),
      captainId: 'cap-1',
      locale: 'en',
      nowMs: Date.parse('2027-01-01T18:00:10.000Z'),
      isFinanciallyRestricted: false,
      actionLock: createOfferActionLock(),
      queryClient,
      getLifecycleController: () => ({ acceptOfferAndStartTracking: acceptSpy }),
    });

    expect(res.executed).toBe(true);
    expect(res.ok).toBe(false);
    expect(res.errorMessage).toBeUndefined();
    expect(res.warningMessage).toBe(translate('en', 'captainApp.errors.trackingStartWarning'));
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['captain', 'active-assignment'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['captain', 'profile'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['captain', 'offers'] });
  });

  it('invalidates wallet query when Accept fails with CAPTAIN_FINANCIAL_RESTRICTION', async () => {
    const queryClient = new QueryClient();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();
    const acceptSpy = vi
      .fn()
      .mockRejectedValue(makeApiError(403, 'CAPTAIN_FINANCIAL_RESTRICTION'));

    const res = await executeAcceptOfferFlow({
      offer: makeOffer(),
      captainId: 'cap-1',
      locale: 'ar',
      nowMs: Date.parse('2027-01-01T18:00:10.000Z'),
      isFinanciallyRestricted: false,
      actionLock: createOfferActionLock(),
      queryClient,
      getLifecycleController: () => ({ acceptOfferAndStartTracking: acceptSpy }),
    });

    expect(res.ok).toBe(false);
    expect(res.errorMessage).toBe(translate('ar', 'errors.captainFinancialRestriction'));
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['captain', 'wallet'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['captain', 'active-assignment'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['captain', 'profile'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['captain', 'offers'] });
  });

  it('handles Decline optimistic removal and OFFER_NOT_FOUND / OFFER_NOT_PENDING reconciliation', async () => {
    const queryClient = new QueryClient();
    const offer1 = makeOffer({ offerId: 'offer-1', orderId: 'order-1' });
    const offer2 = makeOffer({ offerId: 'offer-2', orderId: 'order-2' });
    queryClient.setQueryData(['captain', 'offers'], [offer1, offer2]);
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();

    const declineSpy = vi
      .fn()
      .mockResolvedValue({ id: 'offer-1', status: 'DECLINED', respondedAt: '2027-01-01T18:00:20Z' });

    const okRes = await executeDeclineOfferFlow({
      offer: offer1,
      locale: 'en',
      actionLock: createOfferActionLock(),
      queryClient,
      declineOfferFn: declineSpy,
    });
    expect(okRes.ok).toBe(true);
    expect(declineSpy).toHaveBeenCalledWith(ServiceType.RIDE, 'order-1');
    expect(queryClient.getQueryData<CaptainOrderOfferDto[]>(['captain', 'offers'])).toEqual([
      offer2,
    ]);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['captain', 'offers'] });

    // Stale offer -> OFFER_NOT_PENDING reconciles and displays localized status warning
    const staleRes = await executeDeclineOfferFlow({
      offer: offer2,
      locale: 'ar',
      actionLock: createOfferActionLock(),
      queryClient,
      declineOfferFn: vi.fn().mockRejectedValue(makeApiError(409, 'OFFER_NOT_PENDING')),
    });
    expect(staleRes.ok).toBe(false);
    expect(staleRes.warningMessage).toBe(translate('ar', 'captainApp.errors.offerUnavailable'));
  });

  it('localizes all operational backend errors cleanly in both AR and EN', () => {
    const cases: Array<[unknown, string]> = [
      [makeApiError(403, 'CAPTAIN_FINANCIAL_RESTRICTION'), 'errors.captainFinancialRestriction'],
      [makeApiError(409, 'OFFER_EXPIRED'), 'captainApp.errors.offerExpired'],
      [makeApiError(409, 'ORDER_ALREADY_TAKEN'), 'captainApp.errors.orderAlreadyTaken'],
      [makeApiError(409, 'OFFER_NOT_PENDING'), 'captainApp.errors.offerUnavailable'],
      [makeApiError(403, 'OFFER_NOT_FOUND'), 'captainApp.errors.offerUnavailable'],
      [makeApiError(409, 'CAPTAIN_BUSY'), 'captainApp.errors.captainBusy'],
      [makeApiError(409, 'CAPTAIN_UNAVAILABLE'), 'captainApp.errors.captainUnavailable'],
      [makeApiError(403, 'CAPTAIN_NOT_APPROVED'), 'captainApp.errors.captainNotApproved'],
      [makeApiError(404, 'ORDER_NOT_FOUND'), 'captainApp.errors.orderNotFound'],
      [new Error('CAPTAIN_API_TIMEOUT'), 'captainApp.errors.requestTimeout'],
      [new Error('CAPTAIN_AUTH_PAUSED'), 'captainApp.errors.authPaused'],
      [new Error('BASYTA_LOCATION_NATIVE_MODULE_UNAVAILABLE'), 'captainApp.errors.trackingStartWarning'],
    ];

    for (const locale of ['ar', 'en'] as const) {
      for (const [err, key] of cases) {
        expect(mapCaptainHomeError(err, locale, 'accept')).toBe(translate(locale, key));
      }
    }
  });
});

describe('Stage 5A — Read-Only Active Assignment, RTL/LTR 4-State Matrix & Accessibility', () => {
  it('exposes only authoritative active assignment fields and never fabricates status', () => {
    const summary = resolveActiveAssignmentSummary(
      {
        orderType: ServiceType.DELIVERY,
        orderId: 'del-order-1234',
        captainId: 'cap-1',
        status: 'ACCEPTED', // synthetic default from fetchCaptainActiveAssignment must NOT leak
        assignedAt: '2027-01-01T18:02:00.000Z',
      },
      null,
    );

    expect(summary).toEqual({
      orderType: ServiceType.DELIVERY,
      orderId: 'del-order-1234',
      assignedAt: '2027-01-01T18:02:00.000Z',
    });
    expect('status' in (summary ?? {})).toBe(false);

    // Fallback to profile.activeAssignment when active-assignment query is null
    const fromProfile = resolveActiveAssignmentSummary(null, {
      captainId: 'cap-1',
      orderType: ServiceType.RIDE,
      orderId: 'ride-order-99',
      assignedAt: '2027-01-01T18:03:00.000Z',
    });
    expect(fromProfile).toEqual({
      orderType: ServiceType.RIDE,
      orderId: 'ride-order-99',
      assignedAt: '2027-01-01T18:03:00.000Z',
    });
  });

  it('verifies all 4 (locale, nativeIsRtl) combinations, bidi isolation, and font_scale 2.0 layout rules', () => {
    // 1. All 4 XOR direction combinations
    expect(resolveHeaderFlexDirection('ar', true)).toBe('row');
    expect(resolveHeaderFlexDirection('ar', false)).toBe('row-reverse');
    expect(resolveHeaderFlexDirection('en', true)).toBe('row-reverse');
    expect(resolveHeaderFlexDirection('en', false)).toBe('row');

    expect(resolveHeaderLayout('ar', true).textAlign).toBe('left');
    expect(resolveHeaderLayout('ar', false).textAlign).toBe('right');
    expect(resolveHeaderLayout('en', true).textAlign).toBe('right');
    expect(resolveHeaderLayout('en', false).textAlign).toBe('left');

    expect(resolveDirectionalRowLayout('ar', true).visualLeftToRightTabIds).toEqual([
      'profile',
      'finance',
      'home',
    ]);
    expect(resolveDirectionalRowLayout('ar', false).visualLeftToRightTabIds).toEqual([
      'profile',
      'finance',
      'home',
    ]);
    expect(resolveDirectionalRowLayout('en', true).visualLeftToRightTabIds).toEqual([
      'home',
      'finance',
      'profile',
    ]);
    expect(resolveDirectionalRowLayout('en', false).visualLeftToRightTabIds).toEqual([
      'home',
      'finance',
      'profile',
    ]);

    // 2. Bidi isolation on coordinates, order numbers, countdowns, and fares
    const coords = formatPickupCoordinates(30.715, 31.255, 'ar');
    expect(coords).toBe('\u206630.7150, 31.2550\u2069');
    expect(formatPickupCoordinates(undefined, undefined, 'en')).toBe(
      translate('en', 'captainApp.offers.pickupUnavailable'),
    );

    const orderNum = formatOfferOrderNumber('RD-2027-001', 'order-uuid');
    expect(orderNum).toBe('\u2066RD-2027-001\u2069');

    const timer = formatCountdownForBidiDisplay(75);
    expect(timer).toBe('\u206601:15\u2069');

    expect(formatFareDisplay('35.00', 'EGP', 'ar')).toBe('\u206635.00\u2069 ج.م');
    expect(formatFareDisplay('35.00', 'EGP', 'en')).toBe('\u206635.00\u2069 EGP');

    // 3. Font scale 2.0 accessibility layout invariants (flexWrap, minWidth: 0, flexShrink: 1)
    expect(offerCardStyles.headerRow.flexWrap).toBe('wrap');
    expect(offerCardStyles.metaRow.flexWrap).toBe('wrap');
    expect(offerCardStyles.actionsRow.flexWrap).toBe('wrap');
    expect(offerCardStyles.metaLabel.flexShrink).toBe(1);
    expect(offerCardStyles.metaLabel.minWidth).toBe(0);
    expect(offerCardStyles.detailPrimary.flexShrink).toBe(1);
    expect(offerCardStyles.detailPrimary.minWidth).toBe(0);

    expect(captainHomeStyles.rowBetween.flexWrap).toBe('wrap');
    expect(captainHomeStyles.availabilityRow.flexWrap).toBe('wrap');
    expect(captainHomeStyles.trackingRow.flexWrap).toBe('wrap');
    expect(captainHomeStyles.labelText.flexShrink).toBe(1);
    expect(captainHomeStyles.labelText.minWidth).toBe(0);
  });
});

describe('Stage 5A — K-04 Micro-Polish Regressions (K04-V1, K04-V2, K04-V3, K04-V4)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('K04-V1: stores notice localization key so AR->EN and EN->AR re-translate immediately, supports interpolation, and expires after duration', async () => {
    vi.useFakeTimers();
    const queryClient = new QueryClient();
    const initial = makeProfile({ availability: 'AVAILABLE' });
    queryClient.setQueryData(['captain', 'profile'], initial);
    vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();

    // Trigger availability notice in Arabic
    const result = await executeAvailabilityChange({
      nextAvailability: 'UNAVAILABLE',
      currentProfile: initial,
      inFlightRef: { current: false },
      queryClient,
      locale: 'ar',
      setCaptainProfile: vi.fn(),
      updateAvailabilityFn: vi.fn().mockResolvedValue({
        userId: 'cap-1',
        availability: 'UNAVAILABLE',
      }),
    });

    expect(result.noticeKey).toBe('captainApp.home.availabilityUpdatedUnavailable');
    const descriptor = { key: result.noticeKey! };

    // Live translation switches immediately AR -> EN -> AR without stale string
    expect(resolveLocalizedBannerText(descriptor, 'ar')).toBe(
      translate('ar', 'captainApp.home.availabilityUpdatedUnavailable'),
    );
    expect(resolveLocalizedBannerText(descriptor, 'en')).toBe(
      translate('en', 'captainApp.home.availabilityUpdatedUnavailable'),
    );
    expect(resolveLocalizedBannerText(descriptor, 'ar')).toBe(
      translate('ar', 'captainApp.home.availabilityUpdatedUnavailable'),
    );
    expect(resolveLocalizedBannerText(null, 'en')).toBeNull();

    // Transient expiration timer behavior
    expect(TRANSIENT_NOTICE_DURATION_MS).toBe(6_000);
    let visible: { key: string } | null = descriptor;
    const timer = setTimeout(() => {
      visible = null;
    }, TRANSIENT_NOTICE_DURATION_MS);
    await vi.advanceTimersByTimeAsync(5_999);
    expect(visible).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(visible).toBeNull();
    clearTimeout(timer);
  });

  it('K04-V2: stacks availability buttons full-width at font_scale >= 1.5 (including 2.0) while keeping side-by-side at 1.0', () => {
    expect(resolveAvailabilityButtonLayout(1.0)).toEqual({
      flexBasis: 132,
      stackVertically: false,
    });
    expect(resolveAvailabilityButtonLayout(1.3)).toEqual({
      flexBasis: 132,
      stackVertically: false,
    });
    expect(resolveAvailabilityButtonLayout(1.5)).toEqual({
      flexBasis: 220,
      stackVertically: true,
    });
    expect(resolveAvailabilityButtonLayout(2.0)).toEqual({
      flexBasis: 220,
      stackVertically: true,
    });
    expect(captainHomeStyles.availabilityButtonWrapStacked.width).toBe('100%');
    expect(captainHomeStyles.availabilityRow.flexWrap).toBe('wrap');
  });

  it('K04-V3: gives tracking status badge generous vertical padding, minHeight, lineHeight, and safe multi-line wrapping at font_scale 2.0', () => {
    expect(captainHomeStyles.trackingBadge.paddingVertical).toBeGreaterThanOrEqual(8);
    expect(captainHomeStyles.trackingBadge.minHeight).toBeGreaterThanOrEqual(36);
    expect(captainHomeStyles.trackingBadge.maxWidth).toBe('100%');
    expect(captainHomeStyles.trackingBadge.flexShrink).toBe(1);
    expect(captainHomeStyles.trackingBadgeText.lineHeight).toBeGreaterThanOrEqual(18);
    expect(captainHomeStyles.trackingBadgeText.flexShrink).toBe(1);
    expect(captainHomeStyles.trackingBadgeText.minWidth).toBe(0);
  });

  it('K04-V4: issues exactly one initial offers fetch on UNAVAILABLE->AVAILABLE, avoids duplicate triggers, stops on UNAVAILABLE/background, resumes on foreground, and shares manual refresh lock', async () => {
    vi.useFakeTimers();
    let eligible = false;
    let releaseSlowFetch: (() => void) | null = null;
    const fetchOffers = vi.fn(() => {
      if (releaseSlowFetch !== null) {
        return new Promise<void>((resolve) => {
          releaseSlowFetch = resolve;
        });
      }
      return Promise.resolve([]);
    });

    const poller = createSequentialOffersPoller({
      fetchOffers,
      isEligible: () => eligible,
    });

    // 1. Transition UNAVAILABLE -> AVAILABLE (false -> true): exactly ONE immediate fetch
    eligible = true;
    const triggered1 = syncOffersPollingForEligibility(poller, false, true);
    expect(triggered1).toBe(true);
    await Promise.resolve();
    expect(fetchOffers).toHaveBeenCalledTimes(1);

    // 2. Simultaneous / redundant re-render while still eligible (true -> true): ZERO duplicate fetch
    const triggeredDup = syncOffersPollingForEligibility(poller, true, true);
    expect(triggeredDup).toBe(false);
    await Promise.resolve();
    expect(fetchOffers).toHaveBeenCalledTimes(1);

    // 3. Sequential 5s polling continues cleanly
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchOffers).toHaveBeenCalledTimes(2);

    // 4. Manual refresh shares in-flight lock (zero overlap)
    let resolveInFlight!: () => void;
    fetchOffers.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveInFlight = resolve;
        }),
    );
    const manualA = poller.triggerNow(true);
    expect(poller.isInFlight()).toBe(true);
    const manualB = await poller.triggerNow(true);
    expect(manualB).toBe(false);
    expect(fetchOffers).toHaveBeenCalledTimes(3);
    resolveInFlight();
    await manualA;

    // 5. Background / UNAVAILABLE (true -> false) stops polling immediately
    eligible = false;
    syncOffersPollingForEligibility(poller, true, false);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchOffers).toHaveBeenCalledTimes(3);

    // 6. Foreground resume (false -> true) triggers exactly ONE immediate refresh
    eligible = true;
    const triggeredResume = syncOffersPollingForEligibility(poller, false, true);
    expect(triggeredResume).toBe(true);
    await Promise.resolve();
    expect(fetchOffers).toHaveBeenCalledTimes(4);

    poller.stop();
  });
});

interface MockReactElement {
  type?: unknown;
  props?: Record<string, unknown> & { children?: unknown; testID?: string; style?: unknown };
}

function findElementByTestId(node: unknown, testID: string): MockReactElement | null {
  if (!node || typeof node !== 'object') {
    return null;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findElementByTestId(item, testID);
      if (found) return found;
    }
    return null;
  }
  const element = node as MockReactElement;
  if (element.props?.testID === testID) {
    return element;
  }
  if (element.props && 'children' in element.props) {
    return findElementByTestId(element.props.children, testID);
  }
  return null;
}

function flattenStyle(style: unknown): Record<string, unknown> {
  if (!style) return {};
  if (Array.isArray(style)) {
    return style.reduce<Record<string, unknown>>(
      (acc, entry) => ({ ...acc, ...flattenStyle(entry) }),
      {},
    );
  }
  if (typeof style === 'object') {
    return style as Record<string, unknown>;
  }
  return {};
}

describe('Stage 5A — K05 Micro-Fix Regressions (K05-BUG-01, K05-UI-01, K05-UI-02)', () => {
  afterEach(() => {
    vi.mocked(PixelRatio.getFontScale).mockReturnValue(1);
  });

  describe('K05-BUG-01 — Decimal coordinate parsing and offer normalization', () => {
    it('parses valid finite numbers, Prisma Decimal strings, trimmed strings, zero, negatives, and WGS-84 bounds', () => {
      expect(parseOfferCoordinate(30.715, -90, 90)).toBe(30.715);
      expect(parseOfferCoordinate('30.7150000', -90, 90)).toBe(30.715);
      expect(parseOfferCoordinate(' 31.2550000 ', -180, 180)).toBe(31.255);
      expect(parseOfferCoordinate('  +30.716  ', -90, 90)).toBe(30.716);
      expect(parseOfferCoordinate('.5', -90, 90)).toBe(0.5);
      expect(parseOfferCoordinate('30.', -90, 90)).toBe(30);

      // Zero and negative values
      expect(parseOfferCoordinate(0, -90, 90)).toBe(0);
      expect(parseOfferCoordinate(-0, -90, 90)).toBe(0);
      expect(Object.is(parseOfferCoordinate('-0', -90, 90), 0)).toBe(true);
      expect(parseOfferCoordinate('0.0000000', -180, 180)).toBe(0);
      expect(parseOfferCoordinate(-33.8688, -90, 90)).toBe(-33.8688);
      expect(parseOfferCoordinate('-122.4194000', -180, 180)).toBe(-122.4194);

      // Exact WGS-84 limits
      expect(parseOfferCoordinate(-90, -90, 90)).toBe(-90);
      expect(parseOfferCoordinate(90, -90, 90)).toBe(90);
      expect(parseOfferCoordinate('-90', -90, 90)).toBe(-90);
      expect(parseOfferCoordinate('90.0000000', -90, 90)).toBe(90);
      expect(parseOfferCoordinate(-180, -180, 180)).toBe(-180);
      expect(parseOfferCoordinate(180, -180, 180)).toBe(180);
      expect(parseOfferCoordinate('-180', -180, 180)).toBe(-180);
      expect(parseOfferCoordinate('180.0000000', -180, 180)).toBe(180);
    });

    it('rejects null, undefined, empty/whitespace, non-finite, malformed, scientific, hex, booleans, objects, arrays, and out-of-range values', () => {
      const invalidLatInputs: unknown[] = [
        null,
        undefined,
        '',
        '   ',
        '\t\n',
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        'NaN',
        'Infinity',
        '-Infinity',
        '30.7abc',
        'abc30.7',
        '30.7.1',
        '.',
        '+',
        '-',
        '1e5',
        '1.5e-2',
        '3.0715E1',
        '0x10',
        '0X1F',
        '0b101',
        '0o17',
        true,
        false,
        {},
        { value: 30.7 },
        [],
        [30.7],
        90.0001,
        -90.0001,
        '90.0001',
        '-90.0001',
      ];

      for (const bad of invalidLatInputs) {
        expect(parseOfferCoordinate(bad, -90, 90)).toBeUndefined();
      }

      expect(parseOfferCoordinate(180.0001, -180, 180)).toBeUndefined();
      expect(parseOfferCoordinate(-180.0001, -180, 180)).toBeUndefined();
      expect(parseOfferCoordinate('180.0001', -180, 180)).toBeUndefined();
      expect(parseOfferCoordinate('-180.0001', -180, 180)).toBeUndefined();
    });

    it('normalizes Prisma Decimal string coordinates on both RIDE and DELIVERY offers and formats them cleanly', () => {
      const rideOffer = normalizeCaptainOffer({
        id: 'offer-ride-decimal',
        orderType: ServiceType.RIDE,
        rideOrderId: 'ride-1',
        status: 'OFFERED',
        rideOrder: {
          id: 'ride-1',
          orderNumber: 'RD-1798834124385-7D92EC',
          fareAmount: '25.00',
          currency: 'EGP',
          pickupLat: '30.7150000',
          pickupLng: '31.2550000',
          destinationPointId: 'dest-1',
        },
      });

      expect(rideOffer).not.toBeNull();
      expect(rideOffer?.pickupLat).toBe(30.715);
      expect(rideOffer?.pickupLng).toBe(31.255);
      expect(formatPickupCoordinates(rideOffer?.pickupLat, rideOffer?.pickupLng, 'ar')).toBe(
        '\u206630.7150, 31.2550\u2069',
      );
      expect(formatPickupCoordinates(rideOffer?.pickupLat, rideOffer?.pickupLng, 'en')).toBe(
        '\u206630.7150, 31.2550\u2069',
      );

      const deliveryOffer = normalizeCaptainOffer({
        id: 'offer-deliv-decimal',
        orderType: ServiceType.DELIVERY,
        deliveryOrderId: 'deliv-1',
        status: 'OFFERED',
        deliveryOrder: {
          id: 'deliv-1',
          orderNumber: 'DL-1798834124385-A1B2C3',
          fareAmount: '30.00',
          currency: 'EGP',
          pickupLat: ' 30.7160000 ',
          pickupLng: ' 31.2560000 ',
          destinationPointId: 'dest-2',
          payer: DeliveryPayer.RECEIVER,
          deliveryDescription: 'Pharmacy bag',
        },
      });

      expect(deliveryOffer).not.toBeNull();
      expect(deliveryOffer?.pickupLat).toBe(30.716);
      expect(deliveryOffer?.pickupLng).toBe(31.256);
      expect(formatPickupCoordinates(deliveryOffer?.pickupLat, deliveryOffer?.pickupLng, 'en')).toBe(
        '\u206630.7160, 31.2560\u2069',
      );
    });

    it('validates pickupLat and pickupLng independently and preserves unavailable fallback when either coordinate is missing or invalid', () => {
      const missingLngOffer = normalizeCaptainOffer({
        id: 'offer-partial-1',
        orderType: ServiceType.RIDE,
        rideOrderId: 'ride-p1',
        status: 'OFFERED',
        rideOrder: {
          id: 'ride-p1',
          pickupLat: '30.7150000',
          pickupLng: 'invalid',
        },
      });
      expect(missingLngOffer?.pickupLat).toBe(30.715);
      expect(missingLngOffer?.pickupLng).toBeUndefined();
      expect(formatPickupCoordinates(missingLngOffer?.pickupLat, missingLngOffer?.pickupLng, 'ar')).toBe(
        translate('ar', 'captainApp.offers.pickupUnavailable'),
      );
      expect(formatPickupCoordinates(missingLngOffer?.pickupLat, missingLngOffer?.pickupLng, 'en')).toBe(
        translate('en', 'captainApp.offers.pickupUnavailable'),
      );

      const missingLatOffer = normalizeCaptainOffer({
        id: 'offer-partial-2',
        orderType: ServiceType.DELIVERY,
        deliveryOrderId: 'deliv-p2',
        status: 'OFFERED',
        deliveryOrder: {
          id: 'deliv-p2',
          pickupLat: null,
          pickupLng: '31.2550000',
        },
      });
      expect(missingLatOffer?.pickupLat).toBeUndefined();
      expect(missingLatOffer?.pickupLng).toBe(31.255);
      expect(formatPickupCoordinates(missingLatOffer?.pickupLat, missingLatOffer?.pickupLng, 'en')).toBe(
        translate('en', 'captainApp.offers.pickupUnavailable'),
      );

      const bothNullOffer = normalizeCaptainOffer({
        id: 'offer-null-coords',
        orderType: ServiceType.RIDE,
        rideOrderId: 'ride-null',
        status: 'OFFERED',
        rideOrder: {
          id: 'ride-null',
          pickupLat: null,
          pickupLng: null,
        },
      });
      expect(bothNullOffer?.pickupLat).toBeUndefined();
      expect(bothNullOffer?.pickupLng).toBeUndefined();
      expect(formatPickupCoordinates(bothNullOffer?.pickupLat, bothNullOffer?.pickupLng, 'ar')).toBe(
        translate('ar', 'captainApp.offers.pickupUnavailable'),
      );
    });
  });

  describe('K05-UI-01 & K05-UI-02 — OfferCard order number single-line scaling and responsive button layout', () => {
    const sampleLongOrderOffer: CaptainOrderOfferDto = {
      offerId: 'offer-ui-1',
      orderType: ServiceType.RIDE,
      orderId: 'ride-ui-1',
      status: 'OFFERED',
      orderNumber: 'RD-1798834124385-7D92EC',
      fareAmount: '25.00',
      currency: 'EGP',
      pickupLat: 30.715,
      pickupLng: 31.255,
      destinationPointId: 'dest-1',
      expiresAt: '2027-01-01T12:01:30.000Z',
    };

    const sampleDestinations: Record<string, ServicePointDestinationDto> = {
      'dest-1': {
        id: 'dest-1',
        nameAr: 'المحطة الرئيسية',
        nameEn: 'Main Station',
      },
    };

    it('K05-UI-01: renders long order numbers on a dedicated full-width single-line block with adjustsFontSizeToFit and middle ellipsize fallback', () => {
      for (const locale of ['ar', 'en'] as const) {
        const tree = OfferCard({
          offer: sampleLongOrderOffer,
          locale,
          nowMs: Date.parse('2027-01-01T12:00:30.000Z'),
          destinationsById: sampleDestinations,
          activeAction: null,
          isFinanciallyRestricted: false,
          onAccept: vi.fn(),
          onDecline: vi.fn(),
        });

        const orderNumberNode = findElementByTestId(tree, 'offer-order-number-offer-ui-1');
        expect(orderNumberNode).not.toBeNull();
        expect(orderNumberNode?.props?.numberOfLines).toBe(1);
        expect(orderNumberNode?.props?.adjustsFontSizeToFit).toBe(true);
        expect(orderNumberNode?.props?.minimumFontScale).toBe(0.78);
        expect(orderNumberNode?.props?.ellipsizeMode).toBe('middle');
        expect(orderNumberNode?.props?.children).toBe('\u2066RD-1798834124385-7D92EC\u2069');

        const flattenedStyle = flattenStyle(orderNumberNode?.props?.style);
        expect(flattenedStyle.width).toBe('100%');
        expect(flattenedStyle.flexShrink).toBe(1);
        expect(flattenedStyle.minWidth).toBe(0);
      }
    });

    it('K05-UI-02: resolves horizontal action layout below fontScale 1.5 and stacked column layout at fontScale >= 1.5', () => {
      expect(resolveOfferActionsLayout(1.0)).toEqual({ flexBasis: 132, stackVertically: false });
      expect(resolveOfferActionsLayout(1.3)).toEqual({ flexBasis: 132, stackVertically: false });
      expect(resolveOfferActionsLayout(1.49)).toEqual({ flexBasis: 132, stackVertically: false });
      expect(resolveOfferActionsLayout(1.5)).toEqual({ flexBasis: 220, stackVertically: true });
      expect(resolveOfferActionsLayout(1.75)).toEqual({ flexBasis: 220, stackVertically: true });
      expect(resolveOfferActionsLayout(2.0)).toEqual({ flexBasis: 220, stackVertically: true });
      expect(resolveOfferActionsLayout(Number.NaN)).toEqual({
        flexBasis: 132,
        stackVertically: false,
      });
    });

    it('K05-UI-02: renders side-by-side equal-stretch actions at fontScale 1.0 and stacked full-width actions at fontScale 2.0 in both AR and EN', () => {
      // fontScale = 1.0 -> side-by-side respecting locale direction with alignItems: 'stretch'
      vi.mocked(PixelRatio.getFontScale).mockReturnValue(1.0);
      const arNormalTree = OfferCard({
        offer: sampleLongOrderOffer,
        locale: 'ar',
        nowMs: Date.parse('2027-01-01T12:00:30.000Z'),
        destinationsById: sampleDestinations,
        activeAction: null,
        isFinanciallyRestricted: false,
        onAccept: vi.fn(),
        onDecline: vi.fn(),
      });
      const arNormalRow = findElementByTestId(arNormalTree, 'offer-actions-row-offer-ui-1');
      const arNormalRowStyle = flattenStyle(arNormalRow?.props?.style);
      expect(arNormalRowStyle.flexDirection).toBe('row-reverse');
      expect(arNormalRowStyle.alignItems).toBe('stretch');

      const arNormalAcceptWrap = findElementByTestId(arNormalTree, 'offer-action-accept-wrap-offer-ui-1');
      const arNormalDeclineWrap = findElementByTestId(arNormalTree, 'offer-action-decline-wrap-offer-ui-1');
      expect(flattenStyle(arNormalAcceptWrap?.props?.style).flexBasis).toBe(132);
      expect(flattenStyle(arNormalDeclineWrap?.props?.style).flexBasis).toBe(132);

      const enNormalTree = OfferCard({
        offer: sampleLongOrderOffer,
        locale: 'en',
        nowMs: Date.parse('2027-01-01T12:00:30.000Z'),
        destinationsById: sampleDestinations,
        activeAction: null,
        isFinanciallyRestricted: false,
        onAccept: vi.fn(),
        onDecline: vi.fn(),
      });
      const enNormalRow = findElementByTestId(enNormalTree, 'offer-actions-row-offer-ui-1');
      expect(flattenStyle(enNormalRow?.props?.style).flexDirection).toBe('row');

      // fontScale = 2.0 -> vertically stacked full-width buttons in both AR and EN
      vi.mocked(PixelRatio.getFontScale).mockReturnValue(2.0);
      for (const locale of ['ar', 'en'] as const) {
        const onAccept = vi.fn();
        const onDecline = vi.fn();
        const largeTree = OfferCard({
          offer: sampleLongOrderOffer,
          locale,
          nowMs: Date.parse('2027-01-01T12:00:30.000Z'),
          destinationsById: sampleDestinations,
          activeAction: null,
          isFinanciallyRestricted: false,
          onAccept,
          onDecline,
        });

        const actionsRow = findElementByTestId(largeTree, 'offer-actions-row-offer-ui-1');
        const actionsRowStyle = flattenStyle(actionsRow?.props?.style);
        expect(actionsRowStyle.flexDirection).toBe('column');
        expect(actionsRowStyle.alignItems).toBe('stretch');

        const acceptWrap = findElementByTestId(largeTree, 'offer-action-accept-wrap-offer-ui-1');
        const declineWrap = findElementByTestId(largeTree, 'offer-action-decline-wrap-offer-ui-1');
        expect(flattenStyle(acceptWrap?.props?.style)).toMatchObject({
          width: '100%',
          flexGrow: 0,
          flexBasis: 'auto',
          minWidth: 0,
        });
        expect(flattenStyle(declineWrap?.props?.style)).toMatchObject({
          width: '100%',
          flexGrow: 0,
          flexBasis: 'auto',
          minWidth: 0,
        });

        // Verify buttons remain wired to callbacks
        const acceptBtn = findElementByTestId(largeTree, 'offer-accept-offer-ui-1');
        const declineBtn = findElementByTestId(largeTree, 'offer-decline-offer-ui-1');
        expect(acceptBtn?.props?.disabled).toBe(false);
        expect(declineBtn?.props?.disabled).toBe(false);
        (acceptBtn?.props?.onPress as () => void)();
        (declineBtn?.props?.onPress as () => void)();
        expect(onAccept).toHaveBeenCalledWith(sampleLongOrderOffer);
        expect(onDecline).toHaveBeenCalledWith(sampleLongOrderOffer);
      }

      // Sanity check exported style tokens
      expect(offerCardStyles.actionsRow.alignItems).toBe('stretch');
      expect(offerCardStyles.actionItemStacked.width).toBe('100%');
      expect(offerCardStyles.orderNumberValue.width).toBe('100%');
    });
  });
});
