import { getCaptainApiBaseUrl } from '../config/env';
import { CaptainAvailability, CaptainProfileDto, useCaptainStore } from '../store/useAppStore';

export const DEFAULT_API_TIMEOUT_MS = 5_000;
export const AUTH_REQUEST_TIMEOUT_MS = 8_000;

export interface CaptainApiRequestInit extends RequestInit {
  timeoutMs?: number;
  skipAuthRefresh?: boolean;
}

export interface CaptainApiError extends Error {
  status?: number;
  code?: string;
}

export interface AuthTokenResponse {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
  user: {
    id: string;
    role: string;
    preferredLang: string;
  };
}

export type CaptainApplicationDocType = 'NATIONAL_ID_FRONT' | 'NATIONAL_ID_BACK' | 'PERSONAL_PHOTO';

export interface CaptainApplicationDto {
  userId: string;
  fullName: string;
  vehicleType: 'MOTORCYCLE' | 'TRICYCLE';
  status: 'PENDING' | 'UNDER_REVIEW' | 'APPROVED' | 'REJECTED';
  rejectionReason: string | null;
  documents: Array<{
    docType: CaptainApplicationDocType;
    mimeType: string;
    sizeBytes: number;
    createdAt: string;
  }>;
}

export interface CaptainApplicationContextDto {
  phone: string | null;
  application: CaptainApplicationDto | null;
}

export interface CaptainAvailabilityUpdateResponse {
  userId: string;
  availability: CaptainAvailability;
  approvalStatus?: string;
}

export interface CaptainWalletDto {
  captainId: string;
  currency: string;
  economicEntitlements: string;
  directCashCollected: string;
  heldByPlatform: string;
  platformDebt: string;
  netBalance: string;
  totalConfirmedPayments: string;
  financialRestricted: boolean;
  debtThreshold: {
    configured: boolean;
    amount: string | null;
  };
  updatedAt: string;
}

interface RotatedTokenRecord {
  nextToken: string;
  captainId: string;
  epochAfterRotation: number;
}

let inFlightRefresh: Promise<string | null> | null = null;
const rotatedAccessTokens = new Map<string, RotatedTokenRecord>();
const MAX_ROTATED_TOKEN_RECORDS = 20;

export function resetCaptainAuthClientForTests(): void {
  inFlightRefresh = null;
  rotatedAccessTokens.clear();
}

function recordRotatedToken(previousToken: string | null, record: RotatedTokenRecord): void {
  if (!previousToken || previousToken === record.nextToken) return;
  rotatedAccessTokens.set(previousToken, record);
  if (rotatedAccessTokens.size > MAX_ROTATED_TOKEN_RECORDS) {
    const oldest = rotatedAccessTokens.keys().next().value;
    if (oldest) rotatedAccessTokens.delete(oldest);
  }
}

function isAuthEndpointPath(path: string): boolean {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return normalized === '/auth' || normalized.startsWith('/auth/');
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  callerSignal?: AbortSignal | null,
): Promise<Response> {
  if (callerSignal?.aborted) {
    throw new Error('CAPTAIN_API_ABORTED');
  }

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let onCallerAbort: (() => void) | null = null;

  if (controller && callerSignal) {
    onCallerAbort = () => {
      controller.abort();
    };
    callerSignal.addEventListener('abort', onCallerAbort, { once: true });
  }

  if (controller && timeoutMs > 0) {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
  }

  try {
    return await fetch(url, {
      ...init,
      ...(controller ? { signal: controller.signal } : {}),
    });
  } catch (err) {
    if (timedOut) {
      throw new Error('CAPTAIN_API_TIMEOUT');
    }
    if (callerSignal?.aborted) {
      throw new Error('CAPTAIN_API_ABORTED');
    }
    throw err;
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
    if (callerSignal && onCallerAbort) {
      callerSignal.removeEventListener('abort', onCallerAbort);
    }
  }
}

async function executeCaptainApiFetch<T>(
  path: string,
  init: CaptainApiRequestInit | undefined,
  hasRetried: boolean,
): Promise<T> {
  const startState = useCaptainStore.getState();
  const token = startState.accessToken;
  const requestEpoch = startState.sessionEpoch;
  const requestCaptainId = startState.captainId;
  const timeoutMs = init?.timeoutMs ?? DEFAULT_API_TIMEOUT_MS;
  const callerSignal = init?.signal;
  const {
    timeoutMs: _ignoredTimeout,
    skipAuthRefresh,
    ...fetchInit
  } = init ?? {};

  const response = await fetchWithTimeout(
    `${getCaptainApiBaseUrl()}${path}`,
    {
      ...fetchInit,
      headers: {
        ...(typeof FormData !== 'undefined' && init?.body instanceof FormData
          ? {}
          : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init?.headers ?? {}),
      },
    },
    timeoutMs,
    callerSignal,
  );

  if (
    response.status === 401 &&
    !hasRetried &&
    !skipAuthRefresh &&
    !isAuthEndpointPath(path)
  ) {
    const storeState = useCaptainStore.getState();

    // A-02: Staggered 401 where another request already rotated this session's token -> retry once directly without refreshing again
    const rotation = token ? rotatedAccessTokens.get(token) : undefined;
    if (
      rotation &&
      storeState.accessToken &&
      storeState.accessToken !== token &&
      storeState.accessToken === rotation.nextToken &&
      storeState.captainId === requestCaptainId &&
      storeState.captainId === rotation.captainId &&
      storeState.sessionEpoch === rotation.epochAfterRotation
    ) {
      return executeCaptainApiFetch<T>(path, init, true);
    }

    // A-03: Only refresh if we are still in the exact same session epoch that originated the request
    if (
      storeState.sessionEpoch === requestEpoch &&
      storeState.refreshToken !== null &&
      storeState.sessionStatus !== 'UNKNOWN_REFRESH_RESULT'
    ) {
      const refreshedToken = await refreshCaptainSession();
      const postRefreshState = useCaptainStore.getState();
      if (
        refreshedToken &&
        postRefreshState.accessToken === refreshedToken &&
        postRefreshState.captainId === requestCaptainId
      ) {
        return executeCaptainApiFetch<T>(path, init, true);
      }
    }
  }

  const text = await response.text();
  if (!response.ok) {
    const err = new Error(`CAPTAIN_API_ERROR_${response.status}`) as CaptainApiError;
    err.status = response.status;
    if (text) {
      try {
        const parsed = JSON.parse(text) as { code?: string };
        if (parsed?.code) err.code = parsed.code;
      } catch {
        // ignore non-JSON error body
      }
    }
    throw err;
  }

  if (!text) {
    return null as T;
  }

  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error('CAPTAIN_API_INVALID_JSON');
  }
}

export async function captainApiFetch<T>(path: string, init?: CaptainApiRequestInit): Promise<T> {
  return executeCaptainApiFetch<T>(path, init, false);
}

export async function requestCaptainOtp(phone: string): Promise<{ cooldownSeconds: number }> {
  return captainApiFetch<{ cooldownSeconds: number }>('/auth/otp/request', {
    method: 'POST',
    skipAuthRefresh: true,
    body: JSON.stringify({ phone, role: 'CAPTAIN' }),
  });
}

export async function verifyCaptainOtp(phone: string, otp: string): Promise<AuthTokenResponse> {
  return captainApiFetch<AuthTokenResponse>('/auth/otp/verify', {
    method: 'POST',
    skipAuthRefresh: true,
    body: JSON.stringify({ phone, otp, role: 'CAPTAIN' }),
  });
}

export async function fetchCaptainProfile(): Promise<CaptainProfileDto> {
  return captainApiFetch<CaptainProfileDto>('/captains/me');
}

export async function updateCaptainAvailability(
  availability: CaptainAvailability,
): Promise<CaptainAvailabilityUpdateResponse> {
  return captainApiFetch<CaptainAvailabilityUpdateResponse>('/captains/me/availability', {
    method: 'PATCH',
    body: JSON.stringify({ availability }),
  });
}

export async function fetchCaptainWallet(): Promise<CaptainWalletDto> {
  return captainApiFetch<CaptainWalletDto>('/captain/wallet');
}

export async function fetchCaptainApplication(): Promise<CaptainApplicationContextDto> {
  return captainApiFetch<CaptainApplicationContextDto>('/captains/applications/me');
}

export async function submitCaptainApplication(params: {
  fullName: string;
  nationalId: string;
  vehicleType: 'MOTORCYCLE' | 'TRICYCLE';
}): Promise<CaptainApplicationDto> {
  return captainApiFetch<CaptainApplicationDto>('/captains/applications', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function uploadCaptainApplicationDocument(
  docType: CaptainApplicationDocType,
  asset: { uri: string; type: string; fileName?: string | null },
  signal?: AbortSignal,
): Promise<void> {
  const normalizedMimeType = asset.type.trim().toLowerCase();
  const form = new FormData();
  form.append('file', {
    uri: asset.uri,
    type: normalizedMimeType,
    name: asset.fileName ?? `${docType.toLowerCase()}.jpg`,
  } as unknown as Blob);
  await captainApiFetch(`/captains/applications/documents/${docType}`, {
    method: 'POST',
    body: form,
    timeoutMs: 30_000,
    ...(signal ? { signal } : {}),
  });
}

export async function refreshCaptainSession(
  timeoutMs: number = AUTH_REQUEST_TIMEOUT_MS,
): Promise<string | null> {
  const current = useCaptainStore.getState();
  if (current.sessionStatus === 'UNKNOWN_REFRESH_RESULT') {
    return null;
  }
  if (inFlightRefresh) {
    return inFlightRefresh;
  }
  if (!current.refreshToken) {
    current.clearSession();
    return null;
  }

  const capturedEpoch = current.sessionEpoch;
  const capturedRefreshToken = current.refreshToken;
  const capturedAccessToken = current.accessToken;

  inFlightRefresh = (async () => {
    try {
      const response = await fetchWithTimeout(
        `${getCaptainApiBaseUrl()}/auth/refresh`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken: capturedRefreshToken }),
        },
        timeoutMs,
      );

      if (useCaptainStore.getState().sessionEpoch !== capturedEpoch) {
        return null;
      }

      if (response.status === 401 || response.status === 403) {
        useCaptainStore.getState().clearSession();
        return null;
      }

      if (!response.ok) {
        useCaptainStore.getState().markUnknownRefreshResult(capturedEpoch);
        return null;
      }

      const data = (await response.json()) as Partial<AuthTokenResponse>;
      if (useCaptainStore.getState().sessionEpoch !== capturedEpoch) {
        return null;
      }

      if (!data?.accessToken || !data?.refreshToken || !data?.user?.id) {
        useCaptainStore.getState().markUnknownRefreshResult(capturedEpoch);
        return null;
      }

      useCaptainStore.getState().setAuthenticatedSession({
        captainId: data.user.id,
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
      });
      const epochAfterRotation = useCaptainStore.getState().sessionEpoch;
      recordRotatedToken(capturedAccessToken, {
        nextToken: data.accessToken,
        captainId: data.user.id,
        epochAfterRotation,
      });
      return data.accessToken;
    } catch {
      if (useCaptainStore.getState().sessionEpoch === capturedEpoch) {
        useCaptainStore.getState().markUnknownRefreshResult(capturedEpoch);
      }
      return null;
    } finally {
      inFlightRefresh = null;
    }
  })();

  return inFlightRefresh;
}

export async function logoutCaptainSession(
  timeoutMs: number = AUTH_REQUEST_TIMEOUT_MS,
): Promise<{ serverRevoked: boolean }> {
  const refreshToken = useCaptainStore.getState().refreshToken;
  rotatedAccessTokens.clear();
  useCaptainStore.getState().clearSession();
  const postClearEpoch = useCaptainStore.getState().sessionEpoch;

  if (!refreshToken) {
    return { serverRevoked: true };
  }

  try {
    const response = await fetchWithTimeout(
      `${getCaptainApiBaseUrl()}/auth/logout`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      },
      timeoutMs,
    );
    if (!response.ok) {
      if (useCaptainStore.getState().sessionEpoch === postClearEpoch) {
        useCaptainStore.getState().setSessionNotice('SERVER_LOGOUT_UNCONFIRMED');
      }
      return { serverRevoked: false };
    }
    return { serverRevoked: true };
  } catch {
    if (useCaptainStore.getState().sessionEpoch === postClearEpoch) {
      useCaptainStore.getState().setSessionNotice('SERVER_LOGOUT_UNCONFIRMED');
    }
    return { serverRevoked: false };
  }
}
