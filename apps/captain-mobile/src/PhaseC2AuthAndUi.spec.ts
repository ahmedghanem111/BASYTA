import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDirection, translate } from '@basyta/localization';

vi.mock('react-native', () => ({
  I18nManager: {
    isRTL: false,
    allowRTL: vi.fn(),
    forceRTL: vi.fn(),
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
}));

import {
  fetchCaptainProfile,
  logoutCaptainSession,
  refreshCaptainSession,
  requestCaptainOtp,
  resetCaptainAuthClientForTests,
  verifyCaptainOtp,
} from './lib/apiClient';
import { normalizeEgyptianPhoneToE164 } from './screens/auth/OtpLoginScreen';
import { useCaptainStore } from './store/useAppStore';

function mockJsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
    json: async () => body,
  } as unknown as Response;
}

describe('Phase C2: Captain Mobile Auth, Session, Localization & E2E Preservation', () => {
  beforeEach(() => {
    resetCaptainAuthClientForTests();
    useCaptainStore.getState().clearSession();
    useCaptainStore.getState().setSessionNotice(null);
    useCaptainStore.getState().setLocale('ar');
    vi.restoreAllMocks();
  });

  it('normalizes Egyptian mobile numbers to E.164 and rejects invalid inputs', () => {
    expect(normalizeEgyptianPhoneToE164('01012345678')).toBe('+201012345678');
    expect(normalizeEgyptianPhoneToE164('011 9876 5432')).toBe('+201198765432');
    expect(normalizeEgyptianPhoneToE164('201234567890')).toBe('+201234567890');
    expect(normalizeEgyptianPhoneToE164('+201555555555')).toBe('+201555555555');
    expect(normalizeEgyptianPhoneToE164('12345')).toBeNull();
    expect(normalizeEgyptianPhoneToE164('02012345678')).toBeNull();
  });

  it('requests OTP and verifies OTP into authenticated in-memory session', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(mockJsonResponse(201, { cooldownSeconds: 60 }))
      .mockResolvedValueOnce(
        mockJsonResponse(201, {
          accessToken: 'jwt-access-1',
          refreshToken: 'jwt-refresh-1',
          user: { id: 'cap-user-1', role: 'CAPTAIN' },
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const otpRes = await requestCaptainOtp('+201012345678');
    expect(otpRes.cooldownSeconds).toBe(60);

    const verifyRes = await verifyCaptainOtp('+201012345678', '1234');
    useCaptainStore.getState().setAuthenticatedSession({
      captainId: verifyRes.user.id,
      accessToken: verifyRes.accessToken,
      refreshToken: verifyRes.refreshToken,
    });

    const state = useCaptainStore.getState();
    expect(state.captainId).toBe('cap-user-1');
    expect(state.accessToken).toBe('jwt-access-1');
    expect(state.refreshToken).toBe('jwt-refresh-1');
    expect(state.sessionStatus).toBe('AUTHENTICATED');
  });

  it('propagates backend OTP error codes accurately', async () => {
    for (const code of [
      'INVALID_OTP',
      'OTP_EXPIRED',
      'OTP_RESEND_COOLDOWN',
      'ROLE_MISMATCH',
      'ACCOUNT_SUSPENDED',
    ]) {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValueOnce(mockJsonResponse(400, { code })),
      );

      await expect(verifyCaptainOtp('+201012345678', '0000')).rejects.toMatchObject({
        status: 400,
        code,
      });
    }
  });

  it('coalesces concurrent refreshCaptainSession calls into a single /auth/refresh request', async () => {
    useCaptainStore.getState().setAuthenticatedSession({
      captainId: 'cap-1',
      accessToken: 'old-access',
      refreshToken: 'old-refresh',
    });

    const fetchMock = vi.fn().mockResolvedValueOnce(
      mockJsonResponse(201, {
        accessToken: 'new-access',
        refreshToken: 'new-refresh',
        user: { id: 'cap-1', role: 'CAPTAIN' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const [t1, t2, t3] = await Promise.all([
      refreshCaptainSession(),
      refreshCaptainSession(),
      refreshCaptainSession(),
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(t1).toBe('new-access');
    expect(t2).toBe('new-access');
    expect(t3).toBe('new-access');
    expect(useCaptainStore.getState().refreshToken).toBe('new-refresh');
  });

  it('enters UNKNOWN_REFRESH_RESULT on ambiguous 5xx/network failure and never reuses old token', async () => {
    useCaptainStore.getState().setAuthenticatedSession({
      captainId: 'cap-1',
      accessToken: 'old-access',
      refreshToken: 'old-refresh',
    });

    const fetchMock = vi.fn().mockRejectedValueOnce(new Error('Network timeout'));
    vi.stubGlobal('fetch', fetchMock);

    const result = await refreshCaptainSession();
    expect(result).toBeNull();
    expect(useCaptainStore.getState().sessionStatus).toBe('UNKNOWN_REFRESH_RESULT');

    // Subsequent refresh call while UNKNOWN_REFRESH_RESULT must not reuse old-refresh
    const secondResult = await refreshCaptainSession();
    expect(secondResult).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('clears session on definitive 401 refresh rejection', async () => {
    useCaptainStore.getState().setAuthenticatedSession({
      captainId: 'cap-1',
      accessToken: 'old-access',
      refreshToken: 'revoked-refresh',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(mockJsonResponse(401, { code: 'INVALID_TOKEN' })),
    );

    const result = await refreshCaptainSession();
    expect(result).toBeNull();
    const state = useCaptainStore.getState();
    expect(state.accessToken).toBeNull();
    expect(state.refreshToken).toBeNull();
    expect(state.sessionStatus).toBe('UNAUTHENTICATED');
    expect(state.sessionNotice).toBeNull();
  });

  it('protects against stale refresh response overwriting a newer login via sessionEpoch', async () => {
    useCaptainStore.getState().setAuthenticatedSession({
      captainId: 'cap-old',
      accessToken: 'access-old',
      refreshToken: 'refresh-old',
    });

    let resolveRefresh!: (res: Response) => void;
    const pendingRefresh = new Promise<Response>((resolve) => {
      resolveRefresh = resolve;
    });

    vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(pendingRefresh));

    const refreshPromise = refreshCaptainSession();

    // Newer login completes while old refresh is in-flight
    useCaptainStore.getState().setAuthenticatedSession({
      captainId: 'cap-new',
      accessToken: 'access-new',
      refreshToken: 'refresh-new',
    });

    resolveRefresh(
      mockJsonResponse(201, {
        accessToken: 'stale-rotated-access',
        refreshToken: 'stale-rotated-refresh',
      }),
    );

    const result = await refreshPromise;
    expect(result).toBeNull();
    const state = useCaptainStore.getState();
    expect(state.captainId).toBe('cap-new');
    expect(state.accessToken).toBe('access-new');
    expect(state.refreshToken).toBe('refresh-new');
  });

  it('clears local session on logout and sets SERVER_LOGOUT_UNCONFIRMED when offline', async () => {
    useCaptainStore.getState().setAuthenticatedSession({
      captainId: 'cap-1',
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
    });

    vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new Error('Offline')));
    const res = await logoutCaptainSession();

    expect(res.serverRevoked).toBe(false);
    const state = useCaptainStore.getState();
    expect(state.accessToken).toBeNull();
    expect(state.refreshToken).toBeNull();
    expect(state.sessionStatus).toBe('UNAUTHENTICATED');
    expect(state.sessionNotice).toBe('SERVER_LOGOUT_UNCONFIRMED');
  });

  it('surfaces 404 CAPTAIN_PROFILE_NOT_FOUND cleanly from fetchCaptainProfile', async () => {
    useCaptainStore.getState().setAuthSession('cap-1', 'e2e-token-1');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        mockJsonResponse(404, { code: 'CAPTAIN_PROFILE_NOT_FOUND' }),
      ),
    );

    await expect(fetchCaptainProfile()).rejects.toMatchObject({
      status: 404,
      code: 'CAPTAIN_PROFILE_NOT_FOUND',
    });
  });

  it('preserves e2eCaptainToken auth injection compatibility and RTL/LTR localization', () => {
    useCaptainStore.getState().setAuthSession('e2e-captain-id', 'e2e-captain-jwt');
    expect(useCaptainStore.getState().captainId).toBe('e2e-captain-id');
    expect(useCaptainStore.getState().accessToken).toBe('e2e-captain-jwt');
    expect(useCaptainStore.getState().sessionStatus).toBe('AUTHENTICATED');

    expect(getDirection('ar')).toBe('rtl');
    expect(translate('ar', 'captainApp.auth.sendOtp')).toBeTruthy();

    useCaptainStore.getState().setLocale('en');
    expect(getDirection('en')).toBe('ltr');
    expect(translate('en', 'captainApp.auth.sendOtp')).toBeTruthy();
  });
});
