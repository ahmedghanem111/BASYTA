// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as apiClient from './lib/apiClient';
import { AdminTripsPage } from './pages/trips/AdminTripsPage';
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

describe('Batch 4 Admin Pages (Trips, Deliveries & Live GPS Monitoring)', () => {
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
    vi.useRealTimers();
  });

  it('1. fails closed for orders:read and monitoring:locations:read (no API calls)', async () => {
    const spy = vi.spyOn(apiClient, 'apiFetch');
    useAdminStore.setState({ accessToken: 'jwt', tokenPermissions: ['customers:read'] });

    await act(async () => {
      root.render(createTestWrapper(<AdminTripsPage />));
    });
    expect(spy).not.toHaveBeenCalled();
    expect(container.textContent).toContain('orders:read');

    const monitoringTab = Array.from(container.querySelectorAll('[role="tab"]')).find((el) =>
      el.textContent?.includes('Live GPS Monitoring'),
    ) as HTMLButtonElement;
    await act(async () => {
      monitoringTab.click();
    });
    expect(spy).not.toHaveBeenCalled();
    expect(container.textContent).toContain('monitoring:locations:read');
  });

  it('2, 3, 4, 5 & 6. separates Ride/Delivery statuses, paginates without total, shows details/statusHistory, and hides cancel on terminal or missing orders:manage', async () => {
    useAdminStore.setState({
      locale: 'en',
      accessToken: 'jwt',
      tokenPermissions: ['orders:read'],
    });

    const sampleRides = Array.from({ length: 20 }, (_, i) => ({
      id: `ride-${i + 1}`,
      orderNumber: `R-${i + 1}`,
      status: i === 0 ? 'COMPLETED' : 'IN_PROGRESS',
      fareAmount: '25',
      createdAt: '2026-12-28T10:00:00Z',
    }));

    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path.startsWith('/admin/orders/RIDE/ride-1')) {
        return {
          ...sampleRides[0],
          destinationPoint: { id: 'pt-1', nameAr: 'المدرسة', nameEn: 'School' },
          statusHistory: [
            {
              id: 'h-1',
              fromStatus: 'IN_PROGRESS',
              toStatus: 'COMPLETED',
              actorRole: 'CAPTAIN',
              createdAt: '2026-12-28T10:15:00Z',
            },
          ],
          cancellation: null,
        };
      }
      if (path.startsWith('/admin/orders?')) {
        return { rides: sampleRides, deliveries: [], page: 1, limit: 20 };
      }
      throw new Error(`Unexpected call: ${path}`);
    });

    await act(async () => {
      root.render(createTestWrapper(<AdminTripsPage />));
    });
    await flushMicrotasks();

    // Cancel hidden when orders:manage is absent
    expect(container.textContent).not.toContain('Exceptional Admin Cancel');

    // Next button enabled because rides.length === 20 (without total)
    const nextBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Next',
    ) as HTMLButtonElement;
    expect(nextBtn.disabled).toBe(false);

    // Switch to Rides tab -> only Ride statuses
    const ridesTab = Array.from(container.querySelectorAll('[role="tab"]')).find(
      (el) => el.textContent?.trim() === 'Rides',
    ) as HTMLButtonElement;
    await act(async () => {
      ridesTab.click();
    });
    await flushMicrotasks();

    let optionsText = Array.from(container.querySelectorAll('select option')).map((o) => o.textContent);
    expect(optionsText).toContain('CAPTAIN_ARRIVING');
    expect(optionsText).not.toContain('PACKAGE_PICKED_UP');

    // Switch to Deliveries tab -> only Delivery statuses
    const deliveriesTab = Array.from(container.querySelectorAll('[role="tab"]')).find(
      (el) => el.textContent?.trim() === 'Deliveries',
    ) as HTMLButtonElement;
    await act(async () => {
      deliveriesTab.click();
    });
    await flushMicrotasks();

    optionsText = Array.from(container.querySelectorAll('select option')).map((o) => o.textContent);
    expect(optionsText).toContain('PACKAGE_PICKED_UP');
    expect(optionsText).not.toContain('CAPTAIN_ARRIVING');

    // Open details drawer
    const viewDetailsBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'View details',
    ) as HTMLButtonElement;
    await act(async () => {
      viewDetailsBtn.click();
    });
    await flushMicrotasks();

    expect(container.textContent).toContain('School');
    expect(container.textContent).toContain('IN_PROGRESS → COMPLETED');
  });

  it('7, 8 & 9. validates cancel reason (<=300 chars), preserves same Idempotency-Key across retry, and waits for Backend confirmation', async () => {
    useAdminStore.setState({
      locale: 'en',
      accessToken: 'jwt',
      tokenPermissions: ['orders:read', 'orders:manage'],
    });

    const idempotencyKeys: string[] = [];
    let attempt = 0;

    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string, init?: RequestInit) => {
      if (path.startsWith('/admin/orders?')) {
        return {
          rides: [
            { id: 'ride-active', orderNumber: 'R-99', status: 'ACCEPTED', fareAmount: '25', createdAt: '2026-12-28T10:00:00Z' },
            { id: 'ride-done', orderNumber: 'R-100', status: 'COMPLETED', fareAmount: '25', createdAt: '2026-12-28T09:00:00Z' },
          ],
          deliveries: [],
          page: 1,
          limit: 20,
        };
      }
      if (path === '/admin/orders/RIDE/ride-active/cancel' && init?.method === 'POST') {
        attempt += 1;
        const headers = init.headers as Record<string, string>;
        idempotencyKeys.push(headers['Idempotency-Key']);
        if (attempt === 1) {
          throw new Error('NETWORK_TIMEOUT');
        }
        return { cancelled: true };
      }
      throw new Error(`Unexpected call: ${path}`);
    });

    await act(async () => {
      root.render(createTestWrapper(<AdminTripsPage />));
    });
    await flushMicrotasks();

    // Only 1 cancel button (ride-done is terminal COMPLETED)
    const cancelBtns = Array.from(container.querySelectorAll('button')).filter(
      (b) => b.textContent?.trim() === 'Exceptional Admin Cancel',
    );
    expect(cancelBtns).toHaveLength(1);

    await act(async () => {
      cancelBtns[0].click();
    });

    const confirmBtn = () =>
      Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Confirm' || b.textContent?.trim() === 'Retry',
      ) as HTMLButtonElement;

    // Empty reason rejected
    await act(async () => {
      confirmBtn().click();
    });
    expect(container.textContent).toContain('Please enter a cancellation reason');

    // >300 chars rejected
    const textarea = container.querySelector('#admin-cancel-reason') as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(textarea, 'a'.repeat(301));
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      confirmBtn().click();
    });
    expect(container.textContent).toContain('300');

    // Valid reason -> 1st attempt fails -> modal stays open with Retry & does NOT claim success
    await act(async () => {
      setter.call(textarea, 'Captain unreachable');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      confirmBtn().click();
    });
    await flushMicrotasks();

    expect(container.textContent).toContain('NETWORK_TIMEOUT');
    expect(container.textContent).not.toContain('Action completed successfully');

    // 2nd attempt (Retry) uses the EXACT same Idempotency-Key and succeeds
    await act(async () => {
      confirmBtn().click();
    });
    await flushMicrotasks();

    expect(idempotencyKeys).toHaveLength(2);
    expect(idempotencyKeys[0]).toBe(idempotencyKeys[1]);
    expect(container.textContent).toContain('Action completed successfully');
  });

  it('10, 11 & 12. renders FRESH/STALE/RECOVERED GPS locations + history, stops polling on tab exit, and prevents overlapping fetches', async () => {
    vi.useFakeTimers();
    useAdminStore.setState({
      locale: 'en',
      accessToken: 'jwt',
      tokenPermissions: ['orders:read', 'monitoring:locations:read'],
    });

    let activeLocationsCalls = 0;
    const delayedRef: { resolve: (() => void) | null } = { resolve: null };

    vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string) => {
      if (path.startsWith('/admin/orders?')) {
        return { rides: [], deliveries: [], page: 1, limit: 20 };
      }
      if (path.startsWith('/admin/tracking/active-locations')) {
        activeLocationsCalls += 1;
        if (activeLocationsCalls === 2) {
          await new Promise<void>((resolve) => {
            delayedRef.resolve = resolve;
          });
        }
        return {
          items: [
            {
              captainId: 'cap-11111111',
              orderType: 'RIDE',
              orderId: 'ord-11111111',
              freshness: 'FRESH',
              staleSince: null,
              latitude: 30.715,
              longitude: 31.255,
              accuracyMeters: 12,
              capturedAt: '2026-12-28T10:00:00Z',
              receivedAt: '2026-12-28T10:00:02Z',
            },
            {
              captainId: 'cap-22222222',
              orderType: 'DELIVERY',
              orderId: 'ord-22222222',
              freshness: 'STALE',
              staleSince: '2026-12-28T09:58:00Z',
              latitude: 30.716,
              longitude: 31.256,
              accuracyMeters: 20,
              capturedAt: '2026-12-28T09:57:00Z',
              receivedAt: '2026-12-28T09:57:02Z',
            },
            {
              captainId: 'cap-33333333',
              orderType: 'RIDE',
              orderId: 'ord-33333333',
              freshness: 'RECOVERED',
              staleSince: null,
              latitude: 30.717,
              longitude: 31.257,
              accuracyMeters: 15,
              capturedAt: '2026-12-28T10:00:05Z',
              receivedAt: '2026-12-28T10:00:06Z',
            },
          ],
          total: 3,
          page: 1,
          limit: 50,
        };
      }
      if (path.startsWith('/admin/tracking/orders/RIDE/ord-11111111/history')) {
        return {
          orderType: 'RIDE',
          orderId: 'ord-11111111',
          items: [
            {
              id: 'pt-1',
              captainId: 'cap-11111111',
              trackingSessionId: 'sess-1',
              locationSequence: '4',
              latitude: 30.715,
              longitude: 31.255,
              accuracyMeters: 12,
              speedMps: 5.5,
              headingDegrees: 90,
              isBuffered: false,
              capturedAt: '2026-12-28T10:00:00Z',
              receivedAt: '2026-12-28T10:00:02Z',
            },
          ],
          total: 1,
          page: 1,
          limit: 50,
        };
      }
      throw new Error(`Unexpected call: ${path}`);
    });

    await act(async () => {
      root.render(createTestWrapper(<AdminTripsPage />));
    });

    const monitoringTab = Array.from(container.querySelectorAll('[role="tab"]')).find((el) =>
      el.textContent?.includes('Live GPS Monitoring'),
    ) as HTMLButtonElement;

    await act(async () => {
      monitoringTab.click();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(activeLocationsCalls).toBe(1);
    expect(container.textContent).toContain('FRESH');
    expect(container.textContent).toContain('STALE');
    expect(container.textContent).toContain('RECOVERED');

    // Open GPS history drawer
    const historyBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'GPS History',
    ) as HTMLButtonElement;
    await act(async () => {
      historyBtn.click();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(container.textContent).toContain('Seq: 4');

    // Advance 15s -> 2nd poll starts and is in-flight; Refresh Now button must be disabled (no overlap)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(activeLocationsCalls).toBe(2);
    const refreshBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Refresh Now',
    ) as HTMLButtonElement;
    expect(refreshBtn.disabled).toBe(true);
    await act(async () => {
      refreshBtn.click();
    });
    expect(activeLocationsCalls).toBe(2);

    delayedRef.resolve?.();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    // Leave Monitoring tab -> polling stops completely
    const allTab = Array.from(container.querySelectorAll('[role="tab"]')).find((el) =>
      el.textContent?.includes('All Orders'),
    ) as HTMLButtonElement;
    await act(async () => {
      allTab.click();
    });
    const callsAtExit = activeLocationsCalls;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(activeLocationsCalls).toBe(callsAtExit);
  });
});
