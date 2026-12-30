import { adminColors as basytaColors } from '../../theme/colors';
import { translate } from '@basyta/localization';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useMemo, useState } from 'react';
import {
  Button,
  DataTable,
  DataTableColumn,
  Drawer,
  EmptyState,
  ErrorState,
  FilterPills,
  LoadingSkeleton,
  Modal,
  PageHeader,
  PermissionGateNotice,
  SearchInput,
  SelectField,
  StatusBadge,
} from '../../components/ui';
import { apiFetch } from '../../lib/apiClient';
import {
  AdminRouteItem,
  OrderType,
  PaginatedResponse,
  ServiceAreaItem,
  ServicePointItem,
  ServiceZoneItem,
  hasTokenPermission,
  parseAndValidateLineStringGeoJson,
} from '../../lib/adminTypes';
import { useAdminStore } from '../../store/useAdminStore';

type ServiceFilter = 'ALL' | OrderType;

export const AdminRoutesPage: React.FC = () => {
  const locale = useAdminStore((s) => s.locale);
  const accessToken = useAdminStore((s) => s.accessToken);
  const tokenPermissions = useAdminStore((s) => s.tokenPermissions);
  const queryClient = useQueryClient();

  const canRead = hasTokenPermission(accessToken, tokenPermissions, 'routes:read');
  const canManage = hasTokenPermission(accessToken, tokenPermissions, 'routes:manage');
  const canReadGeography = hasTokenPermission(accessToken, tokenPermissions, 'geography:read');

  const [areaFilter, setAreaFilter] = useState('');
  const [zoneFilter, setZoneFilter] = useState('');
  const [serviceFilter, setServiceFilter] = useState<ServiceFilter>('ALL');
  const [search, setSearch] = useState('');
  const [selectedRoute, setSelectedRoute] = useState<AdminRouteItem | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // Create / Edit Modal
  const [routeModal, setRouteModal] = useState<{ open: boolean; editing: AdminRouteItem | null }>({
    open: false,
    editing: null,
  });
  const [formAreaId, setFormAreaId] = useState('');
  const [formOriginZoneId, setFormOriginZoneId] = useState('');
  const [formOriginPointId, setFormOriginPointId] = useState('');
  const [formDestPointId, setFormDestPointId] = useState('');
  const [formServiceType, setFormServiceType] = useState<OrderType>('RIDE');
  const [formFare, setFormFare] = useState('25');
  const [formDescAr, setFormDescAr] = useState('');
  const [formDescEn, setFormDescEn] = useState('');
  const [formGeometry, setFormGeometry] = useState('');

  const [toggleTarget, setToggleTarget] = useState<{ id: string; nextActive: boolean } | null>(null);

  const routesQuery = useQuery({
    queryKey: ['admin', 'routes', areaFilter, zoneFilter, serviceFilter],
    queryFn: () => {
      const params = new URLSearchParams();
      if (areaFilter) params.set('areaId', areaFilter);
      if (zoneFilter) params.set('originZoneId', zoneFilter);
      if (serviceFilter !== 'ALL') params.set('serviceType', serviceFilter);
      const qs = params.toString();
      return apiFetch<AdminRouteItem[]>(`/admin/routes${qs ? `?${qs}` : ''}`);
    },
    enabled: canRead,
    retry: false,
  });

  const areasQuery = useQuery({
    queryKey: ['admin', 'routes', 'geo-areas'],
    queryFn: () => apiFetch<ServiceAreaItem[]>('/admin/areas'),
    enabled: canRead && canReadGeography,
    retry: false,
  });

  const zonesQuery = useQuery({
    queryKey: ['admin', 'routes', 'geo-zones'],
    queryFn: () => apiFetch<ServiceZoneItem[]>('/admin/zones'),
    enabled: canRead && canReadGeography,
    retry: false,
  });

  const pointsQuery = useQuery({
    queryKey: ['admin', 'routes', 'geo-points'],
    queryFn: () => apiFetch<PaginatedResponse<ServicePointItem>>('/admin/destinations?page=1&limit=100'),
    enabled: canRead && canReadGeography,
    retry: false,
  });

  const saveMutation = useMutation({
    mutationFn: (payload: { id?: string; body: Record<string, unknown> }) =>
      apiFetch(payload.id ? `/admin/routes/${payload.id}` : '/admin/routes', {
        method: payload.id ? 'PATCH' : 'POST',
        body: JSON.stringify(payload.body),
      }),
    onSuccess: () => {
      setFeedback({ kind: 'success', message: translate(locale, 'adminWeb.ui.actionSucceeded') });
      setRouteModal({ open: false, editing: null });
      queryClient.invalidateQueries({ queryKey: ['admin', 'routes'] });
    },
    onError: (err: Error) => setFormError(err.message),
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, nextActive }: { id: string; nextActive: boolean }) =>
      apiFetch(`/admin/routes/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: nextActive }),
      }),
    onSuccess: () => {
      setFeedback({ kind: 'success', message: translate(locale, 'adminWeb.ui.actionSucceeded') });
      setToggleTarget(null);
      queryClient.invalidateQueries({ queryKey: ['admin', 'routes'] });
    },
    onError: (err: Error) => setFeedback({ kind: 'error', message: err.message }),
  });

  const filteredRoutes = useMemo(() => {
    const items = routesQuery.data ?? [];
    const term = search.trim().toLowerCase();
    if (!term) return items;
    return items.filter((r) => {
      const originName = `${r.originZone?.nameAr ?? ''} ${r.originZone?.nameEn ?? ''}`.toLowerCase();
      const destName = `${r.destinationPoint?.nameAr ?? ''} ${r.destinationPoint?.nameEn ?? ''}`.toLowerCase();
      const desc = `${r.descriptionAr ?? ''} ${r.descriptionEn ?? ''}`.toLowerCase();
      return originName.includes(term) || destName.includes(term) || desc.includes(term) || r.id.toLowerCase().includes(term);
    });
  }, [routesQuery.data, search]);

  const openCreateModal = () => {
    setFormError(null);
    const defaultAreaId = areasQuery.data?.[0]?.id ?? '';
    const defaultZoneId = (zonesQuery.data ?? []).find((z) => z.areaId === defaultAreaId)?.id ?? '';
    const defaultDestId = (pointsQuery.data?.items ?? []).find((p) => p.areaId === defaultAreaId)?.id ?? '';
    setFormAreaId(defaultAreaId);
    setFormOriginZoneId(defaultZoneId);
    setFormOriginPointId('');
    setFormDestPointId(defaultDestId);
    setFormServiceType('RIDE');
    setFormFare('25');
    setFormDescAr('');
    setFormDescEn('');
    setFormGeometry('');
    setRouteModal({ open: true, editing: null });
  };

  const openEditModal = (route: AdminRouteItem) => {
    setFormError(null);
    setFormFare(String(route.fareAmount));
    setFormDescAr(route.descriptionAr ?? '');
    setFormDescEn(route.descriptionEn ?? '');
    setFormGeometry(route.adminRouteGeometry ? JSON.stringify(route.adminRouteGeometry, null, 2) : '');
    setRouteModal({ open: true, editing: route });
  };

  const submitRoute = () => {
    const fare = Number(formFare);
    if (!Number.isFinite(fare) || fare < 0.01 || Math.round(fare * 100) !== fare * 100) {
      setFormError(translate(locale, 'adminWeb.routes.invalidFare'));
      return;
    }

    let parsedGeom: Record<string, unknown> | undefined;
    if (formGeometry.trim().length > 0) {
      const valid = parseAndValidateLineStringGeoJson(formGeometry);
      if (!valid) {
        setFormError(translate(locale, 'adminWeb.routes.invalidLineStringGeoJson'));
        return;
      }
      parsedGeom = valid;
    }

    if (routeModal.editing) {
      saveMutation.mutate({
        id: routeModal.editing.id,
        body: {
          fareAmount: fare,
          ...(formDescAr.trim() ? { descriptionAr: formDescAr.trim() } : {}),
          ...(formDescEn.trim() ? { descriptionEn: formDescEn.trim() } : {}),
          ...(parsedGeom ? { adminRouteGeometry: parsedGeom } : {}),
        },
      });
      return;
    }

    if (!formAreaId.trim() || !formOriginZoneId.trim() || !formDestPointId.trim()) {
      setFormError(translate(locale, 'adminWeb.routes.requiredFieldsError'));
      return;
    }
    if (formOriginPointId.trim() && formOriginPointId.trim() === formDestPointId.trim()) {
      setFormError(translate(locale, 'adminWeb.routes.sameOriginDestinationError'));
      return;
    }

    saveMutation.mutate({
      body: {
        areaId: formAreaId.trim(),
        originZoneId: formOriginZoneId.trim(),
        ...(formOriginPointId.trim() ? { originPointId: formOriginPointId.trim() } : {}),
        destinationPointId: formDestPointId.trim(),
        serviceType: formServiceType,
        fareAmount: fare,
        ...(formDescAr.trim() ? { descriptionAr: formDescAr.trim() } : {}),
        ...(formDescEn.trim() ? { descriptionEn: formDescEn.trim() } : {}),
        ...(parsedGeom ? { adminRouteGeometry: parsedGeom } : {}),
      },
    });
  };

  const columns: Array<DataTableColumn<AdminRouteItem>> = [
    {
      key: 'origin',
      header: translate(locale, 'adminWeb.routes.originZone'),
      render: (row) => (
        <span className="font-bold" style={{ color: basytaColors.navy }}>
          {row.originZone
            ? locale === 'ar'
              ? row.originZone.nameAr
              : row.originZone.nameEn
            : row.originZoneId.slice(0, 8)}
        </span>
      ),
    },
    {
      key: 'destination',
      header: translate(locale, 'adminWeb.routes.destinationPoint'),
      render: (row) => (
        <span className="font-bold" style={{ color: basytaColors.navy }}>
          {row.destinationPoint
            ? locale === 'ar'
              ? row.destinationPoint.nameAr
              : row.destinationPoint.nameEn
            : row.destinationPointId.slice(0, 8)}
        </span>
      ),
    },
    {
      key: 'service',
      header: translate(locale, 'adminWeb.routes.serviceType'),
      render: (row) => (
        <StatusBadge
          tone={
            row.serviceType === 'RIDE'
              ? 'turquoise'
              : row.serviceType === 'DELIVERY'
                ? 'orange'
                : 'purple'
          }
        >
          {row.serviceType === 'RIDE'
            ? translate(locale, 'services.ride')
            : row.serviceType === 'DELIVERY'
              ? translate(locale, 'services.delivery')
              : translate(locale, 'services.rideOrDelivery')}
        </StatusBadge>
      ),
    },
    {
      key: 'fare',
      header: translate(locale, 'adminWeb.routes.fareAmount'),
      render: (row) => (
        <span className="font-extrabold" style={{ color: basytaColors.navy }}>
          {row.fareAmount} {translate(locale, 'financial.currency')}
        </span>
      ),
    },
    {
      key: 'status',
      header: translate(locale, 'adminWeb.ui.status'),
      render: (row) => (
        <StatusBadge tone={row.isActive ? 'green' : 'neutral'}>
          {row.isActive
            ? translate(locale, 'adminWeb.geography.activeLabel')
            : translate(locale, 'adminWeb.geography.inactiveLabel')}
        </StatusBadge>
      ),
    },
    {
      key: 'actions',
      header: translate(locale, 'adminWeb.ui.actions'),
      render: (row) => (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => setSelectedRoute(row)}>
            {translate(locale, 'adminWeb.ui.viewDetails')}
          </Button>
          {canManage && (
            <>
              <Button variant="secondary" size="sm" onClick={() => openEditModal(row)}>
                {translate(locale, 'adminWeb.routes.editRoute')}
              </Button>
              <Button
                variant={row.isActive ? 'danger' : 'primary'}
                size="sm"
                onClick={() => setToggleTarget({ id: row.id, nextActive: !row.isActive })}
              >
                {row.isActive
                  ? translate(locale, 'adminWeb.geography.deactivate')
                  : translate(locale, 'adminWeb.geography.activate')}
              </Button>
            </>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={translate(locale, 'adminWeb.routes.title')}
        subtitle={translate(locale, 'adminWeb.routes.subtitle')}
        breadcrumbs={[
          { label: translate(locale, 'adminWeb.sidebar.dashboard'), to: '/' },
          { label: translate(locale, 'adminWeb.sidebar.routes') },
        ]}
        actions={
          canRead && canManage ? (
            <Button variant="primary" onClick={openCreateModal}>
              {translate(locale, 'adminWeb.routes.addRoute')}
            </Button>
          ) : undefined
        }
      />

      {!canRead ? (
        <PermissionGateNotice requiredPermission="routes:read" />
      ) : (
        <>
          <div
            className="rounded-2xl border px-4 py-3 text-xs font-semibold"
            style={{
              backgroundColor: basytaColors.surface,
              borderColor: basytaColors.border,
              color: basytaColors.textMuted,
            }}
          >
            {translate(locale, 'adminWeb.routes.directionalRuleNote')}
          </div>

          {!canManage && (
            <div
              className="rounded-2xl border px-4 py-3 text-xs font-semibold"
              style={{
                backgroundColor: basytaColors.surface,
                borderColor: basytaColors.border,
                color: basytaColors.textMuted,
              }}
            >
              {translate(locale, 'adminWeb.routes.managePermissionMissing')}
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

          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="flex flex-wrap items-end gap-3">
              <FilterPills
                activeId={serviceFilter}
                onSelect={(id) => setServiceFilter(id as ServiceFilter)}
                items={[
                  { id: 'ALL', label: translate(locale, 'adminWeb.ui.all') },
                  { id: 'RIDE', label: translate(locale, 'services.ride') },
                  { id: 'DELIVERY', label: translate(locale, 'services.delivery') },
                  { id: 'RIDE_OR_DELIVERY', label: translate(locale, 'services.rideOrDelivery') },
                ]}
              />
              {canReadGeography && (
                <>
                  <SelectField
                    className="w-48"
                    label={translate(locale, 'adminWeb.routes.area')}
                    value={areaFilter}
                    onChange={(e) => {
                      setAreaFilter(e.target.value);
                      setZoneFilter('');
                    }}
                    options={[
                      { value: '', label: translate(locale, 'adminWeb.ui.all') },
                      ...(areasQuery.data ?? []).map((a) => ({
                        value: a.id,
                        label: locale === 'ar' ? a.nameAr : a.nameEn,
                      })),
                    ]}
                  />
                  <SelectField
                    className="w-48"
                    label={translate(locale, 'adminWeb.routes.originZone')}
                    value={zoneFilter}
                    onChange={(e) => setZoneFilter(e.target.value)}
                    options={[
                      { value: '', label: translate(locale, 'adminWeb.ui.all') },
                      ...(zonesQuery.data ?? [])
                        .filter((z) => !areaFilter || z.areaId === areaFilter)
                        .map((z) => ({
                          value: z.id,
                          label: locale === 'ar' ? z.nameAr : z.nameEn,
                        })),
                    ]}
                  />
                </>
              )}
            </div>
            <SearchInput
              className="w-full sm:w-72"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={translate(locale, 'adminWeb.routes.searchPlaceholder')}
            />
          </div>

          {routesQuery.isLoading ? (
            <LoadingSkeleton rows={6} />
          ) : routesQuery.isError ? (
            <ErrorState
              title={translate(locale, 'common.errorGeneric')}
              description={(routesQuery.error as Error).message}
              retryLabel={translate(locale, 'common.retry')}
              onRetry={() => routesQuery.refetch()}
            />
          ) : (
            <DataTable
              columns={columns}
              rows={filteredRoutes}
              rowKey={(row) => row.id}
              emptyState={<EmptyState title={translate(locale, 'adminWeb.routes.noRoutes')} />}
            />
          )}
        </>
      )}

      {/* Details Drawer */}
      <Drawer
        open={!!selectedRoute}
        onClose={() => setSelectedRoute(null)}
        title={translate(locale, 'adminWeb.routes.routeDetails')}
        closeLabel={translate(locale, 'adminWeb.ui.close')}
      >
        {selectedRoute && (
          <dl className="space-y-4 text-sm">
            <div>
              <dt className="text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                ID
              </dt>
              <dd className="mt-0.5 font-mono text-xs" style={{ color: basytaColors.navy }}>
                {selectedRoute.id}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                {translate(locale, 'adminWeb.routes.fareAmount')}
              </dt>
              <dd className="mt-0.5 font-extrabold" style={{ color: basytaColors.navy }}>
                {selectedRoute.fareAmount} {translate(locale, 'financial.currency')}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                {translate(locale, 'adminWeb.routes.descriptionAr')}
              </dt>
              <dd className="mt-0.5">{selectedRoute.descriptionAr || translate(locale, 'adminWeb.ui.notAvailable')}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                {translate(locale, 'adminWeb.routes.descriptionEn')}
              </dt>
              <dd className="mt-0.5">{selectedRoute.descriptionEn || translate(locale, 'adminWeb.ui.notAvailable')}</dd>
            </div>
            {selectedRoute.adminRouteGeometry && (
              <div>
                <dt className="text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                  {translate(locale, 'adminWeb.routes.routeGeometry')}
                </dt>
                <dd className="mt-1 rounded-xl border p-2 font-mono text-xs" dir="ltr" style={{ borderColor: basytaColors.border }}>
                  <pre className="overflow-x-auto">{JSON.stringify(selectedRoute.adminRouteGeometry, null, 2)}</pre>
                </dd>
              </div>
            )}
          </dl>
        )}
      </Drawer>

      {/* Create / Edit Route Modal */}
      <Modal
        open={routeModal.open}
        onClose={() => setRouteModal({ open: false, editing: null })}
        title={
          routeModal.editing
            ? translate(locale, 'adminWeb.routes.editRoute')
            : translate(locale, 'adminWeb.routes.addRoute')
        }
        closeLabel={translate(locale, 'adminWeb.ui.close')}
      >
        <div className="space-y-3 text-sm">
          {routeModal.editing ? (
            <p className="text-xs" style={{ color: basytaColors.textMuted }}>
              {translate(locale, 'adminWeb.routes.editImmutableHint')}
            </p>
          ) : canReadGeography ? (
            <>
              <SelectField
                label={translate(locale, 'adminWeb.routes.area')}
                value={formAreaId}
                onChange={(e) => {
                  const nextArea = e.target.value;
                  setFormAreaId(nextArea);
                  const z = (zonesQuery.data ?? []).find((item) => item.areaId === nextArea);
                  setFormOriginZoneId(z?.id ?? '');
                }}
                options={(areasQuery.data ?? []).map((a) => ({
                  value: a.id,
                  label: locale === 'ar' ? a.nameAr : a.nameEn,
                }))}
              />
              <SelectField
                label={translate(locale, 'adminWeb.routes.originZone')}
                value={formOriginZoneId}
                onChange={(e) => setFormOriginZoneId(e.target.value)}
                options={(zonesQuery.data ?? [])
                  .filter((z) => !formAreaId || z.areaId === formAreaId)
                  .map((z) => ({ value: z.id, label: locale === 'ar' ? z.nameAr : z.nameEn }))}
              />
              <SelectField
                label={translate(locale, 'adminWeb.routes.originPoint')}
                value={formOriginPointId}
                onChange={(e) => setFormOriginPointId(e.target.value)}
                options={[
                  { value: '', label: translate(locale, 'adminWeb.ui.notAvailable') },
                  ...(pointsQuery.data?.items ?? []).map((p) => ({
                    value: p.id,
                    label: locale === 'ar' ? p.nameAr : p.nameEn,
                  })),
                ]}
              />
              <SelectField
                label={translate(locale, 'adminWeb.routes.destinationPoint')}
                value={formDestPointId}
                onChange={(e) => setFormDestPointId(e.target.value)}
                options={(pointsQuery.data?.items ?? []).map((p) => ({
                  value: p.id,
                  label: locale === 'ar' ? p.nameAr : p.nameEn,
                }))}
              />
              <SelectField
                label={translate(locale, 'adminWeb.routes.serviceType')}
                value={formServiceType}
                onChange={(e) => setFormServiceType(e.target.value as OrderType)}
                options={[
                  { value: 'RIDE', label: translate(locale, 'services.ride') },
                  { value: 'DELIVERY', label: translate(locale, 'services.delivery') },
                  { value: 'RIDE_OR_DELIVERY', label: translate(locale, 'services.rideOrDelivery') },
                ]}
              />
            </>
          ) : (
            <>
              <p className="text-xs" style={{ color: basytaColors.textMuted }}>
                {translate(locale, 'adminWeb.routes.manualUuidHint')}
              </p>
              <input
                placeholder="areaId (UUID)"
                value={formAreaId}
                onChange={(e) => setFormAreaId(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border px-3 py-2 font-mono text-xs"
                style={{ borderColor: basytaColors.border }}
              />
              <input
                placeholder="originZoneId (UUID)"
                value={formOriginZoneId}
                onChange={(e) => setFormOriginZoneId(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border px-3 py-2 font-mono text-xs"
                style={{ borderColor: basytaColors.border }}
              />
              <input
                placeholder="destinationPointId (UUID)"
                value={formDestPointId}
                onChange={(e) => setFormDestPointId(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border px-3 py-2 font-mono text-xs"
                style={{ borderColor: basytaColors.border }}
              />
              <SelectField
                label={translate(locale, 'adminWeb.routes.serviceType')}
                value={formServiceType}
                onChange={(e) => setFormServiceType(e.target.value as OrderType)}
                options={[
                  { value: 'RIDE', label: translate(locale, 'services.ride') },
                  { value: 'DELIVERY', label: translate(locale, 'services.delivery') },
                  { value: 'RIDE_OR_DELIVERY', label: translate(locale, 'services.rideOrDelivery') },
                ]}
              />
            </>
          )}

          <label className="block">
            <span className="mb-1 block text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
              {translate(locale, 'adminWeb.routes.fareAmount')}
            </span>
            <input
              type="number"
              step="0.01"
              min="0.01"
              value={formFare}
              onChange={(e) => setFormFare(e.target.value)}
              className="min-h-[40px] w-full rounded-xl border px-3 py-2"
              style={{ borderColor: basytaColors.border }}
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                {translate(locale, 'adminWeb.routes.descriptionAr')}
              </span>
              <input
                value={formDescAr}
                onChange={(e) => setFormDescAr(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border px-3 py-2"
                style={{ borderColor: basytaColors.border }}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                {translate(locale, 'adminWeb.routes.descriptionEn')}
              </span>
              <input
                value={formDescEn}
                onChange={(e) => setFormDescEn(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border px-3 py-2"
                style={{ borderColor: basytaColors.border }}
              />
            </label>
          </div>
          <label className="block">
            <span className="mb-1 block text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
              {translate(locale, 'adminWeb.routes.routeGeometry')}
            </span>
            <textarea
              dir="ltr"
              rows={3}
              value={formGeometry}
              onChange={(e) => setFormGeometry(e.target.value)}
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
            <Button variant="secondary" onClick={() => setRouteModal({ open: false, editing: null })}>
              {translate(locale, 'adminWeb.ui.cancel')}
            </Button>
            <Button variant="primary" disabled={saveMutation.isPending} onClick={submitRoute}>
              {translate(locale, 'adminWeb.routes.save')}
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
