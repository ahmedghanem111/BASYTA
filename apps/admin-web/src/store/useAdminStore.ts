import { DEFAULT_LOCALE, getDirection, SupportedLocale } from '@basyta/localization';
import { create } from 'zustand';

export const REFRESH_TOKEN_STORAGE_KEY = 'basyta_admin_refresh_token';

export type AdminSessionStatus =
  | 'UNAUTHENTICATED'
  | 'RESTORING'
  | 'AUTHENTICATED'
  | 'UNKNOWN_REFRESH_RESULT';

export type AdminSessionNotice =
  | 'UNKNOWN_REFRESH_RESULT'
  | 'SERVER_LOGOUT_UNCONFIRMED'
  | null;

export function readStoredRefreshToken(): string | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    const value = window.sessionStorage.getItem(REFRESH_TOKEN_STORAGE_KEY);
    return value && value.trim().length > 0 ? value : null;
  } catch {
    return null;
  }
}

export function writeStoredRefreshToken(token: string): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    window.sessionStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, token);
  } catch {
    // ignore storage errors in restricted contexts
  }
}

export function removeStoredRefreshToken(): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    window.sessionStorage.removeItem(REFRESH_TOKEN_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

/**
 * Decodes the JWT payload in the browser using Base64URL without verifying the signature.
 * Used strictly for UI navigation and visibility; all API authorization is enforced by Backend guards.
 */
export function extractAdminTokenPermissions(
  token: string | null,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): string[] | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) return null;

  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const json = new TextDecoder().decode(bytes);
    const payload = JSON.parse(json) as unknown;

    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return null;
    }

    const record = payload as Record<string, unknown>;
    if (record.role !== 'ADMIN') {
      return null;
    }

    if (typeof record.exp !== 'number' || !Number.isFinite(record.exp) || record.exp <= nowSeconds) {
      return null;
    }

    if (!Array.isArray(record.permissions)) {
      return null;
    }

    const validPermissions: string[] = [];
    for (const item of record.permissions) {
      if (typeof item !== 'string' || item.trim().length === 0) {
        return null;
      }
      validPermissions.push(item);
    }

    return validPermissions;
  } catch {
    return null;
  }
}

export function extractTokenExpirySeconds(token: string | null): number | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const payload = JSON.parse(atob(padded)) as { exp?: unknown };
    return typeof payload?.exp === 'number' && Number.isFinite(payload.exp) ? payload.exp : null;
  } catch {
    return null;
  }
}

interface AdminAppState {
  locale: SupportedLocale;
  sidebarOpen: boolean;
  accessToken: string | null;
  tokenPermissions: string[] | null;
  sessionStatus: AdminSessionStatus;
  sessionEpoch: number;
  sessionNotice: AdminSessionNotice;
  setLocale: (locale: SupportedLocale) => void;
  toggleLocale: () => void;
  toggleSidebar: () => void;
  setAccessToken: (token: string | null) => void;
  setAuthenticatedSession: (params: {
    accessToken: string;
    refreshToken?: string;
  }) => boolean;
  markRestoringSession: () => void;
  markUnknownRefreshResult: (expectedEpoch: number) => void;
  setSessionNotice: (notice: AdminSessionNotice) => void;
  clearSession: (notice?: AdminSessionNotice) => void;
}

export const useAdminStore = create<AdminAppState>((set, get) => ({
  locale: DEFAULT_LOCALE,
  sidebarOpen: true,
  accessToken: null,
  tokenPermissions: null,
  sessionStatus: 'UNAUTHENTICATED',
  sessionEpoch: 0,
  sessionNotice: null,
  setLocale: (locale) => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = locale;
      document.documentElement.dir = getDirection(locale);
    }
    set({ locale });
  },
  toggleLocale: () => {
    const next: SupportedLocale = get().locale === 'ar' ? 'en' : 'ar';
    get().setLocale(next);
  },
  toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
  setAccessToken: (accessToken) => {
    if (!accessToken) {
      get().clearSession();
      return;
    }
    get().setAuthenticatedSession({ accessToken });
  },
  setAuthenticatedSession: ({ accessToken, refreshToken }) => {
    const tokenPermissions = extractAdminTokenPermissions(accessToken);
    if (!tokenPermissions) {
      get().clearSession();
      return false;
    }
    if (refreshToken) {
      writeStoredRefreshToken(refreshToken);
    }
    set((state) => ({
      accessToken,
      tokenPermissions,
      sessionStatus: 'AUTHENTICATED',
      sessionNotice: null,
      sessionEpoch: state.sessionEpoch + 1,
    }));
    return true;
  },
  markRestoringSession: () =>
    set({
      accessToken: null,
      tokenPermissions: null,
      sessionStatus: 'RESTORING',
      sessionNotice: null,
    }),
  markUnknownRefreshResult: (expectedEpoch) => {
    if (get().sessionEpoch !== expectedEpoch) return;
    set({
      accessToken: null,
      tokenPermissions: null,
      sessionStatus: 'UNKNOWN_REFRESH_RESULT',
      sessionNotice: 'UNKNOWN_REFRESH_RESULT',
    });
  },
  setSessionNotice: (sessionNotice) => set({ sessionNotice }),
  clearSession: (notice = null) => {
    removeStoredRefreshToken();
    set((state) => ({
      accessToken: null,
      tokenPermissions: null,
      sessionStatus: 'UNAUTHENTICATED',
      sessionNotice: notice,
      sessionEpoch: state.sessionEpoch + 1,
    }));
  },
}));
