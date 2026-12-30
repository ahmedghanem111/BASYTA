// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as apiClient from './lib/apiClient';
import { parseValidJsonObject } from './lib/adminTypes';
import { AdminReportsPage } from './pages/reports/AdminReportsPage';
import { AdminSettingsPage } from './pages/settings/AdminSettingsPage';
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

describe('Batch 5 Admin Pages (Settings + Reports & Audit Logs)', () => {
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

  it('validates JSON object strictly (rejects arrays, null, primitives, and malformed JSON)', () => {
    expect(parseValidJsonObject('{"ratePercent": 10}')).toEqual({ ratePercent: 10 });
    expect(parseValidJsonObject('[1, 2, 3]')).toBeNull();
    expect(parseValidJsonObject('null')).toBeNull();
    expect(parseValidJsonObject('"hello"')).toBeNull();
    expect(parseValidJsonObject('123')).toBeNull();
    expect(parseValidJsonObject('{bad json')).toBeNull();
  });

  it('fails closed when settings:read, financial:reports:read, or audit:read is missing', async () => {
    const spy = vi.spyOn(apiClient, 'apiFetch');
    useAdminStore.setState({ accessToken: 'jwt', tokenPermissions: ['customers:read'] });

    await act(async () => {
      root.render(createTestWrapper(<AdminSettingsPage />));
    });
    expect(spy).not.toHaveBeenCalled();
    expect(container.textContent).toContain('settings:read');

    await act(async () => {
      root.render(createTestWrapper(<AdminReportsPage />));
    });
    expect(spy).not.toHaveBeenCalled();
    expect(container.textContent).toContain('financial:reports:read');
    expect(container.textContent).toContain('audit:read');
  });

  it('hides Edit Setting button when settings:manage is missing and validates JSON on PATCH when granted', async () => {
    useAdminStore.setState({
      locale: 'en',
      accessToken: 'jwt',
      tokenPermissions: ['settings:read'],
    });

    const fetchSpy = vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === '/admin/settings' && (!init || !init.method)) {
        return [
          {
            key: 'tracking_stale_seconds',
            valueJson: { seconds: 45 },
            description: 'GPS stale threshold',
            updatedBy: null,
            updatedAt: '2026-12-20T00:00:00Z',
          },
        ];
      }
      if (path === '/admin/settings/tracking_stale_seconds' && init?.method === 'PATCH') {
        return {
          key: 'tracking_stale_seconds',
          valueJson: { seconds: 60 },
          description: 'GPS stale threshold',
          updatedBy: 'admin-1',
          updatedAt: '2026-12-28T00:00:00Z',
        };
      }
      throw new Error(`Unexpected call: ${path}`);
    });

    await act(async () => {
      root.render(createTestWrapper(<AdminSettingsPage />));
    });
    await flushMicrotasks();

    expect(container.textContent).toContain('tracking_stale_seconds');
    expect(container.textContent).not.toContain('Edit Setting');

    // Now grant settings:manage
    await act(async () => {
      useAdminStore.setState({ tokenPermissions: ['settings:read', 'settings:manage'] });
    });

    const editBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Edit Setting',
    ) as HTMLButtonElement;
    expect(editBtn).toBeTruthy();

    await act(async () => {
      editBtn.click();
    });

    const textarea = container.querySelector('#setting-value-json') as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    const saveBtn = () =>
      Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Save Setting',
      ) as HTMLButtonElement;

    // Array rejected before API call
    await act(async () => {
      setter.call(textarea, '[1, 2]');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      saveBtn().click();
    });
    expect(container.textContent).toContain('Must be a valid JSON object');
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Valid JSON object accepted
    await act(async () => {
      setter.call(textarea, '{"seconds": 60}');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      saveBtn().click();
    });
    await flushMicrotasks();

    expect(fetchSpy).toHaveBeenCalledWith('/admin/settings/tracking_stale_seconds', {
      method: 'PATCH',
      body: JSON.stringify({ valueJson: { seconds: 60 } }),
    });
  });

  it('keeps Financial Reports and Audit Logs independent, supports real total pagination, Drawer details, and Arabic RTL', async () => {
    useAdminStore.setState({
      locale: 'ar',
      accessToken: 'jwt',
      tokenPermissions: ['financial:reports:read', 'audit:read'],
    });

    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path === '/admin/financial/reports') {
        throw new Error('REPORTS_TIMEOUT');
      }
      if (path.startsWith('/admin/audit-logs')) {
        return {
          items: [
            {
              id: 'log-1',
              actorUserId: 'admin-1',
              actorRole: 'ADMIN',
              action: 'ADMIN_SETTING_UPDATED',
              targetType: 'PlatformSetting',
              targetId: 'tracking_stale_seconds',
              beforeJson: { seconds: 45 },
              afterJson: { seconds: 60 },
              ipAddress: '127.0.0.1',
              requestId: 'req-99',
              createdAt: '2026-12-28T12:00:00Z',
            },
          ],
          total: 25,
          page: 1,
          limit: 20,
        };
      }
      throw new Error(`Unexpected call: ${path}`);
    });

    await act(async () => {
      root.render(createTestWrapper(<AdminReportsPage />));
    });
    await flushMicrotasks();

    // Financial section shows isolated error while Audit Logs still renders!
    expect(container.textContent).toContain('REPORTS_TIMEOUT');
    expect(container.textContent).toContain('ADMIN_SETTING_UPDATED');
    expect(container.textContent).toContain('صفحة 1 / 2 (25)');

    // Open Audit Log Drawer
    const detailsBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'عرض التفاصيل',
    ) as HTMLButtonElement;
    await act(async () => {
      detailsBtn.click();
    });
    expect(container.textContent).toContain('req-99');
    expect(container.textContent).toContain('127.0.0.1');
    expect(container.textContent).toContain('"seconds": 60');
  });
});
