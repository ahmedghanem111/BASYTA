import {
  extractTokenExpirySeconds,
  readStoredRefreshToken,
  useAdminStore,
} from '../store/useAdminStore';

export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:4100/api/v1';

interface AuthRefreshResponse {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
}

const AUTH_BYPASS_PATHS = new Set(['/auth/admin/login', '/auth/refresh', '/auth/logout']);

let inFlightRefresh: Promise<string | null> | null = null;
let proactiveRefreshTimer: ReturnType<typeof setTimeout> | null = null;

export function clearProactiveRefreshTimer(): void {
  if (proactiveRefreshTimer !== null) {
    clearTimeout(proactiveRefreshTimer);
    proactiveRefreshTimer = null;
  }
}

export function scheduleProactiveRefresh(expiresInSeconds?: number): void {
  clearProactiveRefreshTimer();
  const state = useAdminStore.getState();
  if (state.sessionStatus !== 'AUTHENTICATED' || !state.accessToken || !readStoredRefreshToken()) {
    return;
  }

  let ttlSeconds = expiresInSeconds;
  if (typeof ttlSeconds !== 'number' || !Number.isFinite(ttlSeconds) || ttlSeconds <= 0) {
    const exp = extractTokenExpirySeconds(state.accessToken);
    if (!exp) return;
    ttlSeconds = exp - Math.floor(Date.now() / 1000);
  }

  if (ttlSeconds <= 0) return;
  const delayMs =
    ttlSeconds > 60
      ? (ttlSeconds - 60) * 1000
      : Math.max(1000, Math.floor((ttlSeconds * 1000) / 2));

  proactiveRefreshTimer = setTimeout(() => {
    proactiveRefreshTimer = null;
    void refreshAccessToken();
  }, delayMs);
}

export function resetAuthClientStateForTests(): void {
  inFlightRefresh = null;
  clearProactiveRefreshTimer();
}

export async function refreshAccessToken(): Promise<string | null> {
  const current = useAdminStore.getState();
  if (current.sessionStatus === 'UNKNOWN_REFRESH_RESULT') {
    return null;
  }

  if (inFlightRefresh) {
    return inFlightRefresh;
  }

  const storedRefreshToken = readStoredRefreshToken();
  if (!storedRefreshToken) {
    clearProactiveRefreshTimer();
    current.clearSession();
    return null;
  }

  const capturedEpoch = current.sessionEpoch;

  inFlightRefresh = (async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: storedRefreshToken }),
      });

      if (useAdminStore.getState().sessionEpoch !== capturedEpoch) {
        return null;
      }

      if (response.status === 401 || response.status === 403) {
        clearProactiveRefreshTimer();
        useAdminStore.getState().clearSession();
        return null;
      }

      if (!response.ok) {
        clearProactiveRefreshTimer();
        useAdminStore.getState().markUnknownRefreshResult(capturedEpoch);
        return null;
      }

      const data = (await response.json()) as Partial<AuthRefreshResponse>;
      if (useAdminStore.getState().sessionEpoch !== capturedEpoch) {
        return null;
      }

      if (!data?.accessToken || !data?.refreshToken) {
        clearProactiveRefreshTimer();
        useAdminStore.getState().markUnknownRefreshResult(capturedEpoch);
        return null;
      }

      const ok = useAdminStore.getState().setAuthenticatedSession({
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
      });

      if (!ok) {
        clearProactiveRefreshTimer();
        return null;
      }

      scheduleProactiveRefresh(data.expiresInSeconds);
      return data.accessToken;
    } catch {
      if (useAdminStore.getState().sessionEpoch === capturedEpoch) {
        clearProactiveRefreshTimer();
        useAdminStore.getState().markUnknownRefreshResult(capturedEpoch);
      }
      return null;
    } finally {
      inFlightRefresh = null;
    }
  })();

  return inFlightRefresh;
}

export async function restoreAdminSession(): Promise<boolean> {
  const storedRefreshToken = readStoredRefreshToken();
  if (!storedRefreshToken) {
    if (useAdminStore.getState().sessionStatus === 'RESTORING') {
      useAdminStore.getState().clearSession();
    }
    return false;
  }

  useAdminStore.getState().markRestoringSession();
  const nextToken = await refreshAccessToken();
  return Boolean(nextToken);
}

export async function logoutAdminSession(): Promise<{ serverRevoked: boolean }> {
  const storedRefreshToken = readStoredRefreshToken();
  clearProactiveRefreshTimer();
  useAdminStore.getState().clearSession();

  if (!storedRefreshToken) {
    return { serverRevoked: true };
  }

  try {
    const response = await fetch(`${API_BASE_URL}/auth/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: storedRefreshToken }),
    });
    if (!response.ok) {
      useAdminStore.getState().setSessionNotice('SERVER_LOGOUT_UNCONFIRMED');
      return { serverRevoked: false };
    }
    return { serverRevoked: true };
  } catch {
    useAdminStore.getState().setSessionNotice('SERVER_LOGOUT_UNCONFIRMED');
    return { serverRevoked: false };
  }
}

export async function apiFetch<T>(
  path: string,
  init?: RequestInit,
  retried = false,
): Promise<T> {
  const isAuthBypass = AUTH_BYPASS_PATHS.has(path);
  const state = useAdminStore.getState();

  if (
    !isAuthBypass &&
    (state.sessionStatus === 'RESTORING' || state.sessionStatus === 'UNKNOWN_REFRESH_RESULT')
  ) {
    throw new Error('SESSION_NOT_READY');
  }

  const token = state.accessToken;
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
  });

  if (
    response.status === 401 &&
    !isAuthBypass &&
    !retried &&
    readStoredRefreshToken() &&
    useAdminStore.getState().sessionStatus === 'AUTHENTICATED'
  ) {
    const nextToken = await refreshAccessToken();
    if (nextToken) {
      return apiFetch<T>(path, init, true);
    }
    throw new Error('UNAUTHORIZED');
  }

  if (!response.ok) {
    let code = `API_ERROR_${response.status}`;
    try {
      const body = (await response.json()) as { code?: string; message?: string };
      if (body?.code) code = body.code;
    } catch {
      // ignore non-JSON error body
    }
    throw new Error(code);
  }

  return (await response.json()) as T;
}

export async function apiFetchBlob(path: string, retried = false): Promise<Blob> {
  const state = useAdminStore.getState();
  if (
    state.sessionStatus === 'RESTORING' ||
    state.sessionStatus === 'UNKNOWN_REFRESH_RESULT'
  ) {
    throw new Error('SESSION_NOT_READY');
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    headers: state.accessToken ? { Authorization: `Bearer ${state.accessToken}` } : {},
  });
  if (
    response.status === 401 &&
    !retried &&
    readStoredRefreshToken() &&
    useAdminStore.getState().sessionStatus === 'AUTHENTICATED'
  ) {
    if (await refreshAccessToken()) return apiFetchBlob(path, true);
    throw new Error('UNAUTHORIZED');
  }
  if (!response.ok) {
    let code = `API_ERROR_${response.status}`;
    try {
      const body = (await response.json()) as { code?: string };
      if (body?.code) code = body.code;
    } catch {
      // ignore non-JSON error body
    }
    throw new Error(code);
  }
  return response.blob();
}
