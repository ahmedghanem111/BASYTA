// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  apiFetch,
  logoutAdminSession,
  refreshAccessToken,
  resetAuthClientStateForTests,
  restoreAdminSession,
  scheduleProactiveRefresh,
} from './lib/apiClient';
import {
  REFRESH_TOKEN_STORAGE_KEY,
  readStoredRefreshToken,
  useAdminStore,
} from './store/useAdminStore';

function makeUnsignedJwt(payload: Record<string, unknown>): string {
  const encode = (obj: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(obj), 'utf8')
      .toString('base64')
      .replace(/=/g, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}.sig`;
}

describe('Batch 6.2 Admin Web Auth & Session Persistence', () => {
  const futureExp = Math.floor(Date.now() / 1000) + 900;

  beforeEach(() => {
    window.sessionStorage.clear();
    resetAuthClientStateForTests();
    useAdminStore.getState().clearSession();
  });

  afterEach(() => {
    resetAuthClientStateForTests();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('1. establishes authenticated session, stores refreshToken in sessionStorage, and extracts tokenPermissions', () => {
    const access1 = makeUnsignedJwt({
      sub: 'admin-1',
      role: 'ADMIN',
      exp: futureExp,
      permissions: ['customers:read', 'captains:read'],
    });

    const ok = useAdminStore.getState().setAuthenticatedSession({
      accessToken: access1,
      refreshToken: 'rt-initial-1',
    });

    expect(ok).toBe(true);
    const state = useAdminStore.getState();
    expect(state.sessionStatus).toBe('AUTHENTICATED');
    expect(state.accessToken).toBe(access1);
    expect(state.tokenPermissions).toEqual(['customers:read', 'captains:read']);
    expect(readStoredRefreshToken()).toBe('rt-initial-1');
  });

  it('2 & 11. blocks protected requests while RESTORING and restores session on reload', async () => {
    window.sessionStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, 'rt-saved');
    const restoredAccess = makeUnsignedJwt({
      sub: 'admin-1',
      role: 'ADMIN',
      exp: futureExp,
      permissions: ['orders:read'],
    });

    let resolveRefresh!: (res: Response) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveRefresh = resolve;
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const restorePromise = restoreAdminSession();
    expect(useAdminStore.getState().sessionStatus).toBe('RESTORING');
    expect(useAdminStore.getState().accessToken).toBeNull();
    expect(useAdminStore.getState().tokenPermissions).toBeNull();

    // Protected API call during RESTORING must fail closed without calling fetch
    await expect(apiFetch('/admin/customers')).rejects.toThrow('SESSION_NOT_READY');
    expect(fetchMock).toHaveBeenCalledTimes(1); // Only the /auth/refresh call

    resolveRefresh(
      new Response(
        JSON.stringify({
          accessToken: restoredAccess,
          refreshToken: 'rt-rotated-1',
          expiresInSeconds: 900,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const restored = await restorePromise;
    expect(restored).toBe(true);
    expect(useAdminStore.getState().sessionStatus).toBe('AUTHENTICATED');
    expect(useAdminStore.getState().tokenPermissions).toEqual(['orders:read']);
    expect(readStoredRefreshToken()).toBe('rt-rotated-1');
  });

  it('3, 4, 5, 6 & 10. deduplicates concurrent 401 refreshes (single-flight), rotates token, recalculates permissions, and retries each request once', async () => {
    const oldAccess = makeUnsignedJwt({
      sub: 'admin-1',
      role: 'ADMIN',
      exp: futureExp,
      permissions: ['customers:read'],
    });
    const newAccess = makeUnsignedJwt({
      sub: 'admin-1',
      role: 'ADMIN',
      exp: futureExp + 900,
      permissions: ['customers:read', 'captains:read'],
    });

    useAdminStore.getState().setAuthenticatedSession({
      accessToken: oldAccess,
      refreshToken: 'rt-1',
    });

    let refreshCount = 0;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const authHeader = (init?.headers as Record<string, string>)?.Authorization;
      if (url.endsWith('/auth/refresh')) {
        refreshCount += 1;
        return new Response(
          JSON.stringify({
            accessToken: newAccess,
            refreshToken: 'rt-2',
            expiresInSeconds: 900,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (authHeader === `Bearer ${oldAccess}`) {
        return new Response(JSON.stringify({ code: 'UNAUTHORIZED' }), { status: 401 });
      }
      if (authHeader === `Bearer ${newAccess}`) {
        return new Response(JSON.stringify({ ok: true, path: url }), { status: 200 });
      }
      return new Response(JSON.stringify({ code: 'UNAUTHORIZED' }), { status: 401 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const [resA, resB] = await Promise.all([
      apiFetch<{ ok: boolean }>('/admin/customers'),
      apiFetch<{ ok: boolean }>('/admin/captains'),
    ]);

    expect(resA.ok).toBe(true);
    expect(resB.ok).toBe(true);
    expect(refreshCount).toBe(1);
    expect(readStoredRefreshToken()).toBe('rt-2');
    expect(useAdminStore.getState().tokenPermissions).toEqual(['customers:read', 'captains:read']);
  });

  it('7 & 8. clears session on definitive 401/403 refresh rejection (expired/reused refresh token) without infinite loops', async () => {
    const oldAccess = makeUnsignedJwt({
      sub: 'admin-1',
      role: 'ADMIN',
      exp: futureExp,
      permissions: ['customers:read'],
    });
    useAdminStore.getState().setAuthenticatedSession({
      accessToken: oldAccess,
      refreshToken: 'rt-expired',
    });

    let refreshCount = 0;
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/auth/refresh')) {
        refreshCount += 1;
        return new Response(JSON.stringify({ code: 'INVALID_REFRESH_TOKEN' }), { status: 401 });
      }
      return new Response(JSON.stringify({ code: 'UNAUTHORIZED' }), { status: 401 });
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(apiFetch('/admin/customers')).rejects.toThrow('UNAUTHORIZED');
    expect(refreshCount).toBe(1);
    expect(useAdminStore.getState().sessionStatus).toBe('UNAUTHENTICATED');
    expect(useAdminStore.getState().accessToken).toBeNull();
    expect(useAdminStore.getState().tokenPermissions).toBeNull();
    expect(readStoredRefreshToken()).toBeNull();
  });

  it('enters UNKNOWN_REFRESH_RESULT on ambiguous network/5xx refresh failure and refuses automatic refresh retries', async () => {
    const oldAccess = makeUnsignedJwt({
      sub: 'admin-1',
      role: 'ADMIN',
      exp: futureExp,
      permissions: ['customers:read'],
    });
    useAdminStore.getState().setAuthenticatedSession({
      accessToken: oldAccess,
      refreshToken: 'rt-ambiguous',
    });

    let refreshCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('/auth/refresh')) {
          refreshCalls += 1;
          throw new TypeError('Network connection lost');
        }
        return new Response('{}', { status: 401 });
      }),
    );

    const token = await refreshAccessToken();
    expect(token).toBeNull();
    expect(useAdminStore.getState().sessionStatus).toBe('UNKNOWN_REFRESH_RESULT');
    expect(useAdminStore.getState().sessionNotice).toBe('UNKNOWN_REFRESH_RESULT');
    expect(useAdminStore.getState().accessToken).toBeNull();
    expect(useAdminStore.getState().tokenPermissions).toBeNull();
    // Refresh token kept only for explicit clear/logout, NOT retried automatically
    expect(readStoredRefreshToken()).toBe('rt-ambiguous');

    // Second refresh attempt is blocked while UNKNOWN_REFRESH_RESULT
    expect(await refreshAccessToken()).toBeNull();
    expect(refreshCalls).toBe(1);

    // Protected API calls blocked while UNKNOWN_REFRESH_RESULT
    await expect(apiFetch('/admin/customers')).rejects.toThrow('SESSION_NOT_READY');
  });

  it('discards stale in-flight refresh response if sessionEpoch changed (e.g. logout during refresh)', async () => {
    const access1 = makeUnsignedJwt({
      sub: 'admin-1',
      role: 'ADMIN',
      exp: futureExp,
      permissions: ['customers:read'],
    });
    const access2 = makeUnsignedJwt({
      sub: 'admin-1',
      role: 'ADMIN',
      exp: futureExp + 900,
      permissions: ['captains:read'],
    });

    useAdminStore.getState().setAuthenticatedSession({
      accessToken: access1,
      refreshToken: 'rt-1',
    });

    let resolveRefresh!: (res: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            resolveRefresh = resolve;
          }),
      ),
    );

    const refreshPromise = refreshAccessToken();
    // User logs out while refresh is in-flight
    useAdminStore.getState().clearSession();

    resolveRefresh(
      new Response(
        JSON.stringify({ accessToken: access2, refreshToken: 'rt-2', expiresInSeconds: 900 }),
        { status: 200 },
      ),
    );

    const result = await refreshPromise;
    expect(result).toBeNull();
    expect(useAdminStore.getState().sessionStatus).toBe('UNAUTHENTICATED');
    expect(useAdminStore.getState().accessToken).toBeNull();
    expect(readStoredRefreshToken()).toBeNull();
  });

  it('9. logout revokes on server when reachable and still clears local state + warns when logout request fails', async () => {
    const access = makeUnsignedJwt({
      sub: 'admin-1',
      role: 'ADMIN',
      exp: futureExp,
      permissions: ['customers:read'],
    });

    // Case A: server logout succeeds
    useAdminStore.getState().setAuthenticatedSession({ accessToken: access, refreshToken: 'rt-ok' });
    const okFetch = vi.fn(async () => new Response(JSON.stringify({ loggedOut: true }), { status: 200 }));
    vi.stubGlobal('fetch', okFetch);

    const resOk = await logoutAdminSession();
    expect(resOk.serverRevoked).toBe(true);
    expect(okFetch).toHaveBeenCalledWith(
      expect.stringContaining('/auth/logout'),
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ refreshToken: 'rt-ok' }),
      }),
    );
    expect(useAdminStore.getState().accessToken).toBeNull();
    expect(useAdminStore.getState().sessionNotice).toBeNull();
    expect(readStoredRefreshToken()).toBeNull();

    // Case B: server logout fails -> local state still cleared + SERVER_LOGOUT_UNCONFIRMED notice set
    useAdminStore.getState().setAuthenticatedSession({ accessToken: access, refreshToken: 'rt-fail' });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('OFFLINE'); }));

    const resFail = await logoutAdminSession();
    expect(resFail.serverRevoked).toBe(false);
    expect(useAdminStore.getState().accessToken).toBeNull();
    expect(useAdminStore.getState().tokenPermissions).toBeNull();
    expect(useAdminStore.getState().sessionNotice).toBe('SERVER_LOGOUT_UNCONFIRMED');
    expect(readStoredRefreshToken()).toBeNull();
  });

  it('12. does not trigger refresh loop on protected API network/offline error', async () => {
    const access = makeUnsignedJwt({
      sub: 'admin-1',
      role: 'ADMIN',
      exp: futureExp,
      permissions: ['customers:read'],
    });
    useAdminStore.getState().setAuthenticatedSession({ accessToken: access, refreshToken: 'rt-1' });

    const fetchMock = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(apiFetch('/admin/customers')).rejects.toThrow('Failed to fetch');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(useAdminStore.getState().sessionStatus).toBe('AUTHENTICATED');
  });

  it('proactive refresh timer fires ~60s before expiry, reschedules on rotation, and cancels on logout or UNKNOWN_REFRESH_RESULT', async () => {
    vi.useFakeTimers();
    const access1 = makeUnsignedJwt({ sub: 'admin-1', role: 'ADMIN', exp: futureExp, permissions: ['customers:read'] });
    const access2 = makeUnsignedJwt({ sub: 'admin-1', role: 'ADMIN', exp: futureExp + 300, permissions: ['captains:read'] });

    useAdminStore.getState().setAuthenticatedSession({ accessToken: access1, refreshToken: 'rt-1' });

    let refreshCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('/auth/refresh')) {
          refreshCalls += 1;
          if (refreshCalls === 1) {
            return new Response(
              JSON.stringify({ accessToken: access2, refreshToken: 'rt-2', expiresInSeconds: 300 }),
              { status: 200 },
            );
          }
          return new Response('server error', { status: 500 });
        }
        return new Response(JSON.stringify({ loggedOut: true }), { status: 200 });
      }),
    );

    // 180s TTL -> schedules at 120s (60s before expiry)
    scheduleProactiveRefresh(180);
    await vi.advanceTimersByTimeAsync(119_000);
    expect(refreshCalls).toBe(0);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(refreshCalls).toBe(1);
    expect(readStoredRefreshToken()).toBe('rt-2');
    expect(useAdminStore.getState().tokenPermissions).toEqual(['captains:read']);

    // Rescheduled for 300s -> 240s; hitting 500 transitions to UNKNOWN_REFRESH_RESULT & cancels future timers
    await vi.advanceTimersByTimeAsync(240_000);
    expect(refreshCalls).toBe(2);
    expect(useAdminStore.getState().sessionStatus).toBe('UNKNOWN_REFRESH_RESULT');

    await vi.advanceTimersByTimeAsync(600_000);
    expect(refreshCalls).toBe(2);

    // Also verify timer cancellation on explicit logout
    useAdminStore.getState().setAuthenticatedSession({ accessToken: access1, refreshToken: 'rt-3' });
    scheduleProactiveRefresh(180);
    await logoutAdminSession();
    await vi.advanceTimersByTimeAsync(200_000);
    expect(refreshCalls).toBe(2);
  });

  it('enters UNKNOWN_REFRESH_RESULT on HTTP 500, HTTP 502, and malformed JSON without retrying old token', async () => {
    const access = makeUnsignedJwt({ sub: 'admin-1', role: 'ADMIN', exp: futureExp, permissions: ['customers:read'] });

    const cases = [
      () => new Response('Internal Server Error', { status: 500 }),
      () => new Response('Bad Gateway', { status: 502 }),
      () => new Response('{not-valid-json', { status: 200, headers: { 'Content-Type': 'application/json' } }),
    ];

    for (const makeRes of cases) {
      resetAuthClientStateForTests();
      useAdminStore.getState().setAuthenticatedSession({ accessToken: access, refreshToken: 'rt-case' });

      let calls = 0;
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          calls += 1;
          return makeRes();
        }),
      );

      expect(await refreshAccessToken()).toBeNull();
      expect(useAdminStore.getState().sessionStatus).toBe('UNKNOWN_REFRESH_RESULT');
      expect(useAdminStore.getState().accessToken).toBeNull();
      expect(useAdminStore.getState().tokenPermissions).toBeNull();
      expect(await refreshAccessToken()).toBeNull();
      expect(calls).toBe(1);
    }
  });

  it('sessionEpoch race: newer login is never overwritten by a slower stale refresh response', async () => {
    const initialAccess = makeUnsignedJwt({ sub: 'admin-1', role: 'ADMIN', exp: futureExp, permissions: ['customers:read'] });
    const staleRefreshAccess = makeUnsignedJwt({ sub: 'admin-1', role: 'ADMIN', exp: futureExp + 100, permissions: ['orders:read'] });
    const newerLoginAccess = makeUnsignedJwt({ sub: 'admin-2', role: 'ADMIN', exp: futureExp + 500, permissions: ['captains:read', 'settings:read'] });

    useAdminStore.getState().setAuthenticatedSession({ accessToken: initialAccess, refreshToken: 'rt-old' });

    let resolveStale!: (res: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            resolveStale = resolve;
          }),
      ),
    );

    const stalePromise = refreshAccessToken();

    // Newer login completes while stale refresh is still in-flight
    useAdminStore.getState().setAuthenticatedSession({
      accessToken: newerLoginAccess,
      refreshToken: 'rt-newer',
    });

    resolveStale(
      new Response(
        JSON.stringify({ accessToken: staleRefreshAccess, refreshToken: 'rt-stale', expiresInSeconds: 900 }),
        { status: 200 },
      ),
    );

    expect(await stalePromise).toBeNull();
    expect(useAdminStore.getState().accessToken).toBe(newerLoginAccess);
    expect(useAdminStore.getState().tokenPermissions).toEqual(['captains:read', 'settings:read']);
    expect(readStoredRefreshToken()).toBe('rt-newer');
  });
});
