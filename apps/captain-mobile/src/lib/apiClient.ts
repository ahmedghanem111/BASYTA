import { getCaptainApiBaseUrl } from '../config/env';
import { CaptainProfileDto, useCaptainStore } from '../store/useAppStore';

export const DEFAULT_API_TIMEOUT_MS = 5_000;

export interface CaptainApiRequestInit extends RequestInit {
  timeoutMs?: number;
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

let inFlightRefresh: Promise<string | null> | null = null;

export function resetCaptainAuthClientForTests(): void {
  inFlightRefresh = null;
}

export async function captainApiFetch<T>(path: string, init?: CaptainApiRequestInit): Promise<T> {
  const token = useCaptainStore.getState().accessToken;
  const timeoutMs = init?.timeoutMs ?? DEFAULT_API_TIMEOUT_MS;
  const callerSignal = init?.signal;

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

  let response: Response;
  try {
    const { timeoutMs: _ignored, ...fetchInit } = init ?? {};
    response = await fetch(`${getCaptainApiBaseUrl()}${path}`, {
      ...fetchInit,
      ...(controller ? { signal: controller.signal } : {}),
      headers: {
        ...(typeof FormData !== 'undefined' && init?.body instanceof FormData
          ? {}
          : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init?.headers ?? {}),
      },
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

export async function requestCaptainOtp(phone: string): Promise<{ cooldownSeconds: number }> {
  return captainApiFetch<{ cooldownSeconds: number }>('/auth/otp/request', {
    method: 'POST',
    body: JSON.stringify({ phone, role: 'CAPTAIN' }),
  });
}

export async function verifyCaptainOtp(phone: string, otp: string): Promise<AuthTokenResponse> {
  return captainApiFetch<AuthTokenResponse>('/auth/otp/verify', {
    method: 'POST',
    body: JSON.stringify({ phone, otp, role: 'CAPTAIN' }),
  });
}

export async function fetchCaptainProfile(): Promise<CaptainProfileDto> {
  return captainApiFetch<CaptainProfileDto>('/captains/me');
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
): Promise<void> {
  const form = new FormData();
  form.append('file', {
    uri: asset.uri,
    type: asset.type,
    name: asset.fileName ?? `${docType.toLowerCase()}.jpg`,
  } as unknown as Blob);
  await captainApiFetch(`/captains/applications/documents/${docType}`, {
    method: 'POST',
    body: form,
    timeoutMs: 30_000,
  });
}

export async function refreshCaptainSession(): Promise<string | null> {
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

  inFlightRefresh = (async () => {
    try {
      const response = await fetch(`${getCaptainApiBaseUrl()}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: capturedRefreshToken }),
      });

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

export async function logoutCaptainSession(): Promise<{ serverRevoked: boolean }> {
  const refreshToken = useCaptainStore.getState().refreshToken;
  useCaptainStore.getState().clearSession();

  if (!refreshToken) {
    return { serverRevoked: true };
  }

  try {
    const response = await fetch(`${getCaptainApiBaseUrl()}/auth/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
    if (!response.ok) {
      useCaptainStore.getState().setSessionNotice('SERVER_LOGOUT_UNCONFIRMED');
      return { serverRevoked: false };
    }
    return { serverRevoked: true };
  } catch {
    useCaptainStore.getState().setSessionNotice('SERVER_LOGOUT_UNCONFIRMED');
    return { serverRevoked: false };
  }
}
