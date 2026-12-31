import { ServiceType } from '@basyta/shared-types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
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

import {
  captainEnv,
  getCaptainApiBaseUrl,
  isValidReleaseHttpsApiUrl,
  setE2eApiBaseUrlOverride,
} from './config/env';
import { resolveHeaderFlexDirection, resolveHeaderLayout } from './components/ui/BasytaHeader';
import { resolveBadgePalette } from './components/ui/DataDisplay';
import { OtpInput, resolvePrefixedInputLtrStyle, TextField } from './components/ui/Inputs';
import { resolveScreenStatusBarConfig } from './components/ui/ScreenContainer';
import {
  captainApiFetch,
  logoutCaptainSession,
  refreshCaptainSession,
  requestCaptainOtp,
  resetCaptainAuthClientForTests,
  uploadCaptainApplicationDocument,
  verifyCaptainOtp,
} from './lib/apiClient';
import { resolveDirectionalRowLayout } from './navigation/RootNavigator';
import {
  computeOtpKeyboardScrollOffset,
  formatPhoneForBidiDisplay,
} from './screens/auth/OtpVerificationScreen';
import {
  isValidEgyptianNationalId,
  normalizeArabicDigitsToAscii,
  normalizeNationalIdInput,
  normalizeOtpDigits,
} from './lib/digits';
import {
  completeDeliveryOrder,
  declineCaptainOffer,
  fetchCaptainOffers,
  normalizeCaptainOffer,
} from './orders/captainOrdersApi';
import { normalizeEgyptianPhoneToE164 } from './screens/auth/OtpLoginScreen';
import {
  APPLICATION_IMAGE_PICKER_OPTIONS,
  captainApplicationStyles,
  createApprovedTransitionGuard,
  createSingleFlightGuard,
  formatConciseFileName,
  formatUploadProgressLabel,
  getApplicationStatusDisplay,
  getMissingApplicationDocTypes,
  getUploadOnlyCopy,
  getUploadedDocTypesFromBackend,
  mapApplicationErrorCode,
  MAX_APPLICATION_IMAGE_BYTES,
  pickApplicationImageSafely,
  resolveApplicationFlowMode,
  resolveApplicationRowLayout,
  SelectedImages,
  uploadPendingApplicationDocuments,
  validateApplicationImageAsset,
  validateCaptainApplicationSubmission,
} from './screens/profile/CaptainApplicationForm';
import {
  getApprovalLabel,
  getApprovalTone,
  getAvailabilityLabel,
  refreshCaptainApplicationStatus,
} from './screens/profile/CaptainProfileScreen';
import { useCaptainStore } from './store/useAppStore';
import { captainFont, captainFontFamilies } from './theme/theme';

function mockJsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (body === null ? '' : JSON.stringify(body)),
    json: async () => body,
  } as unknown as Response;
}

describe('Phase C2.1-B2: Contracts, 401 Refresh, Digits, Typography & Onboarding', () => {
  beforeEach(() => {
    resetCaptainAuthClientForTests();
    useCaptainStore.getState().clearSession();
    useCaptainStore.getState().setSessionNotice(null);
    useCaptainStore.getState().setLocale('ar');
    vi.restoreAllMocks();
  });

  describe('1. Captain Profile Enums & Status Rendering', () => {
    it('maps all 5 backend CaptainApprovalStatus values and handles unknown statuses safely', () => {
      expect(getApprovalTone('PENDING')).toBe('golden');
      expect(getApprovalTone('UNDER_REVIEW')).toBe('golden');
      expect(getApprovalTone('APPROVED')).toBe('green');
      expect(getApprovalTone('REJECTED')).toBe('coral');
      expect(getApprovalTone('SUSPENDED')).toBe('coral');
      expect(getApprovalTone('UNEXPECTED_BACKEND_STATUS')).toBe('neutral');

      expect(getApprovalLabel('UNDER_REVIEW', 'ar')).toBe('قيد التدقيق');
      expect(getApprovalLabel('UNDER_REVIEW', 'en')).toBe('Under Review');
      expect(getApprovalLabel('UNEXPECTED_BACKEND_STATUS', 'en')).toBe('Unknown');

      expect(resolveBadgePalette('golden').bg).toBeTruthy();
      expect(resolveBadgePalette('unknown_tone').bg).toBe('#E9EEF4');
    });

    it('maps AVAILABLE and UNAVAILABLE availability without unsupported BUSY', () => {
      expect(getAvailabilityLabel('AVAILABLE', 'ar')).toBe('متاح');
      expect(getAvailabilityLabel('UNAVAILABLE', 'ar')).toBe('غير متاح');
      expect(getAvailabilityLabel('AVAILABLE', 'en')).toBe('Available');
      expect(getAvailabilityLabel('UNAVAILABLE', 'en')).toBe('Unavailable');
      expect(getAvailabilityLabel('BUSY', 'en')).toBe('Unknown');
    });
  });

  describe('2. Captain Offers Normalization & Decline Contract', () => {
    it('normalizes nested RIDE and DELIVERY Prisma CaptainOffer responses and filters malformed rows', async () => {
      const expiresAt = '2026-12-30T14:01:30.000Z';
      const backendPayload = [
        {
          id: 'offer-ride-1',
          captainId: 'cap-1',
          orderType: 'RIDE',
          rideOrderId: 'ride-uuid-1',
          deliveryOrderId: null,
          status: 'PENDING',
          expiresAt,
          createdAt: '2026-12-30T14:00:00.000Z',
          rideOrder: {
            id: 'ride-uuid-1',
            orderNumber: 'R-1001',
            fareAmount: '35.00',
            currency: 'EGP',
            pickupLat: 30.715,
            pickupLng: 31.255,
            destinationPointId: 'pt-1',
          },
          deliveryOrder: null,
        },
        {
          id: 'offer-del-1',
          captainId: 'cap-1',
          orderType: 'DELIVERY',
          rideOrderId: null,
          deliveryOrderId: 'del-uuid-1',
          status: 'PENDING',
          expiresAt,
          rideOrder: null,
          deliveryOrder: {
            id: 'del-uuid-1',
            orderNumber: 'D-2002',
            fareAmount: '20.50',
            currency: 'EGP',
            payer: 'RECEIVER',
            deliveryDescription: 'طلب صيدلية',
            pickupLat: 30.72,
            pickupLng: 31.26,
            destinationPointId: 'pt-2',
          },
        },
        // Malformed rows (missing orderId / invalid type) must be filtered safely
        { id: 'offer-bad-1', orderType: 'RIDE', rideOrderId: null, status: 'PENDING', rideOrder: null },
        { id: 'offer-bad-2', orderType: 'INVALID', rideOrderId: 'x', status: 'PENDING' },
        null,
      ];

      vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(mockJsonResponse(200, backendPayload)));
      const offers = await fetchCaptainOffers();

      expect(offers).toHaveLength(2);
      expect(offers[0]).toEqual({
        offerId: 'offer-ride-1',
        orderType: ServiceType.RIDE,
        orderId: 'ride-uuid-1',
        status: 'PENDING',
        expiresAt,
        createdAt: '2026-12-30T14:00:00.000Z',
        orderNumber: 'R-1001',
        fareAmount: '35.00',
        currency: 'EGP',
        pickupLat: 30.715,
        pickupLng: 31.255,
        destinationPointId: 'pt-1',
      });
      expect(offers[1]).toEqual({
        offerId: 'offer-del-1',
        orderType: ServiceType.DELIVERY,
        orderId: 'del-uuid-1',
        status: 'PENDING',
        expiresAt,
        orderNumber: 'D-2002',
        fareAmount: '20.50',
        currency: 'EGP',
        pickupLat: 30.72,
        pickupLng: 31.26,
        destinationPointId: 'pt-2',
        payer: 'RECEIVER',
        deliveryDescription: 'طلب صيدلية',
      });

      expect(normalizeCaptainOffer({ id: 'o-3', orderType: 'DELIVERY', deliveryOrderId: null, deliveryOrder: null, status: 'PENDING' })).toBeNull();
    });

    it('calls POST /captain/orders/offers/:type/:id/decline on declineCaptainOffer', async () => {
      const fetchMock = vi.fn().mockResolvedValueOnce(mockJsonResponse(200, { id: 'offer-1', status: 'DECLINED' }));
      vi.stubGlobal('fetch', fetchMock);

      const res = await declineCaptainOffer(ServiceType.RIDE, 'ride-uuid-9');
      expect(res.status).toBe('DECLINED');
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/captain/orders/offers/RIDE/ride-uuid-9/decline'),
        expect.objectContaining({ method: 'POST' }),
      );
    });
  });

  describe('3. Delivery Completion Contract (podOtp)', () => {
    it('sends { podOtp } and never { otpCode } on backwards-compatible 2-arg call', async () => {
      const fetchMock = vi.fn().mockResolvedValueOnce(mockJsonResponse(200, { id: 'del-1', status: 'DELIVERED' }));
      vi.stubGlobal('fetch', fetchMock);

      const res = await completeDeliveryOrder('del-1', '4821');
      expect(res.status).toBe('DELIVERED');
      const [, init] = fetchMock.mock.calls[0]!;
      const body = JSON.parse(String(init.body));
      expect(body).toEqual({ podOtp: '4821' });
      expect('otpCode' in body).toBe(false);
      expect('podPhotoStorageKey' in body).toBe(false);
    });

    it('includes optional podPhotoStorageKey when provided and rejects invalid POD OTP format', async () => {
      const fetchMock = vi.fn().mockResolvedValueOnce(mockJsonResponse(200, { id: 'del-2', status: 'DELIVERED' }));
      vi.stubGlobal('fetch', fetchMock);

      await completeDeliveryOrder('del-2', '9012', 'private/delivery-proofs/del-2/cap-1/proof.jpg');
      const [, init] = fetchMock.mock.calls[0]!;
      expect(JSON.parse(String(init.body))).toEqual({
        podOtp: '9012',
        podPhotoStorageKey: 'private/delivery-proofs/del-2/cap-1/proof.jpg',
      });

      await expect(completeDeliveryOrder('del-2', '123')).rejects.toThrow('INVALID_POD_OTP_FORMAT');
      await expect(completeDeliveryOrder('del-2', 'abcd')).rejects.toThrow('INVALID_POD_OTP_FORMAT');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('4. Automatic 401 Refresh, E2E Compatibility & Timeouts', () => {
    it('refreshes once on protected 401 and retries request with rotated access token', async () => {
      useCaptainStore.getState().setAuthenticatedSession({
        captainId: 'cap-1',
        accessToken: 'expired-access',
        refreshToken: 'valid-refresh',
      });

      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(mockJsonResponse(401, { code: 'TOKEN_EXPIRED' }))
        .mockResolvedValueOnce(
          mockJsonResponse(200, {
            accessToken: 'fresh-access',
            refreshToken: 'fresh-refresh',
            expiresInSeconds: 900,
            user: { id: 'cap-1', role: 'CAPTAIN', preferredLang: 'ar' },
          }),
        )
        .mockResolvedValueOnce(mockJsonResponse(200, { userId: 'cap-1', approvalStatus: 'APPROVED' }));
      vi.stubGlobal('fetch', fetchMock);

      const data = await captainApiFetch<{ userId: string }>('/captains/me');
      expect(data.userId).toBe('cap-1');
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(fetchMock.mock.calls[1]![0]).toContain('/auth/refresh');
      expect(fetchMock.mock.calls[2]![1].headers.Authorization).toBe('Bearer fresh-access');
    });

    it('coalesces concurrent protected 401 requests into a single /auth/refresh call', async () => {
      useCaptainStore.getState().setAuthenticatedSession({
        captainId: 'cap-1',
        accessToken: 'expired-access',
        refreshToken: 'valid-refresh',
      });

      let refreshCalls = 0;
      const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
        if (url.includes('/auth/refresh')) {
          refreshCalls += 1;
          return mockJsonResponse(200, {
            accessToken: 'fresh-access-2',
            refreshToken: 'fresh-refresh-2',
            expiresInSeconds: 900,
            user: { id: 'cap-1', role: 'CAPTAIN', preferredLang: 'ar' },
          });
        }
        const auth = (init?.headers as Record<string, string>)?.Authorization;
        if (auth === 'Bearer expired-access') {
          return mockJsonResponse(401, { code: 'TOKEN_EXPIRED' });
        }
        return mockJsonResponse(200, { ok: true });
      });
      vi.stubGlobal('fetch', fetchMock);

      const [r1, r2, r3] = await Promise.all([
        captainApiFetch<{ ok: boolean }>('/captains/me'),
        captainApiFetch<{ ok: boolean }>('/captain/wallet'),
        captainApiFetch<{ ok: boolean }>('/captain/orders/offers'),
      ]);

      expect(r1.ok && r2.ok && r3.ok).toBe(true);
      expect(refreshCalls).toBe(1);
    });

    it('never retries more than once when retried request also returns 401', async () => {
      useCaptainStore.getState().setAuthenticatedSession({
        captainId: 'cap-1',
        accessToken: 'expired-access',
        refreshToken: 'valid-refresh',
      });

      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(mockJsonResponse(401, { code: 'TOKEN_EXPIRED' }))
        .mockResolvedValueOnce(
          mockJsonResponse(200, {
            accessToken: 'fresh-access',
            refreshToken: 'fresh-refresh',
            expiresInSeconds: 900,
            user: { id: 'cap-1', role: 'CAPTAIN', preferredLang: 'ar' },
          }),
        )
        .mockResolvedValueOnce(mockJsonResponse(401, { code: 'UNAUTHORIZED' }));
      vi.stubGlobal('fetch', fetchMock);

      await expect(captainApiFetch('/captains/me')).rejects.toThrow('CAPTAIN_API_ERROR_401');
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('never refreshes on /auth/otp/verify 401 even if a refresh token exists in store', async () => {
      useCaptainStore.getState().setAuthenticatedSession({
        captainId: 'cap-1',
        accessToken: 'old-access',
        refreshToken: 'some-refresh',
      });

      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(mockJsonResponse(401, { code: 'INVALID_OTP' }));
      vi.stubGlobal('fetch', fetchMock);

      await expect(verifyCaptainOtp('+201012345678', '0000')).rejects.toMatchObject({
        status: 401,
        code: 'INVALID_OTP',
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('preserves E2E token-only behavior when refreshToken is null (no refresh, no clearSession)', async () => {
      useCaptainStore.getState().setAuthSession('e2e-cap-1', 'e2e-token-1');
      const fetchMock = vi.fn().mockResolvedValueOnce(mockJsonResponse(401, { code: 'UNAUTHORIZED' }));
      vi.stubGlobal('fetch', fetchMock);

      await expect(captainApiFetch('/captain/orders/active-assignment')).rejects.toThrow(
        'CAPTAIN_API_ERROR_401',
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(useCaptainStore.getState().accessToken).toBe('e2e-token-1');
    });

    it('transitions to UNKNOWN_REFRESH_RESULT on refresh timeout and sets SERVER_LOGOUT_UNCONFIRMED on logout timeout', async () => {
      useCaptainStore.getState().setAuthenticatedSession({
        captainId: 'cap-1',
        accessToken: 'access-1',
        refreshToken: 'refresh-1',
      });

      vi.stubGlobal(
        'fetch',
        vi.fn((_url: string, init?: RequestInit) => {
          return new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () =>
              reject(new DOMException('Aborted', 'AbortError')),
            );
          });
        }),
      );

      const refreshed = await refreshCaptainSession(15);
      expect(refreshed).toBeNull();
      expect(useCaptainStore.getState().sessionStatus).toBe('UNKNOWN_REFRESH_RESULT');

      // Now test logout timeout
      useCaptainStore.getState().setAuthenticatedSession({
        captainId: 'cap-2',
        accessToken: 'access-2',
        refreshToken: 'refresh-2',
      });

      const logoutRes = await logoutCaptainSession(15);
      expect(logoutRes.serverRevoked).toBe(false);
      expect(useCaptainStore.getState().accessToken).toBeNull();
      expect(useCaptainStore.getState().sessionNotice).toBe('SERVER_LOGOUT_UNCONFIRMED');
    });

    it('A-01: late logout failure or timeout cannot overwrite a newer authenticated session', async () => {
      useCaptainStore.getState().setAuthenticatedSession({
        captainId: 'cap-old',
        accessToken: 'old-access',
        refreshToken: 'old-refresh',
      });

      let rejectLogout!: (err: Error) => void;
      vi.stubGlobal(
        'fetch',
        vi.fn(
          () =>
            new Promise((_resolve, reject) => {
              rejectLogout = reject;
            }),
        ),
      );

      const logoutPromise = logoutCaptainSession(5_000);
      // User immediately signs in again while old /auth/logout is still pending
      useCaptainStore.getState().setAuthenticatedSession({
        captainId: 'cap-new',
        accessToken: 'new-access',
        refreshToken: 'new-refresh',
      });

      rejectLogout(new Error('Network down'));
      const res = await logoutPromise;

      expect(res.serverRevoked).toBe(false);
      const state = useCaptainStore.getState();
      expect(state.captainId).toBe('cap-new');
      expect(state.accessToken).toBe('new-access');
      expect(state.sessionStatus).toBe('AUTHENTICATED');
      expect(state.sessionNotice).toBeNull();
    });

    it('A-02: staggered 401 reuses already-rotated token without issuing a second /auth/refresh and retries at most once', async () => {
      useCaptainStore.getState().setAuthenticatedSession({
        captainId: 'cap-1',
        accessToken: 'tok-v1',
        refreshToken: 'ref-v1',
      });

      let resolveDelayed401!: (res: Response) => void;
      let refreshCount = 0;
      const fetchMock = vi.fn((url: string, init?: RequestInit) => {
        const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
        if (url.includes('/auth/refresh')) {
          refreshCount += 1;
          return Promise.resolve(
            mockJsonResponse(200, {
              accessToken: 'tok-v2',
              refreshToken: 'ref-v2',
              expiresInSeconds: 900,
              user: { id: 'cap-1', role: 'CAPTAIN', preferredLang: 'ar' },
            }),
          );
        }
        if (url.includes('/captain/wallet') && auth === 'Bearer tok-v1') {
          return new Promise<Response>((resolve) => {
            resolveDelayed401 = resolve;
          });
        }
        if (url.includes('/captains/me') && auth === 'Bearer tok-v1') {
          return Promise.resolve(mockJsonResponse(401, { code: 'TOKEN_EXPIRED' }));
        }
        return Promise.resolve(mockJsonResponse(200, { ok: true, usedToken: auth }));
      });
      vi.stubGlobal('fetch', fetchMock);

      // Start Request 1 (will stay in-flight until after Request 2 rotates tokens)
      const req1Promise = captainApiFetch<{ ok: boolean; usedToken: string }>('/captain/wallet');
      // Request 2 hits 401, rotates tok-v1 -> tok-v2, and completes (inFlightRefresh is now null)
      const req2Result = await captainApiFetch<{ ok: boolean; usedToken: string }>('/captains/me');
      expect(req2Result.usedToken).toBe('Bearer tok-v2');
      expect(refreshCount).toBe(1);

      // Now Request 1 receives its delayed 401 from tok-v1
      resolveDelayed401(mockJsonResponse(401, { code: 'TOKEN_EXPIRED' }));
      const req1Result = await req1Promise;

      expect(req1Result.ok).toBe(true);
      expect(req1Result.usedToken).toBe('Bearer tok-v2');
      // Must NOT have triggered a second /auth/refresh
      expect(refreshCount).toBe(1);
    });

    it('A-03: stale 401 from Captain A cannot refresh or retry using Captain B session', async () => {
      useCaptainStore.getState().setAuthenticatedSession({
        captainId: 'cap-A',
        accessToken: 'tok-A',
        refreshToken: 'ref-A',
      });

      let resolveStale401!: (res: Response) => void;
      let refreshCount = 0;
      const fetchMock = vi.fn((url: string) => {
        if (url.includes('/auth/refresh')) {
          refreshCount += 1;
          return Promise.resolve(mockJsonResponse(200, {}));
        }
        return new Promise<Response>((resolve) => {
          resolveStale401 = resolve;
        });
      });
      vi.stubGlobal('fetch', fetchMock);

      const staleRequest = captainApiFetch('/captains/me');

      // Captain A logs out and Captain B logs in before Captain A's request returns 401
      useCaptainStore.getState().clearSession();
      useCaptainStore.getState().setAuthenticatedSession({
        captainId: 'cap-B',
        accessToken: 'tok-B',
        refreshToken: 'ref-B',
      });

      resolveStale401(mockJsonResponse(401, { code: 'TOKEN_EXPIRED' }));
      await expect(staleRequest).rejects.toThrow('CAPTAIN_API_ERROR_401');

      expect(refreshCount).toBe(0);
      expect(useCaptainStore.getState().captainId).toBe('cap-B');
      expect(useCaptainStore.getState().accessToken).toBe('tok-B');
      expect(useCaptainStore.getState().refreshToken).toBe('ref-B');
    });

    it('preserves unauthenticated request error contract without calling refresh', async () => {
      useCaptainStore.getState().clearSession();
      const fetchMock = vi.fn().mockResolvedValueOnce(mockJsonResponse(401, { code: 'UNAUTHORIZED' }));
      vi.stubGlobal('fetch', fetchMock);

      await expect(captainApiFetch('/captains/me')).rejects.toThrow('CAPTAIN_API_ERROR_401');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('5. Phone, Arabic/Persian Digits, OTP & National ID Normalization', () => {
    it('supports ASCII, Arabic-Indic, Persian digits, 0020 prefix, spaces/hyphens and rejects embedded letters', () => {
      expect(normalizeEgyptianPhoneToE164('01012345678')).toBe('+201012345678');
      expect(normalizeEgyptianPhoneToE164('+201012345678')).toBe('+201012345678');
      expect(normalizeEgyptianPhoneToE164('201012345678')).toBe('+201012345678');
      expect(normalizeEgyptianPhoneToE164('00201012345678')).toBe('+201012345678');
      expect(normalizeEgyptianPhoneToE164('1012345678')).toBe('+201012345678');
      expect(normalizeEgyptianPhoneToE164('010-1234 5678')).toBe('+201012345678');
      expect(normalizeEgyptianPhoneToE164('٠١٠١٢٣٤٥٦٧٨')).toBe('+201012345678');
      expect(normalizeEgyptianPhoneToE164('۰۱۰۱۲۳۴۵۶۷۸')).toBe('+201012345678');
      expect(normalizeEgyptianPhoneToE164('010abc12345678')).toBeNull();
      expect(normalizeEgyptianPhoneToE164('01312345678')).toBeNull();
      expect(normalizeEgyptianPhoneToE164('12345')).toBeNull();
    });

    it('normalizes Arabic-Indic and Persian digits for OTP and National ID while rejecting letters in National ID', () => {
      expect(normalizeArabicDigitsToAscii('٠١٢٣٤٥٦٧٨٩')).toBe('0123456789');
      expect(normalizeArabicDigitsToAscii('۰۱۲۳۴۵۶۷۸۹')).toBe('0123456789');

      expect(normalizeOtpDigits('١٢٣٤')).toBe('1234');
      expect(normalizeOtpDigits('۱۲۳۴۵')).toBe('1234');

      expect(normalizeNationalIdInput('٢٩٨٠١٠١١٢٣٤٥٦٧')).toBe('29801011234567');
      expect(isValidEgyptianNationalId('٢٩٨٠١٠١١٢٣٤٥٦٧')).toBe(true);
      expect(isValidEgyptianNationalId('۲۹۸۰۱۰۱۱۲۳۴۵۶۷')).toBe(true);
      expect(isValidEgyptianNationalId('2980101123456a')).toBe(false);
      expect(isValidEgyptianNationalId('2980101123456')).toBe(false);
    });
  });

  describe('6. Captain Application Form Validation, Uploads & Error Mapping', () => {
    const validImages: SelectedImages = {
      NATIONAL_ID_FRONT: { uri: 'file:///front.jpg', type: 'image/jpeg', fileSize: 500_000, fileName: 'front.jpg' },
      NATIONAL_ID_BACK: { uri: 'file:///back.png', type: 'image/png', fileSize: 500_000, fileName: 'back.png' },
      PERSONAL_PHOTO: { uri: 'file:///selfie.webp', type: 'image/webp', fileSize: 500_000, fileName: 'selfie.webp' },
    };

    it('validates image MIME type and 5MB size cap accurately', () => {
      expect(validateApplicationImageAsset(validImages.NATIONAL_ID_FRONT)).toBe('OK');
      expect(validateApplicationImageAsset(validImages.NATIONAL_ID_BACK)).toBe('OK');
      expect(validateApplicationImageAsset(validImages.PERSONAL_PHOTO)).toBe('OK');
      expect(
        validateApplicationImageAsset({ uri: 'file:///doc.pdf', type: 'application/pdf', fileSize: 1000 }),
      ).toBe('INVALID_IMAGE_FILE');
      expect(
        validateApplicationImageAsset({
          uri: 'file:///huge.jpg',
          type: 'image/jpeg',
          fileSize: MAX_APPLICATION_IMAGE_BYTES + 1,
        }),
      ).toBe('DOCUMENT_TOO_LARGE');
    });

    it('validates full application submission including Arabic-Indic National ID and required docs', () => {
      const ok = validateCaptainApplicationSubmission({
        phone: '+201012345678',
        fullName: 'محمود علي',
        nationalId: '٢٩٨٠١٠١١٢٣٤٥٦٧',
        selectedImages: validImages,
        uploadedDocs: new Set(),
      });
      expect(ok).toEqual({
        valid: true,
        normalizedFullName: 'محمود علي',
        normalizedNationalId: '29801011234567',
      });

      expect(
        validateCaptainApplicationSubmission({
          phone: '+201012345678',
          fullName: 'محمود علي',
          nationalId: '2980101123456a',
          selectedImages: validImages,
          uploadedDocs: new Set(),
        }),
      ).toEqual({ valid: false, errorKey: 'captainApp.application.requiredFields' });

      expect(
        validateCaptainApplicationSubmission({
          phone: '+201012345678',
          fullName: 'محمود علي',
          nationalId: '29801011234567',
          selectedImages: { ...validImages, PERSONAL_PHOTO: null },
          uploadedDocs: new Set(),
        }),
      ).toEqual({ valid: false, errorKey: 'captainApp.application.requiredImages' });
    });

    it('uploads multipart FormData using field name "file"', async () => {
      const fetchMock = vi.fn().mockResolvedValueOnce(mockJsonResponse(201, { docType: 'NATIONAL_ID_FRONT' }));
      vi.stubGlobal('fetch', fetchMock);

      await uploadCaptainApplicationDocument('NATIONAL_ID_FRONT', {
        uri: 'file:///front.jpg',
        type: 'image/jpeg',
        fileName: 'front.jpg',
      });

      const [url, init] = fetchMock.mock.calls[0]!;
      expect(url).toContain('/captains/applications/documents/NATIONAL_ID_FRONT');
      expect(init.body).toBeInstanceOf(FormData);
      const formBody = init.body as unknown as { has?: (k: string) => boolean; get?: (k: string) => unknown };
      expect(typeof formBody.has === 'function' ? formBody.has('file') : Boolean(formBody.get?.('file'))).toBe(true);
    });

    it('tracks per-document partial upload failure without losing earlier uploaded docs and allows targeted retry', async () => {
      const statusTrace: Array<string> = [];
      const mockUploader = vi
        .fn()
        .mockResolvedValueOnce(undefined) // NATIONAL_ID_FRONT succeeds
        .mockRejectedValueOnce(Object.assign(new Error('CAPTAIN_API_ERROR_500'), { status: 500 })) // NATIONAL_ID_BACK fails
        .mockResolvedValueOnce(undefined); // PERSONAL_PHOTO succeeds

      const firstRun = await uploadPendingApplicationDocuments({
        selectedImages: validImages,
        uploader: mockUploader,
        onStatusChange: (docType, state) => statusTrace.push(`${docType}:${state}`),
      });

      expect(firstRun.uploaded).toEqual(['NATIONAL_ID_FRONT', 'PERSONAL_PHOTO']);
      expect(firstRun.failed).toHaveLength(1);
      expect(firstRun.failed[0]!.docType).toBe('NATIONAL_ID_BACK');
      expect(statusTrace).toContain('NATIONAL_ID_FRONT:uploaded');
      expect(statusTrace).toContain('NATIONAL_ID_BACK:failed');
      expect(statusTrace).toContain('PERSONAL_PHOTO:uploaded');

      // Retry only the failed document (FRONT and PERSONAL_PHOTO cleared after upload)
      const retryUploader = vi.fn().mockResolvedValueOnce(undefined);
      const retryRun = await uploadPendingApplicationDocuments({
        selectedImages: {
          NATIONAL_ID_FRONT: null,
          NATIONAL_ID_BACK: validImages.NATIONAL_ID_BACK,
          PERSONAL_PHOTO: null,
        },
        uploader: retryUploader,
      });
      expect(retryUploader).toHaveBeenCalledTimes(1);
      expect(retryRun.uploaded).toEqual(['NATIONAL_ID_BACK']);
      expect(retryRun.failed).toHaveLength(0);
    });

    it('maps all 7 backend CaptainApplication error codes accurately', () => {
      const codes = [
        'NATIONAL_ID_ALREADY_IN_USE',
        'CAPTAIN_VERIFIED_PHONE_REQUIRED',
        'INVALID_IMAGE_FILE',
        'DOCUMENT_TOO_LARGE',
        'CAPTAIN_APPLICATION_ALREADY_APPROVED',
        'CAPTAIN_APPLICATION_NOT_EDITABLE',
        'CAPTAIN_APPLICATION_NOT_FOUND',
      ];
      for (const code of codes) {
        const msgAr = mapApplicationErrorCode({ code }, 'ar');
        const msgEn = mapApplicationErrorCode({ code }, 'en');
        expect(msgAr).not.toBe('حدث خطأ غير متوقع، يرجى المحاولة مرة أخرى');
        expect(msgEn).not.toBe('An unexpected error occurred, please try again');
      }
      expect(mapApplicationErrorCode({ code: 'CAPTAIN_APPLICATION_ALREADY_APPROVED' }, 'en')).toContain(
        'already approved',
      );
    });

    it('renders unmistakable selected accessibilityState on SecondaryButton for vehicle selection', async () => {
      const { SecondaryButton } = await import('./components/ui/Buttons');
      const selectedEl = SecondaryButton({
        label: 'Motorcycle',
        selected: true,
        onPress: vi.fn(),
      }) as unknown as { props: { accessibilityState: { selected?: boolean }; style: (s: { pressed: boolean }) => unknown[] } };
      const unselectedEl = SecondaryButton({
        label: 'Tricycle',
        selected: false,
        onPress: vi.fn(),
      }) as unknown as { props: { accessibilityState: { selected?: boolean }; style: (s: { pressed: boolean }) => unknown[] } };

      expect(selectedEl.props.accessibilityState.selected).toBe(true);
      expect(unselectedEl.props.accessibilityState.selected).toBe(false);
      expect(selectedEl.props.style({ pressed: false })[1]).toBeTruthy();
      expect(unselectedEl.props.style({ pressed: false })[1]).toBeNull();
    });

    it('C-01: remounting with a PENDING application and missing docs enters UPLOAD_ONLY_PENDING using backend state only', () => {
      const partialBackendApp = {
        userId: 'cap-1',
        fullName: 'محمود علي',
        vehicleType: 'MOTORCYCLE' as const,
        status: 'PENDING' as const,
        rejectionReason: null,
        documents: [
          {
            docType: 'NATIONAL_ID_FRONT' as const,
            mimeType: 'image/jpeg',
            sizeBytes: 120_000,
            createdAt: '2026-12-30T10:00:00.000Z',
          },
        ],
      };

      // Fresh mount has empty local state; backend documents drive remaining docs
      const uploaded = getUploadedDocTypesFromBackend(partialBackendApp);
      const missing = getMissingApplicationDocTypes(partialBackendApp);
      expect(Array.from(uploaded)).toEqual(['NATIONAL_ID_FRONT']);
      expect(missing).toEqual(['NATIONAL_ID_BACK', 'PERSONAL_PHOTO']);
      expect(resolveApplicationFlowMode(partialBackendApp, uploaded)).toBe('UPLOAD_ONLY_PENDING');

      // Once all 3 exist on backend -> PENDING_COMPLETE
      const completeBackendApp = {
        ...partialBackendApp,
        documents: [
          ...partialBackendApp.documents,
          {
            docType: 'NATIONAL_ID_BACK' as const,
            mimeType: 'image/png',
            sizeBytes: 130_000,
            createdAt: '2026-12-30T10:01:00.000Z',
          },
          {
            docType: 'PERSONAL_PHOTO' as const,
            mimeType: 'image/webp',
            sizeBytes: 140_000,
            createdAt: '2026-12-30T10:02:00.000Z',
          },
        ],
      };
      const allUploaded = getUploadedDocTypesFromBackend(completeBackendApp);
      expect(getMissingApplicationDocTypes(completeBackendApp)).toEqual([]);
      expect(resolveApplicationFlowMode(completeBackendApp, allUploaded)).toBe('PENDING_COMPLETE');

      // Rejected or null application -> CREATE_OR_RESUBMIT
      expect(resolveApplicationFlowMode(null, new Set())).toBe('CREATE_OR_RESUBMIT');
      expect(
        resolveApplicationFlowMode({ ...completeBackendApp, status: 'REJECTED' }, allUploaded),
      ).toBe('CREATE_OR_RESUBMIT');
    });

    it('C-01: resuming pending uploads only uploads missing docs and never calls POST /captains/applications', async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(mockJsonResponse(201, { docType: 'NATIONAL_ID_BACK' }))
        .mockResolvedValueOnce(mockJsonResponse(201, { docType: 'PERSONAL_PHOTO' }));
      vi.stubGlobal('fetch', fetchMock);

      const result = await uploadPendingApplicationDocuments({
        selectedImages: {
          NATIONAL_ID_FRONT: null, // already on backend
          NATIONAL_ID_BACK: validImages.NATIONAL_ID_BACK,
          PERSONAL_PHOTO: validImages.PERSONAL_PHOTO,
        },
      });

      expect(result.uploaded).toEqual(['NATIONAL_ID_BACK', 'PERSONAL_PHOTO']);
      expect(result.failed).toHaveLength(0);
      expect(result.aborted).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      const calledUrls = fetchMock.mock.calls.map((c) => String(c[0]));
      expect(calledUrls.some((u) => u.endsWith('/captains/applications'))).toBe(false);
      expect(calledUrls[0]).toContain('/captains/applications/documents/NATIONAL_ID_BACK');
      expect(calledUrls[1]).toContain('/captains/applications/documents/PERSONAL_PHOTO');
    });

    it('C-02: aborting/unmounting mid-upload stops remaining uploads and emits zero stale callbacks', async () => {
      const controller = new AbortController();
      let mounted = true;
      const statusCallbacks: string[] = [];

      const uploader = vi.fn(async (docType: string, _asset: unknown, signal?: AbortSignal) => {
        if (docType === 'NATIONAL_ID_FRONT') {
          // Simulate component unmounting immediately after first upload resolves
          mounted = false;
          controller.abort();
          return;
        }
        if (signal?.aborted) {
          throw new Error('CAPTAIN_API_ABORTED');
        }
      });

      const result = await uploadPendingApplicationDocuments({
        selectedImages: validImages,
        uploader,
        signal: controller.signal,
        isActive: () => mounted,
        onStatusChange: (docType, state) => statusCallbacks.push(`${docType}:${state}`),
      });

      expect(result.aborted).toBe(true);
      expect(result.uploaded).toEqual(['NATIONAL_ID_FRONT']);
      expect(result.failed).toHaveLength(0);
      expect(uploader).toHaveBeenCalledTimes(1);
      // Only 'uploading' fired while mounted; no 'uploaded' or subsequent callbacks after unmount
      expect(statusCallbacks).toEqual(['NATIONAL_ID_FRONT:uploading']);
    });

    it('C-03: synchronous single-flight guard blocks rapid double submission and concurrent retries, releasing on error', async () => {
      const guard = createSingleFlightGuard();
      let resolveFirst!: () => void;
      const op = vi.fn(
        () =>
          new Promise<string>((resolve) => {
            resolveFirst = () => resolve('done');
          }),
      );

      // Fire two rapid taps synchronously before awaiting
      const first = guard.run(op);
      const second = guard.run(op);
      expect(guard.isLocked()).toBe(true);
      expect(await second).toEqual({ executed: false });

      resolveFirst();
      expect(await first).toEqual({ executed: true, value: 'done' });
      expect(guard.isLocked()).toBe(false);
      expect(op).toHaveBeenCalledTimes(1);

      // Failure must also release the guard cleanly for subsequent retry
      await expect(
        guard.run(async () => {
          throw new Error('transient');
        }),
      ).rejects.toThrow('transient');
      expect(guard.isLocked()).toBe(false);

      const retry = await guard.run(async () => 'recovered');
      expect(retry).toEqual({ executed: true, value: 'recovered' });
    });
  });

  describe('7. Cairo Static Font Mapping', () => {
    it('maps all 4 Cairo weights to static Android asset names without conflicting fontWeight', () => {
      expect(captainFont('400')).toEqual({ fontFamily: captainFontFamilies.regular });
      expect(captainFont('600')).toEqual({ fontFamily: captainFontFamilies.semiBold });
      expect(captainFont('700')).toEqual({ fontFamily: captainFontFamilies.bold });
      expect(captainFont('800')).toEqual({ fontFamily: captainFontFamilies.extraBold });
      expect('fontWeight' in captainFont('bold')).toBe(false);
    });
  });

  describe('8. Android Bundle Mode & Release URL Validation (C2.1-C.1)', () => {
    type BundleScriptModule = {
      parseBundleMode: (argv?: string[]) => 'debug' | 'release';
      resolveAndroidBundleOptions: (argv?: string[]) => {
        mode: 'debug' | 'release';
        expectedDevFlag: string;
        bundleOptions: {
          dev: boolean;
          minify: boolean;
          platform: string;
          bundleOutput: string;
        };
      };
    };

    const loadBundleScript = async (): Promise<BundleScriptModule> => {
      const modPath = '../scripts/bundle-android.cjs';
      const loaded = (await import(/* @vite-ignore */ modPath)) as
        | BundleScriptModule
        | { default: BundleScriptModule };
      return 'default' in loaded ? loaded.default : loaded;
    };

    it('resolves explicit debug mode with dev: true and __DEV__=true', async () => {
      const script = await loadBundleScript();
      const resolved = script.resolveAndroidBundleOptions(['--mode=debug']);
      expect(resolved.mode).toBe('debug');
      expect(resolved.expectedDevFlag).toBe('__DEV__=true');
      expect(resolved.bundleOptions.dev).toBe(true);
      expect(resolved.bundleOptions.platform).toBe('android');

      const shortFlag = script.resolveAndroidBundleOptions(['--debug']);
      expect(shortFlag.mode).toBe('debug');
      expect(shortFlag.bundleOptions.dev).toBe(true);
    });

    it('resolves explicit release mode and bare default with fail-closed dev: false and __DEV__=false', async () => {
      const script = await loadBundleScript();
      const explicitRelease = script.resolveAndroidBundleOptions(['--mode=release']);
      expect(explicitRelease.mode).toBe('release');
      expect(explicitRelease.expectedDevFlag).toBe('__DEV__=false');
      expect(explicitRelease.bundleOptions.dev).toBe(false);

      const defaultBare = script.resolveAndroidBundleOptions([]);
      expect(defaultBare.mode).toBe('release');
      expect(defaultBare.expectedDevFlag).toBe('__DEV__=false');
      expect(defaultBare.bundleOptions.dev).toBe(false);
    });

    it('rejects invalid bundle modes and unknown flags instead of silently falling back', async () => {
      const script = await loadBundleScript();
      expect(() => script.resolveAndroidBundleOptions(['--mode=staging'])).toThrow(/INVALID_BUNDLE_MODE/);
      expect(() => script.resolveAndroidBundleOptions(['--mode'])).toThrow(/INVALID_BUNDLE_MODE/);
      expect(() => script.resolveAndroidBundleOptions(['--unknown'])).toThrow(/UNSUPPORTED_BUNDLE_FLAG/);
    });

    it('preserves strict fail-closed HTTPS release URL validation in env.ts', () => {
      expect(isValidReleaseHttpsApiUrl('https://api.basyta.app/api/v1')).toBe(true);
      expect(isValidReleaseHttpsApiUrl('http://api.basyta.app/api/v1')).toBe(false);
      expect(isValidReleaseHttpsApiUrl('http://10.0.2.2:4100/api/v1')).toBe(false);
      expect(isValidReleaseHttpsApiUrl('https://10.0.2.2:4100/api/v1')).toBe(false);
      expect(isValidReleaseHttpsApiUrl('https://localhost:4100/api/v1')).toBe(false);
      expect(isValidReleaseHttpsApiUrl('https://127.0.0.1:4100/api/v1')).toBe(false);
      expect(isValidReleaseHttpsApiUrl('https://192.168.1.5/api/v1')).toBe(false);
      expect(isValidReleaseHttpsApiUrl('https://172.16.0.10/api/v1')).toBe(false);
      expect(isValidReleaseHttpsApiUrl('not-a-url')).toBe(false);

      const prevDev = (globalThis as { __DEV__?: boolean }).__DEV__;
      const prevNodeEnv = process.env.NODE_ENV;
      const prevApiBaseUrl = captainEnv.apiBaseUrl;
      try {
        // Release runtime (__DEV__ = false, NODE_ENV = production) must throw on local dev URL
        (globalThis as { __DEV__?: boolean }).__DEV__ = false;
        process.env.NODE_ENV = 'production';
        captainEnv.apiBaseUrl = 'http://10.0.2.2:4100/api/v1';
        setE2eApiBaseUrlOverride('http://127.0.0.1:4100/api/v1');
        expect(() => getCaptainApiBaseUrl()).toThrow(/RELEASE_API_URL_INVALID/);

        // Release runtime accepts valid public HTTPS URL and ignores E2E override
        captainEnv.apiBaseUrl = 'https://api.basyta.app/api/v1';
        setE2eApiBaseUrlOverride('http://127.0.0.1:4100/api/v1');
        expect(getCaptainApiBaseUrl()).toBe('https://api.basyta.app/api/v1');

        // Debug runtime (__DEV__ = true) allows local dev URL
        (globalThis as { __DEV__?: boolean }).__DEV__ = true;
        captainEnv.apiBaseUrl = 'http://10.0.2.2:4100/api/v1';
        expect(getCaptainApiBaseUrl()).toBe('http://10.0.2.2:4100/api/v1');
      } finally {
        (globalThis as { __DEV__?: boolean }).__DEV__ = prevDev;
        process.env.NODE_ENV = prevNodeEnv;
        captainEnv.apiBaseUrl = prevApiBaseUrl;
        setE2eApiBaseUrlOverride(undefined);
      }
    });
  });

  describe('9. Physical Visual Fixes V-01..V-04 (C2.1-C.2)', () => {
    it('V-01: resolves header flexDirection explicitly for both en-US and ar-EG OS locales', () => {
      // On LTR OS (I18nManager.isRTL = false), Arabic must reverse row so logo is right and toggle is left
      expect(resolveHeaderFlexDirection('ar', false)).toBe('row-reverse');
      expect(resolveHeaderFlexDirection('en', false)).toBe('row');

      // On RTL OS (I18nManager.isRTL = true), native Yoga flips row so Arabic stays row and English reverses
      expect(resolveHeaderFlexDirection('ar', true)).toBe('row');
      expect(resolveHeaderFlexDirection('en', true)).toBe('row-reverse');
    });

    it('V-01 & V-02: resolves 2-line title wrapping and visual RTL/LTR text alignment across native RTL states', () => {
      // When native I18nManager.isRTL = false
      expect(resolveHeaderLayout('ar', false)).toEqual({
        flexDirection: 'row-reverse',
        textAlign: 'right',
        writingDirection: 'rtl',
        titleNumberOfLines: 2,
      });
      expect(resolveHeaderLayout('en', false)).toEqual({
        flexDirection: 'row',
        textAlign: 'left',
        writingDirection: 'ltr',
        titleNumberOfLines: 2,
      });

      // When native I18nManager.isRTL = true (Android swaps 'left'/'right' to start/end)
      expect(resolveHeaderLayout('ar', true)).toEqual({
        flexDirection: 'row',
        textAlign: 'left',
        writingDirection: 'rtl',
        titleNumberOfLines: 2,
      });
      expect(resolveHeaderLayout('en', true)).toEqual({
        flexDirection: 'row-reverse',
        textAlign: 'right',
        writingDirection: 'ltr',
        titleNumberOfLines: 2,
      });
    });

    it('V-03: ScreenContainer status bar config matches top safe-area background to icon contrast', () => {
      expect(resolveScreenStatusBarConfig(true)).toEqual({
        backgroundColor: '#123653',
        barStyle: 'light-content',
      });
      expect(resolveScreenStatusBarConfig(false)).toEqual({
        backgroundColor: '#F7F9FC',
        barStyle: 'dark-content',
      });
    });

    it('V-04: TextField vertically centers prefix and TextInput at matching font size', () => {
      const tree = TextField({
        label: 'Mobile Number',
        prefix: '+20',
        value: '',
      }) as unknown as {
        props: {
          children: Array<{
            props?: {
              children?: Array<{ props?: { style?: Record<string, unknown> | Array<Record<string, unknown>> } }>;
            };
          }>;
        };
      };
      const inputRowChildren = tree.props.children[1]!.props!.children!;
      const prefixStyle = inputRowChildren[0]!.props!.style as Record<string, unknown>;
      const inputStyles = inputRowChildren[1]!.props!.style as Array<Record<string, unknown>>;
      expect(prefixStyle.fontSize).toBe(16);
      expect(prefixStyle.textAlignVertical).toBe('center');
      expect(inputStyles[0]!.fontSize).toBe(16);
      expect(inputStyles[0]!.textAlignVertical).toBe('center');
      expect(inputStyles[0]!.paddingVertical).toBe(8);

      // Prefixed phone input stays visually LTR (+20 on left) even when native I18nManager.isRTL = true
      expect(resolvePrefixedInputLtrStyle(false)).toEqual({
        rowFlexDirection: 'row',
        inputTextAlign: 'left',
      });
      expect(resolvePrefixedInputLtrStyle(true)).toEqual({
        rowFlexDirection: 'row-reverse',
        inputTextAlign: 'right',
      });
    });
  });

  describe('10. Babel API URL Environment Inlining (Stage 3.4)', () => {
    type BabelConfigModule = {
      presets?: string[];
      plugins?: unknown[];
    };
    type BabelCoreLike = {
      transformSync: (
        code: string,
        options: { configFile: boolean; babelrc: boolean; plugins: unknown[] },
      ) => { code?: string | null } | null;
    };

    const loadTransform = async (): Promise<(code: string) => string> => {
      const configPath = '../babel.config.js';
      const loadedConfig = (await import(/* @vite-ignore */ configPath)) as
        | BabelConfigModule
        | { default: BabelConfigModule };
      const cfg = 'default' in loadedConfig ? loadedConfig.default : loadedConfig;
      const plugin = cfg.plugins?.[0];
      expect(typeof plugin).toBe('function');

      const nodeModName = 'node:module';
      const nodePathName = 'node:path';
      const nodeMod = (await import(/* @vite-ignore */ nodeModName)) as {
        createRequire: (filename: string) => NodeRequire;
      };
      const nodePath = (await import(/* @vite-ignore */ nodePathName)) as {
        dirname: (p: string) => string;
      };
      const req = nodeMod.createRequire(import.meta.url);
      const presetDir = nodePath.dirname(String(cfg.presets?.[0] ?? ''));
      const babelCorePath = req.resolve('@babel/core', { paths: [presetDir] });
      const babelCore = req(babelCorePath) as BabelCoreLike;

      return (code: string) =>
        babelCore.transformSync(code, {
          configFile: false,
          babelrc: false,
          plugins: [plugin],
        })?.code ?? '';
    };

    const sampleEnvSnippet =
      "const api = process.env.BASYTA_API_URL ?? process.env.EXPO_PUBLIC_API_URL ?? 'http://10.0.2.2:4100/api/v1'; const other = process.env.UNRELATED_SECRET;";

    it('inlines explicit BASYTA_API_URL and safely escapes string literals without touching unrelated vars', async () => {
      const transform = await loadTransform();
      const prevBasyta = process.env.BASYTA_API_URL;
      const prevExpo = process.env.EXPO_PUBLIC_API_URL;
      const prevOther = process.env.UNRELATED_SECRET;
      try {
        process.env.BASYTA_API_URL = 'http://127.0.0.1:4100/api/v1';
        delete process.env.EXPO_PUBLIC_API_URL;
        process.env.UNRELATED_SECRET = 'do-not-inline-me';

        const out = transform(sampleEnvSnippet);

        expect(out).toContain('"http://127.0.0.1:4100/api/v1"');
        expect(out).not.toContain('process.env.BASYTA_API_URL');
        expect(out).toContain('process.env.EXPO_PUBLIC_API_URL');
        expect(out).toContain('process.env.UNRELATED_SECRET');
        expect(out).not.toContain('do-not-inline-me');
      } finally {
        if (prevBasyta === undefined) delete process.env.BASYTA_API_URL;
        else process.env.BASYTA_API_URL = prevBasyta;
        if (prevExpo === undefined) delete process.env.EXPO_PUBLIC_API_URL;
        else process.env.EXPO_PUBLIC_API_URL = prevExpo;
        if (prevOther === undefined) delete process.env.UNRELATED_SECRET;
        else process.env.UNRELATED_SECRET = prevOther;
      }
    });

    it('inlines explicit EXPO_PUBLIC_API_URL while preserving env.ts precedence when BASYTA_API_URL is unset', async () => {
      const transform = await loadTransform();
      const prevBasyta = process.env.BASYTA_API_URL;
      const prevExpo = process.env.EXPO_PUBLIC_API_URL;
      try {
        delete process.env.BASYTA_API_URL;
        process.env.EXPO_PUBLIC_API_URL = 'https://staging.basyta.app/api/v1';

        const out = transform(sampleEnvSnippet);

        expect(out).toContain('process.env.BASYTA_API_URL');
        expect(out).toContain('"https://staging.basyta.app/api/v1"');
        expect(out).not.toContain('process.env.EXPO_PUBLIC_API_URL');
      } finally {
        if (prevBasyta === undefined) delete process.env.BASYTA_API_URL;
        else process.env.BASYTA_API_URL = prevBasyta;
        if (prevExpo === undefined) delete process.env.EXPO_PUBLIC_API_URL;
        else process.env.EXPO_PUBLIC_API_URL = prevExpo;
      }
    });

    it('leaves both env expressions untouched when unset so existing fallback and release fail-closed checks remain active', async () => {
      const transform = await loadTransform();
      const prevBasyta = process.env.BASYTA_API_URL;
      const prevExpo = process.env.EXPO_PUBLIC_API_URL;
      try {
        delete process.env.BASYTA_API_URL;
        delete process.env.EXPO_PUBLIC_API_URL;

        const out = transform(sampleEnvSnippet);

        expect(out).toContain('process.env.BASYTA_API_URL');
        expect(out).toContain('process.env.EXPO_PUBLIC_API_URL');
        expect(out).toContain('http://10.0.2.2:4100/api/v1');

        // Confirm release runtime still rejects http://127.0.0.1:4100/api/v1
        expect(isValidReleaseHttpsApiUrl('http://127.0.0.1:4100/api/v1')).toBe(false);
      } finally {
        if (prevBasyta === undefined) delete process.env.BASYTA_API_URL;
        else process.env.BASYTA_API_URL = prevBasyta;
        if (prevExpo === undefined) delete process.env.EXPO_PUBLIC_API_URL;
        else process.env.EXPO_PUBLIC_API_URL = prevExpo;
      }
    });
  });

  describe('11. Stage 3.5.1 UI Polish Fixes (P-01, P-02, P-03)', () => {
    it('P-01: formats OTP phone with LRI/PDI for display only and never leaks bidi chars into auth API requests', async () => {
      const rawPhone = '+201100000201';
      const displayed = formatPhoneForBidiDisplay(rawPhone);
      expect(displayed).toBe(`\u2066${rawPhone}\u2069`);
      expect(displayed.startsWith('\u2066+20')).toBe(true);
      expect(displayed.endsWith('\u2069')).toBe(true);

      // Verify auth API requests continue sending raw E.164 with zero bidi control characters
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(mockJsonResponse(200, { cooldownSeconds: 60 }))
        .mockResolvedValueOnce(
          mockJsonResponse(200, {
            accessToken: 'acc-p01',
            refreshToken: 'ref-p01',
            user: { id: 'cap-1', role: 'CAPTAIN' },
          }),
        );
      vi.stubGlobal('fetch', fetchMock);

      await requestCaptainOtp(rawPhone);
      await verifyCaptainOtp(rawPhone, '1234');

      const reqBody = JSON.parse(String(fetchMock.mock.calls[0]![1].body)) as { phone: string };
      const verBody = JSON.parse(String(fetchMock.mock.calls[1]![1].body)) as { phone: string };
      expect(reqBody.phone).toBe(rawPhone);
      expect(verBody.phone).toBe(rawPhone);
      expect(/[\u2066\u2069\u200E\u200F]/.test(reqBody.phone)).toBe(false);
      expect(/[\u2066\u2069\u200E\u200F]/.test(verBody.phone)).toBe(false);
    });

    it('P-02: guarantees visual RTL tab & status row order in Arabic and LTR in English across all 4 native RTL states', () => {
      // Arabic + native RTL true -> flexDirection 'row' -> visual left-to-right: profile | finance | home (Home on right)
      expect(resolveDirectionalRowLayout('ar', true)).toEqual({
        flexDirection: 'row',
        visualLeftToRightTabIds: ['profile', 'finance', 'home'],
        visualLeftToRightStatusSlots: ['badge', 'label'],
      });

      // Arabic + native RTL false -> flexDirection 'row-reverse' -> visual left-to-right: profile | finance | home (Home on right)
      expect(resolveDirectionalRowLayout('ar', false)).toEqual({
        flexDirection: 'row-reverse',
        visualLeftToRightTabIds: ['profile', 'finance', 'home'],
        visualLeftToRightStatusSlots: ['badge', 'label'],
      });

      // English + native RTL true -> flexDirection 'row-reverse' -> visual left-to-right: home | finance | profile (Home on left)
      expect(resolveDirectionalRowLayout('en', true)).toEqual({
        flexDirection: 'row-reverse',
        visualLeftToRightTabIds: ['home', 'finance', 'profile'],
        visualLeftToRightStatusSlots: ['label', 'badge'],
      });

      // English + native RTL false -> flexDirection 'row' -> visual left-to-right: home | finance | profile (Home on left)
      expect(resolveDirectionalRowLayout('en', false)).toEqual({
        flexDirection: 'row',
        visualLeftToRightTabIds: ['home', 'finance', 'profile'],
        visualLeftToRightStatusSlots: ['label', 'badge'],
      });
    });

    it('P-03: scrolls OTP input into view at font_scale 2.0 while avoiding unnecessary jumps at font_scale 1.0 or when hidden', () => {
      // Keyboard hidden -> no scroll
      expect(
        computeOtpKeyboardScrollOffset({
          otpSectionY: 320,
          otpSectionHeight: 110,
          windowHeight: 853,
          keyboardHeight: 0,
        }),
      ).toBeNull();

      // Normal font_scale 1.0 (OTP input bottom 230 <= available 853 - 180 - 320 = 353) -> no unnecessary scroll
      expect(
        computeOtpKeyboardScrollOffset({
          otpSectionY: 110,
          otpSectionHeight: 96,
          windowHeight: 853,
          keyboardHeight: 320,
        }),
      ).toBeNull();

      // Large font_scale 2.0 (OTP input bottom 470 > available 853 - 180 - 370 = 303) -> scrolls OTP cleanly into view
      const targetY = computeOtpKeyboardScrollOffset({
        otpSectionY: 320,
        otpSectionHeight: 126,
        windowHeight: 853,
        keyboardHeight: 370,
      });
      expect(targetY).toBe(304);
    });

    it('P-03: OtpInput forwards onFocus and keyboard Done onSubmitEditing callbacks cleanly', () => {
      const onFocus = vi.fn();
      const onSubmitEditing = vi.fn();
      const tree = OtpInput({
        label: 'Verification Code',
        value: '1234',
        onChangeText: vi.fn(),
        onFocus,
        onSubmitEditing,
      }) as unknown as {
        props: {
          children: Array<{
            props?: { onFocus?: () => void; onSubmitEditing?: () => void; returnKeyType?: string };
          }>;
        };
      };
      const inputProps = tree.props.children[1]!.props!;
      expect(inputProps.returnKeyType).toBe('done');
      expect(inputProps.onFocus).toBe(onFocus);
      expect(inputProps.onSubmitEditing).toBe(onSubmitEditing);
    });
  });

  describe('12. Stage 4 Document Uploads Remediation (D-01..D-15)', () => {
    it('D-01: configures launchImageLibrary with quality=1 and no maxWidth/maxHeight to preserve WEBP/PNG/JPEG & HEIC conversion', () => {
      expect(APPLICATION_IMAGE_PICKER_OPTIONS).toEqual({
        mediaType: 'photo',
        selectionLimit: 1,
        quality: 1,
      });
      expect('maxWidth' in APPLICATION_IMAGE_PICKER_OPTIONS).toBe(false);
      expect('maxHeight' in APPLICATION_IMAGE_PICKER_OPTIONS).toBe(false);
    });

    it('D-01/D-05/D-08: safely handles picker rejection, double-tap protection, cancellation, and post-await submit lock', async () => {
      const pickerGuard = createSingleFlightGuard();
      const submitGuard = createSingleFlightGuard();

      // 1. Native picker throws -> caught safely as PICKER_ERROR (no unhandled rejection)
      const throwingPicker = vi.fn().mockRejectedValueOnce(new Error('Native picker crash'));
      const errOutcome = await pickApplicationImageSafely({
        pickerGuard,
        submitGuard,
        isMounted: () => true,
        launchPicker: throwingPicker,
      });
      expect(errOutcome).toEqual({ outcome: 'PICKER_ERROR' });
      expect(throwingPicker).toHaveBeenCalledWith(APPLICATION_IMAGE_PICKER_OPTIONS);
      expect(pickerGuard.isLocked()).toBe(false);

      // 2. Rapid double-tap while picker is open -> second call ignored synchronously
      let resolvePicker!: (res: { didCancel?: boolean; assets?: Array<{ uri: string; type: string; fileSize: number }> }) => void;
      const slowPicker = vi.fn(
        () =>
          new Promise<{ didCancel?: boolean; assets?: Array<{ uri: string; type: string; fileSize: number }> }>(
            (resolve) => {
              resolvePicker = resolve;
            },
          ),
      );
      const firstPick = pickApplicationImageSafely({
        pickerGuard,
        submitGuard,
        isMounted: () => true,
        launchPicker: slowPicker,
      });
      const secondPick = pickApplicationImageSafely({
        pickerGuard,
        submitGuard,
        isMounted: () => true,
        launchPicker: slowPicker,
      });
      expect(await secondPick).toEqual({ outcome: 'IGNORED' });
      resolvePicker({
        assets: [{ uri: 'file:///id-front.webp', type: 'image/webp', fileSize: 120_000 }],
      });
      expect(await firstPick).toEqual({
        outcome: 'SELECTED',
        asset: { uri: 'file:///id-front.webp', type: 'image/webp', fileSize: 120_000 },
      });
      expect(slowPicker).toHaveBeenCalledTimes(1);

      // 3. Cancellation preserved without error
      const cancelOutcome = await pickApplicationImageSafely({
        pickerGuard,
        submitGuard,
        isMounted: () => true,
        launchPicker: vi.fn().mockResolvedValueOnce({ didCancel: true }),
      });
      expect(cancelOutcome).toEqual({ outcome: 'CANCELLED' });

      // 4. Submit lock acquired while picker is awaiting -> result ignored cleanly
      let resolveLockedPicker!: (res: { assets: Array<{ uri: string; type: string; fileSize: number }> }) => void;
      let releaseSubmit!: () => void;
      const pickWhileSubmitStarts = pickApplicationImageSafely({
        pickerGuard,
        submitGuard,
        isMounted: () => true,
        launchPicker: vi.fn(
          () =>
            new Promise<{ assets: Array<{ uri: string; type: string; fileSize: number }> }>(
              (resolve) => {
                resolveLockedPicker = resolve;
              },
            ),
        ),
      });
      const submitHold = submitGuard.run(
        () =>
          new Promise<void>((resolve) => {
            releaseSubmit = resolve;
          }),
      );
      resolveLockedPicker({
        assets: [{ uri: 'file:///late.jpg', type: 'image/jpeg', fileSize: 80_000 }],
      });
      expect(await pickWhileSubmitStarts).toEqual({ outcome: 'IGNORED' });
      releaseSubmit();
      await submitHold;
    });

    it('D-02 & D-04: rejects zero-byte files and normalizes uppercase/whitespace MIME before multipart FormData', async () => {
      expect(
        validateApplicationImageAsset({ uri: 'file:///empty.jpg', type: 'image/jpeg', fileSize: 0 }),
      ).toBe('INVALID_IMAGE_FILE');
      expect(
        validateApplicationImageAsset({ uri: 'file:///neg.jpg', type: 'image/jpeg', fileSize: -1 }),
      ).toBe('INVALID_IMAGE_FILE');
      expect(
        validateApplicationImageAsset({
          uri: 'file:///upper.jpg',
          type: '  IMAGE/JPEG  ',
          fileSize: 42_000,
        }),
      ).toBe('OK');

      const originalFormData = (globalThis as { FormData?: unknown }).FormData;
      const appended: Array<{ key: string; value: unknown }> = [];
      class SpyFormData {
        append(key: string, value: unknown) {
          appended.push({ key, value });
        }
      }
      vi.stubGlobal('FormData', SpyFormData);
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(mockJsonResponse(201, { docType: 'NATIONAL_ID_FRONT' }));
      vi.stubGlobal('fetch', fetchMock);

      try {
        await uploadCaptainApplicationDocument('NATIONAL_ID_FRONT', {
          uri: 'file:///upper.jpg',
          type: '  IMAGE/JPEG ',
          fileName: 'upper.jpg',
        });
      } finally {
        vi.stubGlobal('FormData', originalFormData);
      }

      expect(appended).toHaveLength(1);
      expect(appended[0]!.key).toBe('file');
      expect((appended[0]!.value as { type: string }).type).toBe('image/jpeg');
    });

    it('D-03: maps HTTP 413, PAYLOAD_TOO_LARGE, DOCUMENT_FILE_REQUIRED, INVALID_CAPTAIN_APPLICATION_DOCUMENT_TYPE and CAPTAIN_API_TIMEOUT', () => {
      expect(mapApplicationErrorCode({ status: 413 }, 'en')).toContain('5 MB');
      expect(mapApplicationErrorCode({ code: 'PAYLOAD_TOO_LARGE' }, 'ar')).toContain('5 ميجابايت');
      expect(mapApplicationErrorCode({ code: 'DOCUMENT_FILE_REQUIRED' }, 'en')).toContain('non-empty');
      expect(mapApplicationErrorCode({ code: 'DOCUMENT_FILE_REQUIRED' }, 'ar')).toContain('غير فارغ');
      expect(
        mapApplicationErrorCode({ code: 'INVALID_CAPTAIN_APPLICATION_DOCUMENT_TYPE' }, 'en'),
      ).toContain('not supported');
      expect(mapApplicationErrorCode(new Error('CAPTAIN_API_TIMEOUT'), 'en')).toContain('timed out');
      expect(mapApplicationErrorCode(new Error('CAPTAIN_API_TIMEOUT'), 'ar')).toContain('مهلة');
    });

    it('D-09: APPROVED status transition guard executes onApproved exactly once and avoids rerender loops', () => {
      const guard = createApprovedTransitionGuard();
      const onApproved = vi.fn();

      expect(guard.notifyIfApproved('PENDING', onApproved)).toBe(false);
      expect(guard.notifyIfApproved('UNDER_REVIEW', onApproved)).toBe(false);
      expect(onApproved).not.toHaveBeenCalled();

      // First transition to APPROVED fires once
      expect(guard.notifyIfApproved('APPROVED', onApproved)).toBe(true);
      // Repeated rerenders with APPROVED do not re-fire
      expect(guard.notifyIfApproved('APPROVED', onApproved)).toBe(false);
      expect(guard.notifyIfApproved('APPROVED', onApproved)).toBe(false);
      expect(onApproved).toHaveBeenCalledTimes(1);

      // Reset if status changes away and returns to APPROVED later
      expect(guard.notifyIfApproved('PENDING', onApproved)).toBe(false);
      expect(guard.notifyIfApproved('APPROVED', onApproved)).toBe(true);
      expect(onApproved).toHaveBeenCalledTimes(2);
    });

    it('D-10: maps UNDER_REVIEW to captainApp.profile.statusUnderReview and prevents duplicate Refresh Status requests', async () => {
      expect(getApplicationStatusDisplay('UNDER_REVIEW', 'ar')).toEqual({
        label: 'قيد التدقيق',
        tone: 'golden',
      });
      expect(getApplicationStatusDisplay('UNDER_REVIEW', 'en')).toEqual({
        label: 'Under Review',
        tone: 'golden',
      });
      expect(getApplicationStatusDisplay('APPROVED', 'en')).toEqual({
        label: 'Approved',
        tone: 'green',
      });

      const guard = createSingleFlightGuard();
      let resolveProfile!: (res: { data?: null }) => void;
      const refetchProfile = vi.fn(
        () =>
          new Promise<{ data?: null }>((resolve) => {
            resolveProfile = resolve;
          }),
      );
      const refetchApplication = vi.fn().mockResolvedValue({});

      const firstRefresh = refreshCaptainApplicationStatus({
        guard,
        refetchProfile,
        refetchApplication,
      });
      const duplicateRefresh = refreshCaptainApplicationStatus({
        guard,
        refetchProfile,
        refetchApplication,
      });
      expect(await duplicateRefresh).toBe('IGNORED');

      resolveProfile({ data: null });
      expect(await firstRefresh).toBe('APPLICATION_REFRESHED');
      expect(refetchProfile).toHaveBeenCalledTimes(1);
      expect(refetchApplication).toHaveBeenCalledTimes(1);

      // When profile now exists (approved on server), short-circuit without calling application refetch
      const approvedRefresh = await refreshCaptainApplicationStatus({
        guard,
        refetchProfile: vi.fn().mockResolvedValue({
          data: {
            userId: 'cap-1',
            fullName: 'Test',
            vehicleType: 'MOTORCYCLE',
            approvalStatus: 'APPROVED',
            availability: 'UNAVAILABLE',
            rejectionReason: null,
            ratingAvg: '5.0',
          },
        }),
        refetchApplication,
      });
      expect(approvedRefresh).toBe('APPROVED_PROFILE_LOADED');
      expect(refetchApplication).toHaveBeenCalledTimes(1);
    });

    it('D-06/D-07/D-14: emits sequential upload progress (1 / 3), distinguishes missing vs retry copy, and truncates long filenames', async () => {
      const progressEvents: Array<{ current: number; total: number; docType: string }> = [];
      const res = await uploadPendingApplicationDocuments({
        selectedImages: {
          NATIONAL_ID_FRONT: { uri: 'file:///f.jpg', type: 'image/jpeg', fileSize: 1000 },
          NATIONAL_ID_BACK: { uri: 'file:///b.png', type: 'image/png', fileSize: 1000 },
          PERSONAL_PHOTO: { uri: 'file:///p.webp', type: 'image/webp', fileSize: 1000 },
        },
        uploader: vi.fn().mockResolvedValue(undefined),
        onProgress: (p) => progressEvents.push(p),
      });
      expect(res.uploaded).toHaveLength(3);
      expect(progressEvents).toEqual([
        { current: 1, total: 3, docType: 'NATIONAL_ID_FRONT' },
        { current: 2, total: 3, docType: 'NATIONAL_ID_BACK' },
        { current: 3, total: 3, docType: 'PERSONAL_PHOTO' },
      ]);

      expect(formatUploadProgressLabel(1, 3, 'ar')).toBe('جاري رفع المستند 1 / 3');
      expect(formatUploadProgressLabel(2, 3, 'en')).toBe('Uploading document 2 / 3');

      expect(getUploadOnlyCopy(false, 'en').buttonLabel).toBe('Upload Missing Documents');
      expect(getUploadOnlyCopy(true, 'en').buttonLabel).toBe('Retry Remaining Uploads');
      expect(getUploadOnlyCopy(false, 'ar').buttonLabel).toBe('رفع المستندات المتبقية');
      expect(getUploadOnlyCopy(true, 'ar').buttonLabel).toBe('إعادة رفع الصور المتبقية');

      expect(formatConciseFileName('front.jpg')).toBe('front.jpg');
      const longTruncated = formatConciseFileName(
        'rn_image_picker_lib_temp_12345678-1234-4321-8765-1234567890ab.webp',
      );
      expect(longTruncated).toBeTruthy();
      expect(longTruncated!.length).toBeLessThanOrEqual(28);
      expect(longTruncated!.endsWith('.webp')).toBe(true);
    });

    it('D-11/D-12/D-13: formats verifiedPhone LTR without mutating submission payload and resolves all 4 locale/native RTL layouts', () => {
      const rawPhone = '+201100000202';
      const displayed = formatPhoneForBidiDisplay(rawPhone);
      expect(displayed).toBe(`\u2066${rawPhone}\u2069`);

      // Submission validation receives raw phone with zero bidi control characters
      const validation = validateCaptainApplicationSubmission({
        phone: rawPhone,
        fullName: 'أحمد علي',
        nationalId: '٢٩٩٩٩٩٠٠٠٠٠٠٠٢',
        selectedImages: {
          NATIONAL_ID_FRONT: { uri: 'file:///f.jpg', type: 'image/jpeg', fileSize: 1000 },
          NATIONAL_ID_BACK: { uri: 'file:///b.png', type: 'image/png', fileSize: 1000 },
          PERSONAL_PHOTO: { uri: 'file:///p.webp', type: 'image/webp', fileSize: 1000 },
        },
        uploadedDocs: new Set(),
      });
      expect(validation).toEqual({
        valid: true,
        normalizedFullName: 'أحمد علي',
        normalizedNationalId: '29999900000002',
      });

      // All 4 (locale, nativeIsRtl) combinations for imageHeaderRow & vehicleButtons
      expect(resolveApplicationRowLayout('ar', true)).toEqual({
        flexDirection: 'row',
        textAlign: 'left',
        writingDirection: 'rtl',
        visualLeftToRightImageHeaderSlots: ['badge', 'title'],
        visualLeftToRightVehicleSlots: ['TRICYCLE', 'MOTORCYCLE'],
      });
      expect(resolveApplicationRowLayout('ar', false)).toEqual({
        flexDirection: 'row-reverse',
        textAlign: 'right',
        writingDirection: 'rtl',
        visualLeftToRightImageHeaderSlots: ['badge', 'title'],
        visualLeftToRightVehicleSlots: ['TRICYCLE', 'MOTORCYCLE'],
      });
      expect(resolveApplicationRowLayout('en', true)).toEqual({
        flexDirection: 'row-reverse',
        textAlign: 'right',
        writingDirection: 'ltr',
        visualLeftToRightImageHeaderSlots: ['title', 'badge'],
        visualLeftToRightVehicleSlots: ['MOTORCYCLE', 'TRICYCLE'],
      });
      expect(resolveApplicationRowLayout('en', false)).toEqual({
        flexDirection: 'row',
        textAlign: 'left',
        writingDirection: 'ltr',
        visualLeftToRightImageHeaderSlots: ['title', 'badge'],
        visualLeftToRightVehicleSlots: ['MOTORCYCLE', 'TRICYCLE'],
      });

      // Font scale 2.0 responsive layout rules prevent header/badge collisions and cramped vehicle buttons
      expect(captainApplicationStyles.imageHeaderRow.flexWrap).toBe('wrap');
      expect(captainApplicationStyles.vehicleButtons.flexWrap).toBe('wrap');
      expect(captainApplicationStyles.vehicleButtonSlot.minWidth).toBeGreaterThanOrEqual(130);
      expect(captainApplicationStyles.ltrPhoneInput.writingDirection).toBe('ltr');
    });
  });
});
