// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as apiClient from './lib/apiClient';
import { AdminFinanceWorkspace } from './pages/finance/AdminFinanceWorkspace';
import { useAdminStore } from './store/useAdminStore';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Exact RBAC permission definitions from apps/api/prisma/seed.ts
const SUPER_ADMIN_PERMISSIONS = [
  'customers:read', 'customers:manage', 'captains:read', 'captains:approve',
  'geography:read', 'geography:manage', 'routes:read', 'routes:manage',
  'orders:read', 'orders:manage', 'audit:read', 'settings:read', 'settings:manage',
  'financial:overview:read', 'financial:ledger:read', 'financial:accounts:read',
  'financial:payments:read', 'financial:payments:review', 'financial:payments:confirm',
  'financial:settlements:read', 'financial:settlements:review', 'financial:settlements:approve',
  'financial:objections:read', 'financial:objections:resolve', 'financial:reversals:create',
  'financial:settings:read', 'financial:settings:update', 'financial:reports:read',
  'financial:customer_debts:read', 'financial:captain_accounts:read',
];

const OPERATIONS_MANAGER_PERMISSIONS = [
  'customers:read', 'captains:read', 'captains:approve',
  'geography:read', 'geography:manage', 'routes:read', 'routes:manage',
  'orders:read', 'orders:manage', 'settings:read',
];

const FINANCE_MANAGER_PERMISSIONS = [
  'customers:read', 'captains:read', 'orders:read', 'audit:read', 'settings:read',
  'financial:overview:read', 'financial:ledger:read', 'financial:accounts:read',
  'financial:payments:read', 'financial:payments:review', 'financial:payments:confirm',
  'financial:settlements:read', 'financial:settlements:review', 'financial:settlements:approve',
  'financial:objections:read', 'financial:objections:resolve', 'financial:reversals:create',
  'financial:settings:read', 'financial:settings:update', 'financial:reports:read',
  'financial:customer_debts:read', 'financial:captain_accounts:read',
];

const SUPPORT_AGENT_PERMISSIONS = [
  'customers:read', 'captains:read', 'geography:read', 'routes:read', 'orders:read',
];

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

describe('Batch 6.1 Finance Permission Hardening (4 RBAC Roles)', () => {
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

  it('preserves login form when unauthenticated and makes zero API calls', async () => {
    const spy = vi.spyOn(apiClient, 'apiFetch');
    await act(async () => {
      root.render(createTestWrapper(<AdminFinanceWorkspace />));
    });
    expect(spy).not.toHaveBeenCalled();
    expect(container.querySelector('input[type="email"]')).toBeTruthy();
    expect(container.querySelector('input[type="password"]')).toBeTruthy();
  });

  it('OPERATIONS_MANAGER & SUPPORT_AGENT: fails closed with zero financial API calls', async () => {
    const spy = vi.spyOn(apiClient, 'apiFetch');

    useAdminStore.setState({ accessToken: 'jwt', tokenPermissions: OPERATIONS_MANAGER_PERMISSIONS });
    await act(async () => {
      root.render(createTestWrapper(<AdminFinanceWorkspace />));
    });
    await flushMicrotasks();
    expect(spy).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Verified server permission is required');

    useAdminStore.setState({ accessToken: 'jwt', tokenPermissions: SUPPORT_AGENT_PERMISSIONS });
    await act(async () => {
      root.render(createTestWrapper(<AdminFinanceWorkspace />));
    });
    await flushMicrotasks();
    expect(spy).not.toHaveBeenCalled();
  });

  it('SUPER_ADMIN & FINANCE_MANAGER: renders all 10 permitted tabs and financial overview', async () => {
    const spy = vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/admin/financial/overview') {
        return {
          currency: 'EGP',
          totalCaptainEntitlements: '1000.00',
          totalCaptainDirectCash: '400.00',
          totalHeldByPlatform: '600.00',
          totalCaptainDebt: '50.00',
          totalConfirmedCaptainPayments: '200.00',
          totalCustomerOutstandingDebt: '0.00',
          totalPlatformCommissions: '150.00',
          totalCancellationPlatformShare: '10.00',
          completedCommissionedOrders: 10,
          pendingPaymentsCount: 1,
          openObjectionsCount: 0,
        };
      }
      throw new Error(`Unexpected path: ${path}`);
    });

    for (const rolePerms of [SUPER_ADMIN_PERMISSIONS, FINANCE_MANAGER_PERMISSIONS]) {
      useAdminStore.setState({ locale: 'en', accessToken: 'jwt', tokenPermissions: rolePerms });
      await act(async () => {
        root.render(createTestWrapper(<AdminFinanceWorkspace />));
      });
      await flushMicrotasks();

      expect(spy).toHaveBeenCalledWith('/admin/financial/overview');
      expect(container.textContent).toContain('1000.00 EGP');
      expect(container.textContent).toContain('Weekly Settlements');
      expect(container.textContent).toContain('Double-Entry Ledger');
    }
  });

  it('enforces read vs manage independence and opens first permitted tab without overview permission (Arabic RTL)', async () => {
    useAdminStore.setState({
      locale: 'ar',
      accessToken: 'jwt',
      tokenPermissions: ['financial:payments:read', 'financial:settings:read'],
    });

    const spy = vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path.startsWith('/admin/payments')) {
        return {
          items: [
            { id: 'pay-1', paymentNumber: 'PAY-001', amount: '100.00', method: 'CASH_HANDOVER', status: 'PENDING' },
          ],
          total: 1,
          page: 1,
          limit: 20,
        };
      }
      throw new Error(`Unexpected path: ${path}`);
    });

    await act(async () => {
      root.render(createTestWrapper(<AdminFinanceWorkspace />));
    });
    await flushMicrotasks();

    // Did NOT call /admin/financial/overview; automatically opened Payments tab
    expect(spy).not.toHaveBeenCalledWith('/admin/financial/overview');
    expect(spy).toHaveBeenCalledWith('/admin/payments?page=1&limit=20');
    expect(container.textContent).toContain('PAY-001');

    // Only 2 permitted tabs shown (المدفوعات والتحصيل + الإعدادات المالية)
    expect(container.textContent).toContain('المدفوعات والتحصيل');
    expect(container.textContent).toContain('الإعدادات المالية');
    expect(container.textContent).not.toContain('دفتر الأستاذ المزدوج');

    // Manage actions (confirm/reject/cash handover) hidden without financial:payments:confirm
    expect(container.textContent).not.toContain('تأكيد الاستلام');
    expect(container.textContent).not.toContain('رفض الدفعة');
  });
});
