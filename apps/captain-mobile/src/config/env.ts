declare const __DEV__: boolean | undefined;

export const captainEnv = {
  apiBaseUrl: process.env.BASYTA_API_URL ?? process.env.EXPO_PUBLIC_API_URL ?? 'http://10.0.2.2:4100/api/v1',
  appRole: 'CAPTAIN' as const,
};

let e2eApiBaseUrlOverride: string | null = null;

function isReleaseRuntime(): boolean {
  return typeof __DEV__ !== 'undefined' && __DEV__ === false && process.env.NODE_ENV !== 'test';
}

export function isValidReleaseHttpsApiUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '10.0.2.2' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function setE2eApiBaseUrlOverride(url?: string): void {
  if (isReleaseRuntime()) {
    e2eApiBaseUrlOverride = null;
    return;
  }
  if (!url) {
    e2eApiBaseUrlOverride = null;
    return;
  }
  if (/^http:\/\/(10\.0\.2\.2|127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}):\d+(\/api\/v1)?$/.test(url)) {
    e2eApiBaseUrlOverride = url;
  }
}

export function getCaptainApiBaseUrl(): string {
  if (isReleaseRuntime()) {
    if (!isValidReleaseHttpsApiUrl(captainEnv.apiBaseUrl)) {
      throw new Error('RELEASE_API_URL_INVALID: Release builds require a public https:// API base URL');
    }
    return captainEnv.apiBaseUrl;
  }
  return e2eApiBaseUrlOverride ?? captainEnv.apiBaseUrl;
}
