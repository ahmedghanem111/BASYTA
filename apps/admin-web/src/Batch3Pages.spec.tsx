// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as apiClient from './lib/apiClient';
import { parseAndValidateLineStringGeoJson, parseAndValidateZoneGeoJson } from './lib/adminTypes';
import { AdminGeographyPage } from './pages/geography/AdminGeographyPage';
import { AdminRoutesPage } from './pages/routes/AdminRoutesPage';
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

describe('Batch 3 Admin Pages (Geography + Routes & Pricing)', () => {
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

  it('validates Polygon/MultiPolygon and LineString GeoJSON geometries strictly', () => {
    expect(
      parseAndValidateZoneGeoJson(
        JSON.stringify({
          type: 'Polygon',
          coordinates: [[[31.25, 30.71], [31.26, 30.71], [31.26, 30.72], [31.25, 30.71]]],
        }),
      ),
    ).not.toBeNull();

    // Unclosed polygon ring rejected
    expect(
      parseAndValidateZoneGeoJson(
        JSON.stringify({
          type: 'Polygon',
          coordinates: [[[31.25, 30.71], [31.26, 30.71], [31.26, 30.72], [31.25, 30.72]]],
        }),
      ),
    ).toBeNull();

    // Out-of-bounds latitude rejected
    expect(
      parseAndValidateZoneGeoJson(
        JSON.stringify({
          type: 'Polygon',
          coordinates: [[[31.25, 95], [31.26, 30.71], [31.26, 30.72], [31.25, 95]]],
        }),
      ),
    ).toBeNull();

    // LineString validation
    expect(
      parseAndValidateLineStringGeoJson(
        JSON.stringify({ type: 'LineString', coordinates: [[31.25, 30.71], [31.26, 30.72]] }),
      ),
    ).not.toBeNull();
    expect(
      parseAndValidateLineStringGeoJson(
        JSON.stringify({ type: 'LineString', coordinates: [[31.25, 30.71]] }),
      ),
    ).toBeNull();
  });

  it('fails closed when geography:read or routes:read is missing', async () => {
    const spy = vi.spyOn(apiClient, 'apiFetch');
    useAdminStore.setState({ accessToken: 'jwt', tokenPermissions: ['customers:read'] });

    await act(async () => {
      root.render(createTestWrapper(<AdminGeographyPage />));
    });
    expect(spy).not.toHaveBeenCalled();
    expect(container.textContent).toContain('geography:read');

    await act(async () => {
      root.render(createTestWrapper(<AdminRoutesPage />));
    });
    expect(spy).not.toHaveBeenCalled();
    expect(container.textContent).toContain('routes:read');
  });

  it('supports Geography areas, zones GeoJSON check, and deactivate toggle without Delete', async () => {
    useAdminStore.setState({
      locale: 'en',
      accessToken: 'jwt',
      tokenPermissions: ['geography:read', 'geography:manage'],
    });

    const fetchSpy = vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === '/admin/areas' && (!init || !init.method)) {
        return [
          {
            id: 'area-1',
            nameAr: 'القرية',
            nameEn: 'Pilot Village',
            centerLat: 30.7167,
            centerLng: 31.2583,
            isActive: true,
            createdAt: '2026-12-20T00:00:00Z',
            updatedAt: '2026-12-20T00:00:00Z',
          },
        ];
      }
      if (path === '/admin/zones' && (!init || !init.method)) {
        return [];
      }
      if (path === '/admin/areas/area-1' && init?.method === 'PATCH') {
        return { id: 'area-1', isActive: false };
      }
      throw new Error(`Unexpected call: ${path}`);
    });

    await act(async () => {
      root.render(createTestWrapper(<AdminGeographyPage />));
    });
    await flushMicrotasks();

    expect(container.textContent).toContain('Pilot Village');
    expect(container.textContent).not.toContain('Delete');

    const deactivateBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Deactivate',
    );
    expect(deactivateBtn).toBeTruthy();

    await act(async () => {
      deactivateBtn!.click();
    });

    const confirmBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Confirm',
    );
    await act(async () => {
      confirmBtn!.click();
    });
    await flushMicrotasks();

    expect(fetchSpy).toHaveBeenCalledWith('/admin/areas/area-1', {
      method: 'PATCH',
      body: JSON.stringify({ isActive: false }),
    });
  });

  it('supports Routes & Pricing fare update (UpdateRouteDto only) and Arabic RTL', async () => {
    useAdminStore.setState({
      locale: 'ar',
      accessToken: 'jwt',
      tokenPermissions: ['routes:read', 'routes:manage'],
    });

    const fetchSpy = vi.spyOn(apiClient, 'apiFetch').mockImplementation(async (path: string, init?: RequestInit) => {
      if (path.startsWith('/admin/routes') && (!init || !init.method)) {
        return [
          {
            id: 'route-1',
            areaId: 'area-1',
            originZoneId: 'zone-1',
            originPointId: null,
            destinationPointId: 'pt-1',
            serviceType: 'RIDE',
            fareAmount: '25',
            adminRouteGeometry: null,
            descriptionAr: 'الموقف إلى المدرسة',
            descriptionEn: 'Station to School',
            isActive: true,
            createdAt: '2026-12-20T00:00:00Z',
            updatedAt: '2026-12-20T00:00:00Z',
            originZone: { id: 'zone-1', nameAr: 'الموقف', nameEn: 'Station' },
            destinationPoint: { id: 'pt-1', nameAr: 'المدرسة', nameEn: 'School', lat: 30.71, lng: 31.25 },
          },
        ];
      }
      if (path === '/admin/routes/route-1' && init?.method === 'PATCH') {
        return { id: 'route-1', fareAmount: '30' };
      }
      throw new Error(`Unexpected call: ${path}`);
    });

    await act(async () => {
      root.render(createTestWrapper(<AdminRoutesPage />));
    });
    await flushMicrotasks();

    expect(container.textContent).toContain('الموقف');
    expect(container.textContent).toContain('المدرسة');

    const editBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'تعديل المسار والسعر',
    );
    expect(editBtn).toBeTruthy();

    await act(async () => {
      editBtn!.click();
    });

    const fareInput = container.querySelector('input[type="number"]') as HTMLInputElement;
    expect(fareInput).toBeTruthy();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(fareInput, '30');
      fareInput.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const saveBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'حفظ المسار',
    );
    await act(async () => {
      saveBtn!.click();
    });
    await flushMicrotasks();

    expect(fetchSpy).toHaveBeenCalledWith('/admin/routes/route-1', {
      method: 'PATCH',
      body: JSON.stringify({
        fareAmount: 30,
        descriptionAr: 'الموقف إلى المدرسة',
        descriptionEn: 'Station to School',
      }),
    });
  });
});
