// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminLayout } from './layouts/AdminLayout';
import { resetAuthClientStateForTests } from './lib/apiClient';
import { AdminFinanceWorkspace } from './pages/finance/AdminFinanceWorkspace';
import { readStoredRefreshToken, useAdminStore } from './store/useAdminStore';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeUnsignedJwt(payload: Record<string, unknown>): string {
  const encode = (obj: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(obj), 'utf8')
      .toString('base64')
      .replace(/=/g, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}.sig`;
}

const LocationSpy: React.FC = () => {
  const loc = useLocation();
  return <span data-testid="current-path">{loc.pathname}</span>;
};

describe('Batch 6.3.1 Session UI Interactions', () => {
  let container: HTMLDivElement;
  let root: Root;
  const futureExp = Math.floor(Date.now() / 1000) + 900;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    window.sessionStorage.clear();
    resetAuthClientStateForTests();
    useAdminStore.getState().clearSession();
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    resetAuthClientStateForTests();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('AdminLayout logout button revokes session, clears store/sessionStorage, and clears QueryClient cache', async () => {
    const queryClient = new QueryClient();
    const clearSpy = vi.spyOn(queryClient, 'clear');
    const access = makeUnsignedJwt({
      sub: 'admin-1',
      role: 'ADMIN',
      exp: futureExp,
      permissions: ['customers:read'],
    });

    useAdminStore.setState({ locale: 'en' });
    useAdminStore.getState().setAuthenticatedSession({ accessToken: access, refreshToken: 'rt-ui-1' });

    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ loggedOut: true }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/']}>
            <Routes>
              <Route element={<AdminLayout />}>
                <Route path="/" element={<div>Home</div>} />
              </Route>
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });

    const logoutBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Sign Out',
    ) as HTMLButtonElement;
    expect(logoutBtn).toBeTruthy();

    await act(async () => {
      logoutBtn.click();
      await Promise.resolve();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/auth/logout'),
      expect.objectContaining({ method: 'POST' }),
    );
    expect(clearSpy).toHaveBeenCalledTimes(1);
    expect(useAdminStore.getState().accessToken).toBeNull();
    expect(readStoredRefreshToken()).toBeNull();
  });

  it('AdminLayout renders UNKNOWN_REFRESH_RESULT recovery banner and Clear Session & Sign In Again navigates to /finance', async () => {
    const queryClient = new QueryClient();
    const clearSpy = vi.spyOn(queryClient, 'clear');
    const access = makeUnsignedJwt({
      sub: 'admin-1',
      role: 'ADMIN',
      exp: futureExp,
      permissions: ['customers:read'],
    });

    useAdminStore.setState({ locale: 'en' });
    useAdminStore.getState().setAuthenticatedSession({ accessToken: access, refreshToken: 'rt-unknown' });
    useAdminStore.getState().markUnknownRefreshResult(useAdminStore.getState().sessionEpoch);

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/users']}>
            <Routes>
              <Route element={<AdminLayout />}>
                <Route path="/users" element={<LocationSpy />} />
                <Route path="/finance" element={<LocationSpy />} />
              </Route>
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });

    expect(container.textContent).toContain('Session refresh outcome could not be confirmed');
    const clearBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Clear Session & Sign In Again',
    ) as HTMLButtonElement;
    expect(clearBtn).toBeTruthy();

    await act(async () => {
      clearBtn.click();
    });

    expect(clearSpy).toHaveBeenCalledTimes(1);
    expect(useAdminStore.getState().sessionStatus).toBe('UNAUTHENTICATED');
    expect(readStoredRefreshToken()).toBeNull();
    expect(container.querySelector('[data-testid="current-path"]')?.textContent).toBe('/finance');
  });

  it('AdminFinanceWorkspace login stores accessToken, refreshToken in sessionStorage, and tokenPermissions', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const loginAccess = makeUnsignedJwt({
      sub: 'admin-1',
      role: 'ADMIN',
      exp: futureExp,
      permissions: ['financial:overview:read'],
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('/auth/admin/login')) {
          return new Response(
            JSON.stringify({
              accessToken: loginAccess,
              refreshToken: 'rt-from-login',
              expiresInSeconds: 900,
              user: { id: 'admin-1', role: 'ADMIN', preferredLang: 'en' },
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            currency: 'EGP',
            totalCaptainEntitlements: '10.00',
            totalCaptainDirectCash: '0.00',
            totalHeldByPlatform: '10.00',
            totalCaptainDebt: '0.00',
            totalConfirmedCaptainPayments: '0.00',
            totalCustomerOutstandingDebt: '0.00',
            totalPlatformCommissions: '2.00',
            totalCancellationPlatformShare: '0.00',
            completedCommissionedOrders: 1,
            pendingPaymentsCount: 0,
            openObjectionsCount: 0,
          }),
          { status: 200 },
        );
      }),
    );

    useAdminStore.setState({ locale: 'en' });
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <AdminFinanceWorkspace />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });

    const emailInput = container.querySelector('input[type="email"]') as HTMLInputElement;
    const passInput = container.querySelector('input[type="password"]') as HTMLInputElement;
    const form = container.querySelector('form') as HTMLFormElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;

    await act(async () => {
      setter.call(emailInput, 'ahmed@admin.com');
      emailInput.dispatchEvent(new Event('input', { bubbles: true }));
      setter.call(passInput, 'StrongPass123');
      passInput.dispatchEvent(new Event('input', { bubbles: true }));
    });

    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(useAdminStore.getState().accessToken).toBe(loginAccess);
    expect(useAdminStore.getState().tokenPermissions).toEqual(['financial:overview:read']);
    expect(readStoredRefreshToken()).toBe('rt-from-login');
  });
});
