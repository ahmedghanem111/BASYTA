import { adminColors as basytaColors } from '../../theme/colors';
import { translate } from '@basyta/localization';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useMemo, useState } from 'react';
import {
  BadgeTone,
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
  ActiveCaptainLocationItem,
  AdminOrderDetails,
  AdminOrderSummary,
  AdminOrdersSearchResponse,
  LocationFreshness,
  OrderLocationHistoryResponse,
  OrderType,
  PaginatedResponse,
  formatAdminDate,
  hasTokenPermission,
} from '../../lib/adminTypes';
import { useAdminStore } from '../../store/useAdminStore';

type TripsTab = 'ALL' | 'RIDE' | 'DELIVERY' | 'MONITORING';

const RIDE_STATUSES = [
  'REQUESTED',
  'SEARCHING_FOR_CAPTAIN',
  'ACCEPTED',
  'CAPTAIN_ARRIVING',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
  'EXPIRED',
] as const;

const DELIVERY_STATUSES = [
  'REQUESTED',
  'SEARCHING_FOR_CAPTAIN',
  'ACCEPTED',
  'CAPTAIN_GOING_TO_PICKUP',
  'PACKAGE_PICKED_UP',
  'IN_DELIVERY',
  'DELIVERED',
  'CANCELLED',
  'EXPIRED',
] as const;

const TERMINAL_RIDE_STATUSES = new Set(['COMPLETED', 'CANCELLED', 'EXPIRED']);
const TERMINAL_DELIVERY_STATUSES = new Set(['DELIVERED', 'CANCELLED', 'EXPIRED']);
const PAGE_LIMIT = 20;
const MONITORING_POLL_INTERVAL_MS = 15_000;

interface UnifiedOrderRow extends AdminOrderSummary {
  orderType: OrderType;
}

function isOrderTerminal(orderType: OrderType, status: string): boolean {
  return orderType === 'RIDE'
    ? TERMINAL_RIDE_STATUSES.has(status)
    : TERMINAL_DELIVERY_STATUSES.has(status);
}

function getOrderTone(orderType: OrderType, status: string): BadgeTone {
  if (status === 'COMPLETED' || status === 'DELIVERED') return 'green';
  if (status === 'CANCELLED' || status === 'EXPIRED') return 'coral';
  if (orderType === 'RIDE' && (status === 'IN_PROGRESS' || status === 'CAPTAIN_ARRIVING')) {
    return 'turquoise';
  }
  if (orderType === 'DELIVERY' && (status === 'IN_DELIVERY' || status === 'PACKAGE_PICKED_UP')) {
    return 'turquoise';
  }
  return 'golden';
}

function getFreshnessTone(freshness: LocationFreshness): BadgeTone {
  if (freshness === 'FRESH') return 'green';
  if (freshness === 'RECOVERED') return 'turquoise';
  return 'coral';
}

function generateCancelIdempotencyKey(orderType: OrderType, orderId: string): string {
  const suffix =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `admin_cancel_${orderType}_${orderId}_${suffix}`;
}

export const AdminTripsPage: React.FC = () => {
  const locale = useAdminStore((s) => s.locale);
  const accessToken = useAdminStore((s) => s.accessToken);
  const tokenPermissions = useAdminStore((s) => s.tokenPermissions);
  const queryClient = useQueryClient();

  const canReadOrders = hasTokenPermission(accessToken, tokenPermissions, 'orders:read');
  const canManageOrders = hasTokenPermission(accessToken, tokenPermissions, 'orders:manage');
  const canReadTracking = hasTokenPermission(
    accessToken,
    tokenPermissions,
    'monitoring:locations:read',
  );

  const [activeTab, setActiveTab] = useState<TripsTab>('ALL');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');

  const [detailsTarget, setDetailsTarget] = useState<{ orderType: OrderType; id: string } | null>(null);
  const [cancelTarget, setCancelTarget] = useState<{
    order: UnifiedOrderRow;
    idempotencyKey: string;
  } | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);

  const [historyTarget, setHistoryTarget] = useState<{
    orderType: OrderType;
    orderId: string;
  } | null>(null);

  const isOrdersTab = activeTab === 'ALL' || activeTab === 'RIDE' || activeTab === 'DELIVERY';

  const ordersQuery = useQuery({
    queryKey: ['admin', 'orders', activeTab, statusFilter, page],
    queryFn: () => {
      const params = new URLSearchParams({
        page: String(page),
        limit: String(PAGE_LIMIT),
      });
      if (activeTab === 'RIDE' || activeTab === 'DELIVERY') {
        params.set('orderType', activeTab);
        if (statusFilter) params.set('status', statusFilter);
      }
      return apiFetch<AdminOrdersSearchResponse>(`/admin/orders?${params.toString()}`);
    },
    enabled: canReadOrders && isOrdersTab,
    retry: false,
  });

  const orderDetailsQuery = useQuery({
    queryKey: ['admin', 'order-details', detailsTarget?.orderType, detailsTarget?.id],
    queryFn: () =>
      apiFetch<AdminOrderDetails>(
        `/admin/orders/${detailsTarget!.orderType}/${detailsTarget!.id}`,
      ),
    enabled: canReadOrders && !!detailsTarget,
    retry: false,
  });

  const activeLocationsQuery = useQuery({
    queryKey: ['admin', 'tracking', 'active-locations'],
    queryFn: () =>
      apiFetch<PaginatedResponse<ActiveCaptainLocationItem>>(
        '/admin/tracking/active-locations?page=1&limit=50',
      ),
    enabled: canReadTracking && activeTab === 'MONITORING',
    refetchInterval: canReadTracking && activeTab === 'MONITORING' ? MONITORING_POLL_INTERVAL_MS : false,
    refetchIntervalInBackground: false,
    retry: false,
  });

  const historyQuery = useQuery({
    queryKey: ['admin', 'tracking', 'history', historyTarget?.orderType, historyTarget?.orderId],
    queryFn: () =>
      apiFetch<OrderLocationHistoryResponse>(
        `/admin/tracking/orders/${historyTarget!.orderType}/${historyTarget!.orderId}/history?page=1&limit=50`,
      ),
    enabled: canReadTracking && !!historyTarget,
    retry: false,
  });

  const cancelMutation = useMutation({
    mutationFn: ({
      orderType,
      orderId,
      reason,
      idempotencyKey,
    }: {
      orderType: OrderType;
      orderId: string;
      reason: string;
      idempotencyKey: string;
    }) =>
      apiFetch(`/admin/orders/${orderType}/${orderId}/cancel`, {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({ reason }),
      }),
    onSuccess: () => {
      setFeedback({ kind: 'success', message: translate(locale, 'adminWeb.ui.actionSucceeded') });
      setCancelTarget(null);
      setCancelReason('');
      setCancelError(null);
      queryClient.invalidateQueries({ queryKey: ['admin', 'orders'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'order-details'] });
    },
    onError: (err: Error) => {
      setCancelError(`${translate(locale, 'adminWeb.trips.cancelUncertainError')} (${err.message})`);
    },
  });

  const unifiedOrders: UnifiedOrderRow[] = useMemo(() => {
    if (!ordersQuery.data) return [];
    const rides = ordersQuery.data.rides.map((r) => ({ ...r, orderType: 'RIDE' as const }));
    const deliveries = ordersQuery.data.deliveries.map((d) => ({
      ...d,
      orderType: 'DELIVERY' as const,
    }));
    const combined = [...rides, ...deliveries].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
    const term = search.trim().toLowerCase();
    if (!term) return combined;
    return combined.filter(
      (o) =>
        o.id.toLowerCase().includes(term) ||
        (o.orderNumber?.toLowerCase().includes(term) ?? false) ||
        o.status.toLowerCase().includes(term) ||
        (o.captainId?.toLowerCase().includes(term) ?? false),
    );
  }, [ordersQuery.data, search]);

  const hasNextOrdersPage = useMemo(() => {
    if (!ordersQuery.data) return false;
    return (
      ordersQuery.data.rides.length === PAGE_LIMIT ||
      ordersQuery.data.deliveries.length === PAGE_LIMIT
    );
  }, [ordersQuery.data]);

  const openCancelModal = (order: UnifiedOrderRow) => {
    setCancelReason('');
    setCancelError(null);
    setCancelTarget({
      order,
      idempotencyKey: generateCancelIdempotencyKey(order.orderType, order.id),
    });
  };

  const submitCancel = () => {
    if (!cancelTarget) return;
    const trimmed = cancelReason.trim();
    if (!trimmed) {
      setCancelError(translate(locale, 'adminWeb.trips.cancelReasonRequired'));
      return;
    }
    if (trimmed.length > 300) {
      setCancelError(translate(locale, 'adminWeb.trips.cancelReasonTooLong'));
      return;
    }
    setCancelError(null);
    cancelMutation.mutate({
      orderType: cancelTarget.order.orderType,
      orderId: cancelTarget.order.id,
      reason: trimmed,
      idempotencyKey: cancelTarget.idempotencyKey,
    });
  };

  const orderColumns: Array<DataTableColumn<UnifiedOrderRow>> = [
    {
      key: 'id',
      header: translate(locale, 'adminWeb.trips.orderId'),
      render: (row) => (
        <span className="font-bold" style={{ color: basytaColors.navy }}>
          #{row.orderNumber ?? row.id.slice(0, 8)}
        </span>
      ),
    },
    {
      key: 'type',
      header: translate(locale, 'adminWeb.trips.orderType'),
      render: (row) => (
        <StatusBadge tone={row.orderType === 'RIDE' ? 'turquoise' : 'orange'}>
          {row.orderType === 'RIDE'
            ? translate(locale, 'services.ride')
            : translate(locale, 'services.delivery')}
        </StatusBadge>
      ),
    },
    {
      key: 'status',
      header: translate(locale, 'adminWeb.ui.status'),
      render: (row) => (
        <StatusBadge tone={getOrderTone(row.orderType, row.status)}>{row.status}</StatusBadge>
      ),
    },
    {
      key: 'fare',
      header: translate(locale, 'adminWeb.trips.fare'),
      render: (row) => (
        <span className="font-extrabold" style={{ color: basytaColors.navy }}>
          {row.fareAmount} {translate(locale, 'financial.currency')}
        </span>
      ),
    },
    {
      key: 'createdAt',
      header: translate(locale, 'adminWeb.ui.createdAt'),
      render: (row) => formatAdminDate(row.createdAt, locale),
    },
    {
      key: 'actions',
      header: translate(locale, 'adminWeb.ui.actions'),
      render: (row) => (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setDetailsTarget({ orderType: row.orderType, id: row.id })}
          >
            {translate(locale, 'adminWeb.ui.viewDetails')}
          </Button>
          {canManageOrders && !isOrderTerminal(row.orderType, row.status) && (
            <Button variant="danger" size="sm" onClick={() => openCancelModal(row)}>
              {translate(locale, 'adminWeb.trips.adminCancel')}
            </Button>
          )}
        </div>
      ),
    },
  ];

  const locationColumns: Array<DataTableColumn<ActiveCaptainLocationItem>> = [
    {
      key: 'captain',
      header: translate(locale, 'adminWeb.trips.captainId'),
      render: (row) => <span className="font-mono text-xs">{row.captainId.slice(0, 8)}</span>,
    },
    {
      key: 'order',
      header: translate(locale, 'adminWeb.trips.orderId'),
      render: (row) => (
        <div className="flex items-center gap-2">
          <StatusBadge tone={row.orderType === 'RIDE' ? 'turquoise' : 'orange'}>
            {row.orderType}
          </StatusBadge>
          <span className="font-mono text-xs">{row.orderId.slice(0, 8)}</span>
        </div>
      ),
    },
    {
      key: 'freshness',
      header: translate(locale, 'adminWeb.trips.freshness'),
      render: (row) => <StatusBadge tone={getFreshnessTone(row.freshness)}>{row.freshness}</StatusBadge>,
    },
    {
      key: 'coords',
      header: translate(locale, 'adminWeb.trips.coordinates'),
      render: (row) => (
        <span className="font-mono text-xs" dir="ltr">
          {row.latitude.toFixed(5)}, {row.longitude.toFixed(5)}
        </span>
      ),
    },
    {
      key: 'accuracy',
      header: translate(locale, 'adminWeb.trips.accuracy'),
      render: (row) => (row.accuracyMeters !== null ? `${Math.round(row.accuracyMeters)}m` : '—'),
    },
    {
      key: 'receivedAt',
      header: translate(locale, 'adminWeb.trips.receivedAt'),
      render: (row) => formatAdminDate(row.receivedAt, locale),
    },
    {
      key: 'actions',
      header: translate(locale, 'adminWeb.ui.actions'),
      render: (row) => (
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setHistoryTarget({ orderType: row.orderType, orderId: row.orderId })}
        >
          {translate(locale, 'adminWeb.trips.viewGpsHistory')}
        </Button>
      ),
    },
  ];

  const statusOptions =
    activeTab === 'RIDE'
      ? [
          { value: '', label: translate(locale, 'adminWeb.ui.all') },
          ...RIDE_STATUSES.map((s) => ({ value: s, label: s })),
        ]
      : activeTab === 'DELIVERY'
        ? [
            { value: '', label: translate(locale, 'adminWeb.ui.all') },
            ...DELIVERY_STATUSES.map((s) => ({ value: s, label: s })),
          ]
        : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title={translate(locale, 'adminWeb.trips.title')}
        subtitle={translate(locale, 'adminWeb.trips.subtitle')}
        breadcrumbs={[
          { label: translate(locale, 'adminWeb.sidebar.dashboard'), to: '/' },
          { label: translate(locale, 'adminWeb.sidebar.trips') },
        ]}
      />

      <FilterPills
        activeId={activeTab}
        onSelect={(id) => {
          setActiveTab(id as TripsTab);
          setStatusFilter('');
          setPage(1);
        }}
        items={[
          { id: 'ALL', label: translate(locale, 'adminWeb.trips.tabAll') },
          { id: 'RIDE', label: translate(locale, 'adminWeb.trips.tabRides') },
          { id: 'DELIVERY', label: translate(locale, 'adminWeb.trips.tabDeliveries') },
          { id: 'MONITORING', label: translate(locale, 'adminWeb.trips.tabMonitoring') },
        ]}
      />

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

      {isOrdersTab &&
        (!canReadOrders ? (
          <PermissionGateNotice requiredPermission="orders:read" />
        ) : (
          <div className="space-y-4">
            {!canManageOrders && (
              <div
                className="rounded-2xl border px-4 py-3 text-xs font-semibold"
                style={{
                  backgroundColor: basytaColors.surface,
                  borderColor: basytaColors.border,
                  color: basytaColors.textMuted,
                }}
              >
                {translate(locale, 'adminWeb.trips.managePermissionMissing')}
              </div>
            )}

            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="flex flex-wrap items-end gap-3">
                {(activeTab === 'RIDE' || activeTab === 'DELIVERY') && (
                  <SelectField
                    className="w-64"
                    label={translate(locale, 'adminWeb.ui.status')}
                    value={statusFilter}
                    onChange={(e) => {
                      setStatusFilter(e.target.value);
                      setPage(1);
                    }}
                    options={statusOptions}
                  />
                )}
              </div>
              <div className="w-full sm:w-80">
                <SearchInput
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={translate(locale, 'adminWeb.trips.searchPlaceholder')}
                />
                <p className="mt-1 text-xs" style={{ color: basytaColors.textSecondary }}>
                  {translate(locale, 'adminWeb.trips.searchNote')}
                </p>
              </div>
            </div>

            {ordersQuery.isLoading ? (
              <LoadingSkeleton rows={6} />
            ) : ordersQuery.isError ? (
              <ErrorState
                title={translate(locale, 'common.errorGeneric')}
                description={(ordersQuery.error as Error).message}
                retryLabel={translate(locale, 'common.retry')}
                onRetry={() => ordersQuery.refetch()}
              />
            ) : (
              <>
                <DataTable
                  columns={orderColumns}
                  rows={unifiedOrders}
                  rowKey={(row) => `${row.orderType}-${row.id}`}
                  emptyState={<EmptyState title={translate(locale, 'adminWeb.trips.noOrders')} />}
                />
                <div
                  className="flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-sm"
                  style={{
                    backgroundColor: basytaColors.surface,
                    borderColor: basytaColors.border,
                    color: basytaColors.textSecondary,
                  }}
                >
                  <span>
                    {translate(locale, 'adminWeb.ui.pageOf')} {page}
                  </span>
                  <div className="flex gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      {translate(locale, 'adminWeb.ui.previous')}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!hasNextOrdersPage}
                      onClick={() => setPage((p) => p + 1)}
                    >
                      {translate(locale, 'adminWeb.ui.next')}
                    </Button>
                  </div>
                </div>
              </>
            )}
          </div>
        ))}

      {activeTab === 'MONITORING' &&
        (!canReadTracking ? (
          <PermissionGateNotice requiredPermission="monitoring:locations:read" />
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-[17px] font-bold" style={{ color: basytaColors.navy }}>
                  {translate(locale, 'adminWeb.trips.activeLocationsTitle')}
                </h3>
                <p className="text-xs" style={{ color: basytaColors.textMuted }}>
                  {translate(locale, 'adminWeb.trips.pollingActiveHint')}
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                disabled={activeLocationsQuery.isFetching}
                onClick={() => {
                  if (!activeLocationsQuery.isFetching) {
                    void activeLocationsQuery.refetch();
                  }
                }}
              >
                {translate(locale, 'adminWeb.trips.refreshNow')}
              </Button>
            </div>

            {activeLocationsQuery.isLoading ? (
              <LoadingSkeleton rows={5} />
            ) : activeLocationsQuery.isError ? (
              <ErrorState
                title={translate(locale, 'common.errorGeneric')}
                description={(activeLocationsQuery.error as Error).message}
                retryLabel={translate(locale, 'common.retry')}
                onRetry={() => activeLocationsQuery.refetch()}
              />
            ) : (
              <DataTable
                columns={locationColumns}
                rows={activeLocationsQuery.data?.items ?? []}
                rowKey={(row) => `${row.captainId}-${row.orderId}`}
                emptyState={<EmptyState title={translate(locale, 'adminWeb.trips.noActiveLocations')} />}
              />
            )}
          </div>
        ))}

      {/* Order Details & Status Timeline Drawer */}
      <Drawer
        open={!!detailsTarget}
        onClose={() => setDetailsTarget(null)}
        title={translate(locale, 'adminWeb.trips.detailsTitle')}
        closeLabel={translate(locale, 'adminWeb.ui.close')}
      >
        {orderDetailsQuery.isLoading ? (
          <LoadingSkeleton rows={5} />
        ) : orderDetailsQuery.isError ? (
          <ErrorState
            title={translate(locale, 'common.errorGeneric')}
            description={(orderDetailsQuery.error as Error).message}
            retryLabel={translate(locale, 'common.retry')}
            onRetry={() => orderDetailsQuery.refetch()}
          />
        ) : orderDetailsQuery.data ? (
          <div className="space-y-5 text-sm">
            <dl className="space-y-3">
              <div>
                <dt className="text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                  {translate(locale, 'adminWeb.trips.orderId')}
                </dt>
                <dd className="mt-0.5 font-mono text-xs" style={{ color: basytaColors.navy }}>
                  {orderDetailsQuery.data.id}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                  {translate(locale, 'adminWeb.ui.status')}
                </dt>
                <dd className="mt-1">
                  <StatusBadge
                    tone={getOrderTone(detailsTarget!.orderType, orderDetailsQuery.data.status)}
                  >
                    {orderDetailsQuery.data.status}
                  </StatusBadge>
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                  {translate(locale, 'adminWeb.trips.destination')}
                </dt>
                <dd className="mt-0.5 font-bold" style={{ color: basytaColors.navy }}>
                  {orderDetailsQuery.data.destinationPoint
                    ? locale === 'ar'
                      ? orderDetailsQuery.data.destinationPoint.nameAr
                      : orderDetailsQuery.data.destinationPoint.nameEn
                    : translate(locale, 'adminWeb.ui.notAvailable')}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                  {translate(locale, 'adminWeb.trips.fare')}
                </dt>
                <dd className="mt-0.5 font-extrabold" style={{ color: basytaColors.navy }}>
                  {orderDetailsQuery.data.fareAmount} {translate(locale, 'financial.currency')}
                </dd>
              </div>
            </dl>

            {orderDetailsQuery.data.cancellation && (
              <div
                className="rounded-xl border p-3"
                style={{
                  borderColor: basytaColors.coral,
                  backgroundColor: 'var(--basyta-error-soft)',
                }}
              >
                <p className="text-xs font-bold" style={{ color: basytaColors.coralDark }}>
                  {translate(locale, 'adminWeb.trips.cancellationDetails')}
                </p>
                <p className="mt-1 text-xs">
                  {translate(locale, 'adminWeb.trips.cancellationReason')}:{' '}
                  {orderDetailsQuery.data.cancellation.reason}
                </p>
              </div>
            )}

            <div className="border-t pt-4" style={{ borderColor: basytaColors.border }}>
              <h4 className="mb-3 font-bold" style={{ color: basytaColors.navy }}>
                {translate(locale, 'adminWeb.trips.statusHistory')}
              </h4>
              {orderDetailsQuery.data.statusHistory.length === 0 ? (
                <p className="text-xs" style={{ color: basytaColors.textMuted }}>
                  {translate(locale, 'adminWeb.trips.noStatusHistory')}
                </p>
              ) : (
                <ul className="space-y-2">
                  {orderDetailsQuery.data.statusHistory.map((item) => (
                    <li
                      key={item.id}
                      className="rounded-xl border p-2.5 text-xs"
                      style={{ borderColor: basytaColors.border }}
                    >
                      <div className="flex items-center justify-between gap-2 font-bold">
                        <span style={{ color: basytaColors.navy }}>
                          {item.fromStatus ? `${item.fromStatus} → ${item.toStatus}` : item.toStatus}
                        </span>
                        <span style={{ color: basytaColors.textSecondary }}>{item.actorRole}</span>
                      </div>
                      <p className="mt-1" style={{ color: basytaColors.textMuted }}>
                        {formatAdminDate(item.createdAt, locale)}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ) : null}
      </Drawer>

      {/* GPS History Drawer */}
      <Drawer
        open={!!historyTarget}
        onClose={() => setHistoryTarget(null)}
        title={translate(locale, 'adminWeb.trips.gpsHistoryTitle')}
        closeLabel={translate(locale, 'adminWeb.ui.close')}
      >
        {historyQuery.isLoading ? (
          <LoadingSkeleton rows={5} />
        ) : historyQuery.isError ? (
          <ErrorState
            title={translate(locale, 'common.errorGeneric')}
            description={(historyQuery.error as Error).message}
            retryLabel={translate(locale, 'common.retry')}
            onRetry={() => historyQuery.refetch()}
          />
        ) : historyQuery.data && historyQuery.data.items.length > 0 ? (
          <ul className="space-y-2 text-xs">
            {historyQuery.data.items.map((pt) => (
              <li
                key={pt.id}
                className="rounded-xl border p-3"
                style={{ borderColor: basytaColors.border }}
              >
                <div className="flex items-center justify-between font-bold" style={{ color: basytaColors.navy }}>
                  <span>
                    {translate(locale, 'adminWeb.trips.sequence')}: {pt.locationSequence}
                  </span>
                  <span dir="ltr">
                    {pt.latitude.toFixed(5)}, {pt.longitude.toFixed(5)}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap gap-3" style={{ color: basytaColors.textMuted }}>
                  <span>
                    {translate(locale, 'adminWeb.trips.accuracy')}:{' '}
                    {pt.accuracyMeters !== null ? `${Math.round(pt.accuracyMeters)}m` : '—'}
                  </span>
                  <span>
                    {translate(locale, 'adminWeb.trips.speed')}:{' '}
                    {pt.speedMps !== null ? `${pt.speedMps.toFixed(1)} m/s` : '—'}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title={translate(locale, 'adminWeb.trips.noGpsHistory')} />
        )}
      </Drawer>

      {/* Exceptional Admin Cancel Modal */}
      <Modal
        open={!!cancelTarget}
        onClose={() => {
          if (!cancelMutation.isPending) setCancelTarget(null);
        }}
        title={translate(locale, 'adminWeb.trips.cancelModalTitle')}
        closeLabel={translate(locale, 'adminWeb.ui.close')}
      >
        {cancelTarget && (
          <div className="space-y-4 text-sm">
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold" style={{ color: basytaColors.navy }}>
                {translate(locale, 'adminWeb.trips.cancelReasonLabel')}
              </span>
              <textarea
                id="admin-cancel-reason"
                rows={3}
                maxLength={350}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder={translate(locale, 'adminWeb.trips.cancelReasonPlaceholder')}
                className="w-full rounded-xl border p-3 text-sm"
                style={{ borderColor: basytaColors.border }}
              />
            </label>
            {cancelError && (
              <p className="text-xs font-semibold" style={{ color: basytaColors.coralDark }} role="alert">
                {cancelError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                disabled={cancelMutation.isPending}
                onClick={() => setCancelTarget(null)}
              >
                {translate(locale, 'adminWeb.ui.cancel')}
              </Button>
              <Button variant="danger" disabled={cancelMutation.isPending} onClick={submitCancel}>
                {cancelError
                  ? translate(locale, 'adminWeb.trips.retryCancel')
                  : translate(locale, 'adminWeb.ui.confirm')}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
