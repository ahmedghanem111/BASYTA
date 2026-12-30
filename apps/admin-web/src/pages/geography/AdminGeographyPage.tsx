import { adminColors as basytaColors } from '../../theme/colors';
import { translate } from '@basyta/localization';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useMemo, useState } from 'react';
import {
  Button,
  DataTable,
  DataTableColumn,
  EmptyState,
  ErrorState,
  FilterPills,
  LoadingSkeleton,
  Modal,
  PageHeader,
  Pagination,
  PermissionGateNotice,
  SearchInput,
  SelectField,
  StatusBadge,
} from '../../components/ui';
import { apiFetch } from '../../lib/apiClient';
import {
  PaginatedResponse,
  ServiceAreaItem,
  ServicePointItem,
  ServiceZoneItem,
  hasTokenPermission,
  parseAndValidateZoneGeoJson,
} from '../../lib/adminTypes';
import { useAdminStore } from '../../store/useAdminStore';

type GeoTab = 'AREAS' | 'ZONES' | 'POINTS';

function formatCoord(value: unknown): string {
  const num = Number(value);
  return Number.isFinite(num) ? num.toFixed(4) : '—';
}

const SAMPLE_POLYGON = JSON.stringify(
  {
    type: 'Polygon',
    coordinates: [
      [
        [31.25, 30.71],
        [31.26, 30.71],
        [31.26, 30.72],
        [31.25, 30.72],
        [31.25, 30.71],
      ],
    ],
  },
  null,
  2,
);

function isValidLatLng(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export const AdminGeographyPage: React.FC = () => {
  const locale = useAdminStore((s) => s.locale);
  const accessToken = useAdminStore((s) => s.accessToken);
  const tokenPermissions = useAdminStore((s) => s.tokenPermissions);
  const queryClient = useQueryClient();

  const canRead = hasTokenPermission(accessToken, tokenPermissions, 'geography:read');
  const canManage = hasTokenPermission(accessToken, tokenPermissions, 'geography:manage');

  const [activeTab, setActiveTab] = useState<GeoTab>('AREAS');
  const [zoneAreaFilter, setZoneAreaFilter] = useState('');
  const [zoneSearch, setZoneSearch] = useState('');
  const [pointAreaFilter, setPointAreaFilter] = useState('');
  const [pointZoneFilter, setPointZoneFilter] = useState('');
  const [pointSearch, setPointSearch] = useState('');
  const [pointsPage, setPointsPage] = useState(1);

  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // Area Modal State
  const [areaModal, setAreaModal] = useState<{ open: boolean; editing: ServiceAreaItem | null }>({
    open: false,
    editing: null,
  });
  const [areaNameAr, setAreaNameAr] = useState('');
  const [areaNameEn, setAreaNameEn] = useState('');
  const [areaLat, setAreaLat] = useState('');
  const [areaLng, setAreaLng] = useState('');

  // Zone Modal State
  const [zoneModal, setZoneModal] = useState<{ open: boolean; editing: ServiceZoneItem | null }>({
    open: false,
    editing: null,
  });
  const [zoneAreaId, setZoneAreaId] = useState('');
  const [zoneNameAr, setZoneNameAr] = useState('');
  const [zoneNameEn, setZoneNameEn] = useState('');
  const [zonePriority, setZonePriority] = useState('0');
  const [zoneBoundary, setZoneBoundary] = useState(SAMPLE_POLYGON);

  // Point Modal State
  const [pointModal, setPointModal] = useState<{ open: boolean; editing: ServicePointItem | null }>({
    open: false,
    editing: null,
  });
  const [pointAreaId, setPointAreaId] = useState('');
  const [pointZoneId, setPointZoneId] = useState('');
  const [pointNameAr, setPointNameAr] = useState('');
  const [pointNameEn, setPointNameEn] = useState('');
  const [pointLat, setPointLat] = useState('');
  const [pointLng, setPointLng] = useState('');
  const [pointOrder, setPointOrder] = useState('0');

  // Toggle Confirmation Modal
  const [toggleTarget, setToggleTarget] = useState<{
    kind: GeoTab;
    id: string;
    nextActive: boolean;
  } | null>(null);

  const areasQuery = useQuery({
    queryKey: ['admin', 'geography', 'areas'],
    queryFn: () => apiFetch<ServiceAreaItem[]>('/admin/areas'),
    enabled: canRead,
    retry: false,
  });

  const zonesQuery = useQuery({
    queryKey: ['admin', 'geography', 'zones'],
    queryFn: () => apiFetch<ServiceZoneItem[]>('/admin/zones'),
    enabled: canRead,
    retry: false,
  });

  const pointsQuery = useQuery({
    queryKey: ['admin', 'geography', 'points', pointsPage, pointAreaFilter, pointZoneFilter, pointSearch],
    queryFn: () => {
      const params = new URLSearchParams({ page: String(pointsPage), limit: '20' });
      if (pointAreaFilter) params.set('areaId', pointAreaFilter);
      if (pointZoneFilter) params.set('zoneId', pointZoneFilter);
      if (pointSearch.trim()) params.set('search', pointSearch.trim());
      return apiFetch<PaginatedResponse<ServicePointItem>>(`/admin/destinations?${params.toString()}`);
    },
    enabled: canRead && activeTab === 'POINTS',
    retry: false,
  });

  const areaMutation = useMutation({
    mutationFn: (payload: { id?: string; body: Record<string, unknown> }) =>
      apiFetch(payload.id ? `/admin/areas/${payload.id}` : '/admin/areas', {
        method: payload.id ? 'PATCH' : 'POST',
        body: JSON.stringify(payload.body),
      }),
    onSuccess: () => {
      setFeedback({ kind: 'success', message: translate(locale, 'adminWeb.ui.actionSucceeded') });
      setAreaModal({ open: false, editing: null });
      queryClient.invalidateQueries({ queryKey: ['admin', 'geography', 'areas'] });
    },
    onError: (err: Error) => setFormError(err.message),
  });

  const zoneMutation = useMutation({
    mutationFn: (payload: { id?: string; body: Record<string, unknown> }) =>
      apiFetch(payload.id ? `/admin/zones/${payload.id}` : '/admin/zones', {
        method: payload.id ? 'PATCH' : 'POST',
        body: JSON.stringify(payload.body),
      }),
    onSuccess: () => {
      setFeedback({ kind: 'success', message: translate(locale, 'adminWeb.ui.actionSucceeded') });
      setZoneModal({ open: false, editing: null });
      queryClient.invalidateQueries({ queryKey: ['admin', 'geography', 'zones'] });
    },
    onError: (err: Error) => setFormError(err.message),
  });

  const pointMutation = useMutation({
    mutationFn: (payload: { id?: string; body: Record<string, unknown> }) =>
      apiFetch(payload.id ? `/admin/destinations/${payload.id}` : '/admin/destinations', {
        method: payload.id ? 'PATCH' : 'POST',
        body: JSON.stringify(payload.body),
      }),
    onSuccess: () => {
      setFeedback({ kind: 'success', message: translate(locale, 'adminWeb.ui.actionSucceeded') });
      setPointModal({ open: false, editing: null });
      queryClient.invalidateQueries({ queryKey: ['admin', 'geography', 'points'] });
    },
    onError: (err: Error) => setFormError(err.message),
  });

  const toggleMutation = useMutation({
    mutationFn: ({ kind, id, nextActive }: { kind: GeoTab; id: string; nextActive: boolean }) => {
      const base = kind === 'AREAS' ? 'areas' : kind === 'ZONES' ? 'zones' : 'destinations';
      return apiFetch(`/admin/${base}/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: nextActive }),
      });
    },
    onSuccess: () => {
      setFeedback({ kind: 'success', message: translate(locale, 'adminWeb.ui.actionSucceeded') });
      setToggleTarget(null);
      queryClient.invalidateQueries({ queryKey: ['admin', 'geography'] });
    },
    onError: (err: Error) => setFeedback({ kind: 'error', message: err.message }),
  });

  const areasMap = useMemo(() => {
    const map = new Map<string, ServiceAreaItem>();
    for (const a of areasQuery.data ?? []) map.set(a.id, a);
    return map;
  }, [areasQuery.data]);

  const zonesMap = useMemo(() => {
    const map = new Map<string, ServiceZoneItem>();
    for (const z of zonesQuery.data ?? []) map.set(z.id, z);
    return map;
  }, [zonesQuery.data]);

  const filteredZones = useMemo(() => {
    const term = zoneSearch.trim().toLowerCase();
    return (zonesQuery.data ?? []).filter((z) => {
      if (zoneAreaFilter && z.areaId !== zoneAreaFilter) return false;
      if (!term) return true;
      return z.nameAr.toLowerCase().includes(term) || z.nameEn.toLowerCase().includes(term);
    });
  }, [zonesQuery.data, zoneAreaFilter, zoneSearch]);

  const openAreaModal = (editing: ServiceAreaItem | null) => {
    setFormError(null);
    setAreaNameAr(editing?.nameAr ?? '');
    setAreaNameEn(editing?.nameEn ?? '');
    setAreaLat(editing ? String(editing.centerLat) : '30.7167');
    setAreaLng(editing ? String(editing.centerLng) : '31.2583');
    setAreaModal({ open: true, editing });
  };

  const submitArea = () => {
    if (!areaNameAr.trim() || !areaNameEn.trim()) {
      setFormError(translate(locale, 'adminWeb.geography.requiredNames'));
      return;
    }
    const lat = Number(areaLat);
    const lng = Number(areaLng);
    if (!isValidLatLng(lat, lng)) {
      setFormError(translate(locale, 'adminWeb.geography.invalidCoordinates'));
      return;
    }
    areaMutation.mutate({
      id: areaModal.editing?.id,
      body: { nameAr: areaNameAr.trim(), nameEn: areaNameEn.trim(), centerLat: lat, centerLng: lng },
    });
  };

  const openZoneModal = (editing: ServiceZoneItem | null) => {
    setFormError(null);
    setZoneAreaId(editing?.areaId ?? areasQuery.data?.[0]?.id ?? '');
    setZoneNameAr(editing?.nameAr ?? '');
    setZoneNameEn(editing?.nameEn ?? '');
    setZonePriority(editing ? String(editing.priority) : '0');
    setZoneBoundary(editing?.boundaryGeoJson || SAMPLE_POLYGON);
    setZoneModal({ open: true, editing });
  };

  const submitZone = () => {
    if (!zoneModal.editing && !zoneAreaId) {
      setFormError(translate(locale, 'adminWeb.geography.requiredParentArea'));
      return;
    }
    if (!zoneNameAr.trim() || !zoneNameEn.trim()) {
      setFormError(translate(locale, 'adminWeb.geography.requiredNames'));
      return;
    }
    const parsedBoundary = parseAndValidateZoneGeoJson(zoneBoundary);
    if (!parsedBoundary) {
      setFormError(translate(locale, 'adminWeb.geography.invalidPolygonGeoJson'));
      return;
    }
    const priority = Number.parseInt(zonePriority, 10) || 0;
    const body = zoneModal.editing
      ? { nameAr: zoneNameAr.trim(), nameEn: zoneNameEn.trim(), priority, boundaryGeoJson: parsedBoundary }
      : {
          areaId: zoneAreaId,
          nameAr: zoneNameAr.trim(),
          nameEn: zoneNameEn.trim(),
          priority,
          boundaryGeoJson: parsedBoundary,
        };
    zoneMutation.mutate({ id: zoneModal.editing?.id, body });
  };

  const openPointModal = (editing: ServicePointItem | null) => {
    setFormError(null);
    const defaultAreaId = editing?.areaId ?? areasQuery.data?.[0]?.id ?? '';
    const matchingZone = (zonesQuery.data ?? []).find((z) => z.areaId === defaultAreaId);
    setPointAreaId(defaultAreaId);
    setPointZoneId(editing?.zoneId ?? matchingZone?.id ?? '');
    setPointNameAr(editing?.nameAr ?? '');
    setPointNameEn(editing?.nameEn ?? '');
    setPointLat(editing ? String(editing.lat) : '30.715');
    setPointLng(editing ? String(editing.lng) : '31.255');
    setPointOrder(editing ? String(editing.displayOrder) : '0');
    setPointModal({ open: true, editing });
  };

  const submitPoint = () => {
    if (!pointModal.editing && !pointAreaId) {
      setFormError(translate(locale, 'adminWeb.geography.requiredParentArea'));
      return;
    }
    if (!pointZoneId) {
      setFormError(translate(locale, 'adminWeb.geography.requiredParentZone'));
      return;
    }
    if (!pointNameAr.trim() || !pointNameEn.trim()) {
      setFormError(translate(locale, 'adminWeb.geography.requiredNames'));
      return;
    }
    const lat = Number(pointLat);
    const lng = Number(pointLng);
    if (!isValidLatLng(lat, lng)) {
      setFormError(translate(locale, 'adminWeb.geography.invalidCoordinates'));
      return;
    }
    const displayOrder = Math.max(0, Number.parseInt(pointOrder, 10) || 0);
    const body = pointModal.editing
      ? { zoneId: pointZoneId, nameAr: pointNameAr.trim(), nameEn: pointNameEn.trim(), lat, lng, displayOrder }
      : {
          areaId: pointAreaId,
          zoneId: pointZoneId,
          nameAr: pointNameAr.trim(),
          nameEn: pointNameEn.trim(),
          lat,
          lng,
          displayOrder,
        };
    pointMutation.mutate({ id: pointModal.editing?.id, body });
  };

  const renderStatus = (isActive: boolean) => (
    <StatusBadge tone={isActive ? 'green' : 'neutral'}>
      {isActive
        ? translate(locale, 'adminWeb.geography.activeLabel')
        : translate(locale, 'adminWeb.geography.inactiveLabel')}
    </StatusBadge>
  );

  const areaColumns: Array<DataTableColumn<ServiceAreaItem>> = [
    {
      key: 'name',
      header: translate(locale, 'adminWeb.geography.area'),
      render: (row) => (
        <div>
          <p className="font-bold" style={{ color: basytaColors.navy }}>
            {locale === 'ar' ? row.nameAr : row.nameEn}
          </p>
          <p className="text-xs" style={{ color: basytaColors.textMuted }}>
            {locale === 'ar' ? row.nameEn : row.nameAr}
          </p>
        </div>
      ),
    },
    {
      key: 'coords',
      header: translate(locale, 'adminWeb.geography.coordinates'),
      render: (row) => (
        <span className="font-mono text-xs" dir="ltr">
          {formatCoord(row.centerLat)}, {formatCoord(row.centerLng)}
        </span>
      ),
    },
    {
      key: 'status',
      header: translate(locale, 'adminWeb.ui.status'),
      render: (row) => renderStatus(row.isActive),
    },
    {
      key: 'actions',
      header: translate(locale, 'adminWeb.ui.actions'),
      render: (row) =>
        canManage ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => openAreaModal(row)}>
              {translate(locale, 'adminWeb.geography.editArea')}
            </Button>
            <Button
              variant={row.isActive ? 'danger' : 'primary'}
              size="sm"
              onClick={() => setToggleTarget({ kind: 'AREAS', id: row.id, nextActive: !row.isActive })}
            >
              {row.isActive
                ? translate(locale, 'adminWeb.geography.deactivate')
                : translate(locale, 'adminWeb.geography.activate')}
            </Button>
          </div>
        ) : (
          <span className="text-xs" style={{ color: basytaColors.textSecondary }}>
            {translate(locale, 'adminWeb.ui.notAvailable')}
          </span>
        ),
    },
  ];

  const zoneColumns: Array<DataTableColumn<ServiceZoneItem>> = [
    {
      key: 'name',
      header: translate(locale, 'adminWeb.geography.zone'),
      render: (row) => (
        <div>
          <p className="font-bold" style={{ color: basytaColors.navy }}>
            {locale === 'ar' ? row.nameAr : row.nameEn}
          </p>
          <p className="text-xs" style={{ color: basytaColors.textMuted }}>
            {locale === 'ar' ? row.nameEn : row.nameAr}
          </p>
        </div>
      ),
    },
    {
      key: 'area',
      header: translate(locale, 'adminWeb.geography.area'),
      render: (row) => {
        const area = areasMap.get(row.areaId);
        return area ? (locale === 'ar' ? area.nameAr : area.nameEn) : row.areaId.slice(0, 8);
      },
    },
    {
      key: 'priority',
      header: translate(locale, 'adminWeb.geography.priority'),
      render: (row) => row.priority,
    },
    {
      key: 'status',
      header: translate(locale, 'adminWeb.ui.status'),
      render: (row) => renderStatus(row.isActive),
    },
    {
      key: 'actions',
      header: translate(locale, 'adminWeb.ui.actions'),
      render: (row) =>
        canManage ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => openZoneModal(row)}>
              {translate(locale, 'adminWeb.geography.editZone')}
            </Button>
            <Button
              variant={row.isActive ? 'danger' : 'primary'}
              size="sm"
              onClick={() => setToggleTarget({ kind: 'ZONES', id: row.id, nextActive: !row.isActive })}
            >
              {row.isActive
                ? translate(locale, 'adminWeb.geography.deactivate')
                : translate(locale, 'adminWeb.geography.activate')}
            </Button>
          </div>
        ) : (
          <span className="text-xs" style={{ color: basytaColors.textSecondary }}>
            {translate(locale, 'adminWeb.ui.notAvailable')}
          </span>
        ),
    },
  ];

  const pointColumns: Array<DataTableColumn<ServicePointItem>> = [
    {
      key: 'name',
      header: translate(locale, 'adminWeb.geography.tabPoints'),
      render: (row) => (
        <div>
          <p className="font-bold" style={{ color: basytaColors.navy }}>
            {locale === 'ar' ? row.nameAr : row.nameEn}
          </p>
          <p className="text-xs" style={{ color: basytaColors.textMuted }}>
            {locale === 'ar' ? row.nameEn : row.nameAr}
          </p>
        </div>
      ),
    },
    {
      key: 'zone',
      header: translate(locale, 'adminWeb.geography.zone'),
      render: (row) => {
        const zone = zonesMap.get(row.zoneId);
        return zone ? (locale === 'ar' ? zone.nameAr : zone.nameEn) : row.zoneId.slice(0, 8);
      },
    },
    {
      key: 'coords',
      header: translate(locale, 'adminWeb.geography.coordinates'),
      render: (row) => (
        <span className="font-mono text-xs" dir="ltr">
          {formatCoord(row.lat)}, {formatCoord(row.lng)}
        </span>
      ),
    },
    {
      key: 'status',
      header: translate(locale, 'adminWeb.ui.status'),
      render: (row) => renderStatus(row.isActive),
    },
    {
      key: 'actions',
      header: translate(locale, 'adminWeb.ui.actions'),
      render: (row) =>
        canManage ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => openPointModal(row)}>
              {translate(locale, 'adminWeb.geography.editPoint')}
            </Button>
            <Button
              variant={row.isActive ? 'danger' : 'primary'}
              size="sm"
              onClick={() => setToggleTarget({ kind: 'POINTS', id: row.id, nextActive: !row.isActive })}
            >
              {row.isActive
                ? translate(locale, 'adminWeb.geography.deactivate')
                : translate(locale, 'adminWeb.geography.activate')}
            </Button>
          </div>
        ) : (
          <span className="text-xs" style={{ color: basytaColors.textSecondary }}>
            {translate(locale, 'adminWeb.ui.notAvailable')}
          </span>
        ),
    },
  ];

  const areaOptions = [
    { value: '', label: translate(locale, 'adminWeb.ui.all') },
    ...(areasQuery.data ?? []).map((a) => ({ value: a.id, label: locale === 'ar' ? a.nameAr : a.nameEn })),
  ];

  const zoneOptions = [
    { value: '', label: translate(locale, 'adminWeb.ui.all') },
    ...(zonesQuery.data ?? [])
      .filter((z) => !pointAreaFilter || z.areaId === pointAreaFilter)
      .map((z) => ({ value: z.id, label: locale === 'ar' ? z.nameAr : z.nameEn })),
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={translate(locale, 'adminWeb.geography.title')}
        subtitle={translate(locale, 'adminWeb.geography.subtitle')}
        breadcrumbs={[
          { label: translate(locale, 'adminWeb.sidebar.dashboard'), to: '/' },
          { label: translate(locale, 'adminWeb.sidebar.geography') },
        ]}
        actions={
          canRead && canManage ? (
            <Button
              variant="primary"
              onClick={() => {
                if (activeTab === 'AREAS') openAreaModal(null);
                else if (activeTab === 'ZONES') openZoneModal(null);
                else openPointModal(null);
              }}
            >
              {activeTab === 'AREAS'
                ? translate(locale, 'adminWeb.geography.addArea')
                : activeTab === 'ZONES'
                  ? translate(locale, 'adminWeb.geography.addZone')
                  : translate(locale, 'adminWeb.geography.addPoint')}
            </Button>
          ) : undefined
        }
      />

      {!canRead ? (
        <PermissionGateNotice requiredPermission="geography:read" />
      ) : (
        <>
          {!canManage && (
            <div
              className="rounded-2xl border px-4 py-3 text-xs font-semibold"
              style={{
                backgroundColor: basytaColors.surface,
                borderColor: basytaColors.border,
                color: basytaColors.textMuted,
              }}
            >
              {translate(locale, 'adminWeb.geography.managePermissionMissing')}
            </div>
          )}

          {feedback && (
            <div
              className="rounded-2xl border px-4 py-3 text-sm font-semibold"
              style={{
                backgroundColor:
                  feedback.kind === 'success'
                    ? 'var(--basyta-success-soft)'
                    : 'var(--basyta-error-soft)',
                borderColor: feedback.kind === 'success' ? basytaColors.green : basytaColors.coral,
                color: feedback.kind === 'success' ? basytaColors.navy : basytaColors.coralDark,
              }}
              role="status"
            >
              {feedback.message}
            </div>
          )}

          <FilterPills
            activeId={activeTab}
            onSelect={(id) => {
              setActiveTab(id as GeoTab);
              setFeedback(null);
            }}
            items={[
              { id: 'AREAS', label: translate(locale, 'adminWeb.geography.tabAreas') },
              { id: 'ZONES', label: translate(locale, 'adminWeb.geography.tabZones') },
              { id: 'POINTS', label: translate(locale, 'adminWeb.geography.tabPoints') },
            ]}
          />

          {activeTab === 'AREAS' &&
            (areasQuery.isLoading ? (
              <LoadingSkeleton rows={5} />
            ) : areasQuery.isError ? (
              <ErrorState
                title={translate(locale, 'common.errorGeneric')}
                description={(areasQuery.error as Error).message}
                retryLabel={translate(locale, 'common.retry')}
                onRetry={() => areasQuery.refetch()}
              />
            ) : (
              <DataTable
                columns={areaColumns}
                rows={areasQuery.data ?? []}
                rowKey={(row) => row.id}
                emptyState={<EmptyState title={translate(locale, 'adminWeb.geography.noAreas')} />}
              />
            ))}

          {activeTab === 'ZONES' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-4">
                <SelectField
                  className="w-full sm:w-64"
                  label={translate(locale, 'adminWeb.geography.area')}
                  value={zoneAreaFilter}
                  onChange={(e) => setZoneAreaFilter(e.target.value)}
                  options={areaOptions}
                />
                <SearchInput
                  className="w-full sm:w-72"
                  value={zoneSearch}
                  onChange={(e) => setZoneSearch(e.target.value)}
                  placeholder={translate(locale, 'adminWeb.geography.searchZonesPlaceholder')}
                />
              </div>
              {zonesQuery.isLoading ? (
                <LoadingSkeleton rows={5} />
              ) : zonesQuery.isError ? (
                <ErrorState
                  title={translate(locale, 'common.errorGeneric')}
                  description={(zonesQuery.error as Error).message}
                  retryLabel={translate(locale, 'common.retry')}
                  onRetry={() => zonesQuery.refetch()}
                />
              ) : (
                <DataTable
                  columns={zoneColumns}
                  rows={filteredZones}
                  rowKey={(row) => row.id}
                  emptyState={<EmptyState title={translate(locale, 'adminWeb.geography.noZones')} />}
                />
              )}
            </div>
          )}

          {activeTab === 'POINTS' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-end gap-4">
                <SelectField
                  className="w-full sm:w-56"
                  label={translate(locale, 'adminWeb.geography.area')}
                  value={pointAreaFilter}
                  onChange={(e) => {
                    setPointAreaFilter(e.target.value);
                    setPointZoneFilter('');
                    setPointsPage(1);
                  }}
                  options={areaOptions}
                />
                <SelectField
                  className="w-full sm:w-56"
                  label={translate(locale, 'adminWeb.geography.zone')}
                  value={pointZoneFilter}
                  onChange={(e) => {
                    setPointZoneFilter(e.target.value);
                    setPointsPage(1);
                  }}
                  options={zoneOptions}
                />
                <SearchInput
                  className="w-full sm:w-72"
                  value={pointSearch}
                  onChange={(e) => {
                    setPointSearch(e.target.value);
                    setPointsPage(1);
                  }}
                  placeholder={translate(locale, 'adminWeb.geography.searchPointsPlaceholder')}
                />
              </div>
              {pointsQuery.isLoading ? (
                <LoadingSkeleton rows={5} />
              ) : pointsQuery.isError ? (
                <ErrorState
                  title={translate(locale, 'common.errorGeneric')}
                  description={(pointsQuery.error as Error).message}
                  retryLabel={translate(locale, 'common.retry')}
                  onRetry={() => pointsQuery.refetch()}
                />
              ) : (
                <>
                  <DataTable
                    columns={pointColumns}
                    rows={pointsQuery.data?.items ?? []}
                    rowKey={(row) => row.id}
                    emptyState={<EmptyState title={translate(locale, 'adminWeb.geography.noPoints')} />}
                  />
                  {pointsQuery.data && (
                    <Pagination
                      page={pointsQuery.data.page}
                      limit={pointsQuery.data.limit}
                      total={pointsQuery.data.total}
                      onPageChange={setPointsPage}
                      previousLabel={translate(locale, 'adminWeb.ui.previous')}
                      nextLabel={translate(locale, 'adminWeb.ui.next')}
                      pageLabel={translate(locale, 'adminWeb.ui.pageOf')}
                    />
                  )}
                </>
              )}
            </div>
          )}
        </>
      )}

      {/* Area Modal */}
      <Modal
        open={areaModal.open}
        onClose={() => setAreaModal({ open: false, editing: null })}
        title={
          areaModal.editing
            ? translate(locale, 'adminWeb.geography.editArea')
            : translate(locale, 'adminWeb.geography.addArea')
        }
        closeLabel={translate(locale, 'adminWeb.ui.close')}
      >
        <div className="space-y-3 text-sm">
          <label className="block">
            <span className="mb-1 block text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
              {translate(locale, 'adminWeb.geography.nameAr')}
            </span>
            <input
              value={areaNameAr}
              onChange={(e) => setAreaNameAr(e.target.value)}
              className="min-h-[40px] w-full rounded-xl border px-3 py-2"
              style={{ borderColor: basytaColors.border }}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
              {translate(locale, 'adminWeb.geography.nameEn')}
            </span>
            <input
              value={areaNameEn}
              onChange={(e) => setAreaNameEn(e.target.value)}
              className="min-h-[40px] w-full rounded-xl border px-3 py-2"
              style={{ borderColor: basytaColors.border }}
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                {translate(locale, 'adminWeb.geography.centerLat')}
              </span>
              <input
                type="number"
                step="any"
                value={areaLat}
                onChange={(e) => setAreaLat(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border px-3 py-2"
                style={{ borderColor: basytaColors.border }}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                {translate(locale, 'adminWeb.geography.centerLng')}
              </span>
              <input
                type="number"
                step="any"
                value={areaLng}
                onChange={(e) => setAreaLng(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border px-3 py-2"
                style={{ borderColor: basytaColors.border }}
              />
            </label>
          </div>
          {formError && (
            <p className="text-xs font-semibold" style={{ color: basytaColors.coralDark }} role="alert">
              {formError}
            </p>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setAreaModal({ open: false, editing: null })}>
              {translate(locale, 'adminWeb.ui.cancel')}
            </Button>
            <Button variant="primary" disabled={areaMutation.isPending} onClick={submitArea}>
              {translate(locale, 'adminWeb.geography.save')}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Zone Modal */}
      <Modal
        open={zoneModal.open}
        onClose={() => setZoneModal({ open: false, editing: null })}
        title={
          zoneModal.editing
            ? translate(locale, 'adminWeb.geography.editZone')
            : translate(locale, 'adminWeb.geography.addZone')
        }
        closeLabel={translate(locale, 'adminWeb.ui.close')}
      >
        <div className="space-y-3 text-sm">
          {!zoneModal.editing && (
            <SelectField
              label={translate(locale, 'adminWeb.geography.area')}
              value={zoneAreaId}
              onChange={(e) => setZoneAreaId(e.target.value)}
              options={(areasQuery.data ?? []).map((a) => ({
                value: a.id,
                label: locale === 'ar' ? a.nameAr : a.nameEn,
              }))}
            />
          )}
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                {translate(locale, 'adminWeb.geography.nameAr')}
              </span>
              <input
                value={zoneNameAr}
                onChange={(e) => setZoneNameAr(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border px-3 py-2"
                style={{ borderColor: basytaColors.border }}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                {translate(locale, 'adminWeb.geography.nameEn')}
              </span>
              <input
                value={zoneNameEn}
                onChange={(e) => setZoneNameEn(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border px-3 py-2"
                style={{ borderColor: basytaColors.border }}
              />
            </label>
          </div>
          <label className="block">
            <span className="mb-1 block text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
              {translate(locale, 'adminWeb.geography.priority')}
            </span>
            <input
              type="number"
              value={zonePriority}
              onChange={(e) => setZonePriority(e.target.value)}
              className="min-h-[40px] w-full rounded-xl border px-3 py-2"
              style={{ borderColor: basytaColors.border }}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
              {translate(locale, 'adminWeb.geography.boundaryGeoJson')}
            </span>
            <textarea
              dir="ltr"
              rows={5}
              value={zoneBoundary}
              onChange={(e) => setZoneBoundary(e.target.value)}
              className="w-full rounded-xl border p-2.5 font-mono text-xs"
              style={{ borderColor: basytaColors.border }}
            />
          </label>
          {formError && (
            <p className="text-xs font-semibold" style={{ color: basytaColors.coralDark }} role="alert">
              {formError}
            </p>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setZoneModal({ open: false, editing: null })}>
              {translate(locale, 'adminWeb.ui.cancel')}
            </Button>
            <Button variant="primary" disabled={zoneMutation.isPending} onClick={submitZone}>
              {translate(locale, 'adminWeb.geography.save')}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Point Modal */}
      <Modal
        open={pointModal.open}
        onClose={() => setPointModal({ open: false, editing: null })}
        title={
          pointModal.editing
            ? translate(locale, 'adminWeb.geography.editPoint')
            : translate(locale, 'adminWeb.geography.addPoint')
        }
        closeLabel={translate(locale, 'adminWeb.ui.close')}
      >
        <div className="space-y-3 text-sm">
          {!pointModal.editing && (
            <SelectField
              label={translate(locale, 'adminWeb.geography.area')}
              value={pointAreaId}
              onChange={(e) => {
                setPointAreaId(e.target.value);
                const firstZone = (zonesQuery.data ?? []).find((z) => z.areaId === e.target.value);
                setPointZoneId(firstZone?.id ?? '');
              }}
              options={(areasQuery.data ?? []).map((a) => ({
                value: a.id,
                label: locale === 'ar' ? a.nameAr : a.nameEn,
              }))}
            />
          )}
          <SelectField
            label={translate(locale, 'adminWeb.geography.zone')}
            value={pointZoneId}
            onChange={(e) => setPointZoneId(e.target.value)}
            options={(zonesQuery.data ?? [])
              .filter((z) => !pointAreaId || z.areaId === pointAreaId)
              .map((z) => ({ value: z.id, label: locale === 'ar' ? z.nameAr : z.nameEn }))}
          />
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                {translate(locale, 'adminWeb.geography.nameAr')}
              </span>
              <input
                value={pointNameAr}
                onChange={(e) => setPointNameAr(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border px-3 py-2"
                style={{ borderColor: basytaColors.border }}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                {translate(locale, 'adminWeb.geography.nameEn')}
              </span>
              <input
                value={pointNameEn}
                onChange={(e) => setPointNameEn(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border px-3 py-2"
                style={{ borderColor: basytaColors.border }}
              />
            </label>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <label className="block">
              <span className="mb-1 block text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                {translate(locale, 'adminWeb.geography.centerLat')}
              </span>
              <input
                type="number"
                step="any"
                value={pointLat}
                onChange={(e) => setPointLat(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border px-3 py-2"
                style={{ borderColor: basytaColors.border }}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                {translate(locale, 'adminWeb.geography.centerLng')}
              </span>
              <input
                type="number"
                step="any"
                value={pointLng}
                onChange={(e) => setPointLng(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border px-3 py-2"
                style={{ borderColor: basytaColors.border }}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                {translate(locale, 'adminWeb.geography.displayOrder')}
              </span>
              <input
                type="number"
                min={0}
                value={pointOrder}
                onChange={(e) => setPointOrder(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border px-3 py-2"
                style={{ borderColor: basytaColors.border }}
              />
            </label>
          </div>
          {formError && (
            <p className="text-xs font-semibold" style={{ color: basytaColors.coralDark }} role="alert">
              {formError}
            </p>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setPointModal({ open: false, editing: null })}>
              {translate(locale, 'adminWeb.ui.cancel')}
            </Button>
            <Button variant="primary" disabled={pointMutation.isPending} onClick={submitPoint}>
              {translate(locale, 'adminWeb.geography.save')}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Activate / Deactivate Confirmation Modal */}
      <Modal
        open={!!toggleTarget}
        onClose={() => setToggleTarget(null)}
        title={translate(locale, 'adminWeb.geography.confirmToggleTitle')}
        closeLabel={translate(locale, 'adminWeb.ui.close')}
      >
        {toggleTarget && (
          <div className="space-y-4">
            <p className="text-sm" style={{ color: basytaColors.textMuted }}>
              {translate(locale, 'adminWeb.geography.confirmToggleBody')}
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setToggleTarget(null)}>
                {translate(locale, 'adminWeb.ui.cancel')}
              </Button>
              <Button
                variant={toggleTarget.nextActive ? 'primary' : 'danger'}
                disabled={toggleMutation.isPending}
                onClick={() => toggleMutation.mutate(toggleTarget)}
              >
                {translate(locale, 'adminWeb.ui.confirm')}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
