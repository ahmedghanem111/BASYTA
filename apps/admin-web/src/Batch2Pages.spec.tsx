// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as apiClient from './lib/apiClient';
import { AdminCaptainsPage } from './pages/captains/AdminCaptainsPage';
import { AdminCustomersPage } from './pages/customers/AdminCustomersPage';
import { AdminDashboardPage } from './pages/dashboard/AdminDashboardPage';
import { useAdminStore } from './store/useAdminStore';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function createTestWrapper(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

async function flushMicrotasks() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe('Batch 2 Admin Pages (Dashboard, Customers, Captains)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    useAdminStore.setState({
      locale: 'en',
      accessToken: null,
      tokenPermissions: null,
      sidebarOpen: true,
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it('fails closed when unauthenticated or when tokenPermissions is null (no API probing)', async () => {
    const spy = vi.spyOn(apiClient, 'apiFetch');

    await act(async () => {
      root.render(createTestWrapper(<AdminDashboardPage />));
    });
    expect(spy).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Sign in with an admin account');

    useAdminStore.setState({ accessToken: 'token-without-perms', tokenPermissions: null });
    await act(async () => {
      root.render(createTestWrapper(<AdminCustomersPage />));
    });
    expect(spy).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Verified server permission is required');

    await act(async () => {
      root.render(createTestWrapper(<AdminCaptainsPage />));
    });
    expect(spy).not.toHaveBeenCalled();
  });

  it('renders independent Dashboard KPIs and isolates a failing endpoint from healthy cards', async () => {
    useAdminStore.setState({
      locale: 'en',
      accessToken: 'admin-jwt',
      tokenPermissions: [
        'orders:read',
        'captains:read',
        'customers:read',
        'financial:overview:read',
        'financial:settlements:read',
      ],
    });

    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path.startsWith('/admin/orders')) {
        throw new Error('API_ERROR_500');
      }
      if (path.startsWith('/admin/captains')) {
        return {
          items: [
            {
              userId: 'cap-1',
              fullName: 'Omar Fathy',
              vehicleType: 'TUKTUK',
              plateNumber: '123',
              approvalStatus: 'PENDING',
              rejectionReason: null,
              availability: 'UNAVAILABLE',
              createdAt: '2026-12-20T10:00:00Z',
              user: { id: 'cap-1', phone: '+201000000001', status: 'ACTIVE', createdAt: '2026-12-20T10:00:00Z' },
              documents: [],
            },
          ],
          total: 5,
          page: 1,
          limit: 20,
        };
      }
      if (path.startsWith('/admin/customers')) {
        return { items: [], total: 42, page: 1, limit: 1 };
      }
      if (path.startsWith('/admin/financial/overview')) {
        return {
          currency: 'EGP',
          totalCaptainEntitlements: '1000.00',
          totalCaptainDirectCash: '500.00',
          totalHeldByPlatform: '500.00',
          totalCaptainDebt: '100.00',
          totalConfirmedCaptainPayments: '200.00',
          totalCustomerOutstandingDebt: '0.00',
          totalPlatformCommissions: '156.00',
          totalCancellationPlatformShare: '10.00',
          completedCommissionedOrders: 12,
          pendingPaymentsCount: 3,
          openObjectionsCount: 1,
        };
      }
      if (path.startsWith('/admin/settlements')) {
        return {
          items: [{ id: 'set-1', periodKey: '2026-W52', captainId: 'cap-1', status: 'CALCULATED' }],
          total: 4,
          page: 1,
          limit: 1,
        };
      }
      throw new Error(`Unexpected path: ${path}`);
    });

    await act(async () => {
      root.render(createTestWrapper(<AdminDashboardPage />));
    });
    await flushMicrotasks();

    expect(container.textContent).toContain('API_ERROR_500');
    expect(container.textContent).toContain('42');
    expect(container.textContent).toContain('156.00 EGP');
    expect(container.textContent).toContain('2026-W52');
  });

  it('supports Customer search, details drawer, and status mutation when customers:manage is granted', async () => {
    useAdminStore.setState({
      locale: 'en',
      accessToken: 'admin-jwt',
      tokenPermissions: ['customers:read', 'customers:manage'],
    });

    const fetchSpy = vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string, init?: RequestInit) => {
      if (path.startsWith('/admin/customers?') && (!init || init.method !== 'PATCH')) {
        return {
          items: [
            {
              id: 'cust-1',
              phone: '+201012345678',
              status: 'ACTIVE',
              preferredLang: 'ar',
              createdAt: '2026-12-20T10:00:00Z',
              customerProfile: { userId: 'cust-1', fullName: 'Mona Ali', defaultNotes: 'Near Mosque' },
            },
          ],
          total: 1,
          page: 1,
          limit: 20,
        };
      }
      if (path === '/admin/customers/cust-1/status' && init?.method === 'PATCH') {
        return { id: 'cust-1', status: 'SUSPENDED', role: 'CUSTOMER' };
      }
      throw new Error(`Unexpected call: ${path}`);
    });

    await act(async () => {
      root.render(createTestWrapper(<AdminCustomersPage />));
    });
    await flushMicrotasks();

    expect(container.textContent).toContain('Mona Ali');
    expect(container.textContent).toContain('+201012345678');

    const suspendBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.trim() === 'Suspend',
    );
    expect(suspendBtn).toBeTruthy();

    await act(async () => {
      suspendBtn!.click();
    });

    const confirmBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.trim() === 'Confirm',
    );
    expect(confirmBtn).toBeTruthy();

    await act(async () => {
      confirmBtn!.click();
    });
    await flushMicrotasks();

    expect(fetchSpy).toHaveBeenCalledWith('/admin/customers/cust-1/status', {
      method: 'PATCH',
      body: JSON.stringify({ status: 'SUSPENDED' }),
    });
  });

  it('requires non-empty rejectionReason for Captain rejection and supports Arabic RTL', async () => {
    useAdminStore.setState({
      locale: 'ar',
      accessToken: 'admin-jwt',
      tokenPermissions: ['captains:read', 'captains:approve'],
    });

    const fetchSpy = vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string, init?: RequestInit) => {
      if (path.startsWith('/admin/captains?') && (!init || init.method !== 'PATCH')) {
        return {
          items: [
            {
              userId: 'cap-99',
              fullName: 'هاني رضا',
              vehicleType: 'MOTORCYCLE',
              plateNumber: 'أ ب ج 456',
              approvalStatus: 'PENDING',
              rejectionReason: null,
              availability: 'UNAVAILABLE',
              createdAt: '2026-12-20T10:00:00Z',
              user: { id: 'cap-99', phone: '+201099999999', status: 'ACTIVE', createdAt: '2026-12-20T10:00:00Z' },
              documents: [
                {
                  id: 'doc-1',
                  documentType: 'DRIVER_LICENSE',
                  status: 'PENDING',
                  createdAt: '2026-12-20T10:00:00Z',
                },
              ],
            },
          ],
          total: 1,
          page: 1,
          limit: 20,
        };
      }
      if (path === '/admin/captains/cap-99/decision' && init?.method === 'PATCH') {
        return { userId: 'cap-99', approvalStatus: 'REJECTED', rejectionReason: 'صورة غير واضحة' };
      }
      throw new Error(`Unexpected call: ${path}`);
    });

    await act(async () => {
      root.render(createTestWrapper(<AdminCaptainsPage />));
    });
    await flushMicrotasks();

    expect(container.textContent).toContain('هاني رضا');

    const rejectBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.trim() === 'رفض',
    );
    expect(rejectBtn).toBeTruthy();

    await act(async () => {
      rejectBtn!.click();
    });

    const confirmBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.trim() === 'تأكيد',
    );
    await act(async () => {
      confirmBtn!.click();
    });
    expect(container.textContent).toContain('يرجى إدخال سبب واضح للرفض');

    const textarea = container.querySelector('#captain-rejection-reason') as HTMLTextAreaElement;
    expect(textarea).toBeTruthy();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setter.call(textarea, 'صورة غير واضحة');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });

    await act(async () => {
      confirmBtn!.click();
    });
    await flushMicrotasks();

    expect(fetchSpy).toHaveBeenCalledWith('/admin/captains/cap-99/decision', {
      method: 'PATCH',
      body: JSON.stringify({ approvalStatus: 'REJECTED', rejectionReason: 'صورة غير واضحة' }),
    });
  });
});
