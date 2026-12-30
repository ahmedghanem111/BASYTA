import { adminColors as basytaColors } from '../../theme/colors';
import { translate } from '@basyta/localization';
import { useQuery } from '@tanstack/react-query';
import React from 'react';
import { Link } from 'react-router-dom';
import {
  DataTable,
  DataTableColumn,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  PageHeader,
  PermissionGateNotice,
  StatCard,
  StatusBadge,
} from '../../components/ui';
import { apiFetch } from '../../lib/apiClient';
import {
  AdminCaptainItem,
  AdminCustomerItem,
  AdminOrderSummary,
  AdminOrdersSearchResponse,
  FinancialOverviewResponse,
  PaginatedResponse,
  SettlementPeriodItem,
  hasTokenPermission,
} from '../../lib/adminTypes';
import { useAdminStore } from '../../store/useAdminStore';

interface DashboardOrderRow extends AdminOrderSummary {
  orderType: 'RIDE' | 'DELIVERY';
}

const TERMINAL_ORDER_STATUSES = new Set(['COMPLETED', 'CANCELLED', 'EXPIRED']);

function getOrderStatusTone(status: string) {
  if (status === 'IN_PROGRESS' || status === 'PICKED_UP' || status === 'ARRIVED') return 'turquoise';
  if (status === 'ACCEPTED' || status === 'ARRIVING') return 'green';
  if (status === 'CANCELLED' || status === 'EXPIRED') return 'coral';
  return 'golden';
}

export const AdminDashboardPage: React.FC = () => {
  const locale = useAdminStore((s) => s.locale);
  const accessToken = useAdminStore((s) => s.accessToken);
  const tokenPermissions = useAdminStore((s) => s.tokenPermissions);

  const canReadOrders = hasTokenPermission(accessToken, tokenPermissions, 'orders:read');
  const canReadCaptains = hasTokenPermission(accessToken, tokenPermissions, 'captains:read');
  const canReadCustomers = hasTokenPermission(accessToken, tokenPermissions, 'customers:read');
  const canReadFinancial = hasTokenPermission(accessToken, tokenPermissions, 'financial:overview:read');
  const canReadSettlements = hasTokenPermission(accessToken, tokenPermissions, 'financial:settlements:read');

  const ordersQuery = useQuery({
    queryKey: ['admin', 'dashboard', 'orders'],
    queryFn: () => apiFetch<AdminOrdersSearchResponse>('/admin/orders?page=1&limit=20'),
    enabled: canReadOrders,
    retry: false,
  });

  const captainsQuery = useQuery({
    queryKey: ['admin', 'dashboard', 'captains'],
    queryFn: () => apiFetch<PaginatedResponse<AdminCaptainItem>>('/admin/captains?page=1&limit=20'),
    enabled: canReadCaptains,
    retry: false,
  });

  const customersQuery = useQuery({
    queryKey: ['admin', 'dashboard', 'customers'],
    queryFn: () => apiFetch<PaginatedResponse<AdminCustomerItem>>('/admin/customers?page=1&limit=1'),
    enabled: canReadCustomers,
    retry: false,
  });

  const financialQuery = useQuery({
    queryKey: ['admin', 'dashboard', 'financial-overview'],
    queryFn: () => apiFetch<FinancialOverviewResponse>('/admin/financial/overview'),
    enabled: canReadFinancial,
    retry: false,
  });

  const settlementsQuery = useQuery({
    queryKey: ['admin', 'dashboard', 'settlements'],
    queryFn: () => apiFetch<PaginatedResponse<SettlementPeriodItem>>('/admin/settlements?page=1&limit=1'),
    enabled: canReadSettlements,
    retry: false,
  });

  const activeOrders: DashboardOrderRow[] = React.useMemo(() => {
    if (!ordersQuery.data) return [];
    const rides = ordersQuery.data.rides
      .filter((o) => !TERMINAL_ORDER_STATUSES.has(o.status))
      .map((o) => ({ ...o, orderType: 'RIDE' as const }));
    const deliveries = ordersQuery.data.deliveries
      .filter((o) => !TERMINAL_ORDER_STATUSES.has(o.status))
      .map((o) => ({ ...o, orderType: 'DELIVERY' as const }));
    return [...rides, ...deliveries].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  }, [ordersQuery.data]);

  const pendingCaptainsCount = React.useMemo(() => {
    if (!captainsQuery.data) return 0;
    return captainsQuery.data.items.filter((c) => c.approvalStatus === 'PENDING').length;
  }, [captainsQuery.data]);

  const orderColumns: Array<DataTableColumn<DashboardOrderRow>> = [
    {
      key: 'id',
      header: translate(locale, 'adminWeb.dashboard.orderId'),
      render: (row) => (
        <span className="font-bold" style={{ color: basytaColors.navy }}>
          #{row.orderNumber ?? row.id.slice(0, 8)}
        </span>
      ),
    },
    {
      key: 'type',
      header: translate(locale, 'adminWeb.dashboard.serviceType'),
      render: (row) => (
        <StatusBadge tone={row.orderType === 'RIDE' ? 'turquoise' : 'orange'}>
          {row.orderType === 'RIDE'
            ? translate(locale, 'services.ride')
            : translate(locale, 'services.delivery')}
        </StatusBadge>
      ),
    },
    {
      key: 'route',
      header: translate(locale, 'adminWeb.dashboard.routeOrArea'),
      render: (row) => (
        <span className="text-sm" style={{ color: basytaColors.textMuted }}>
          {row.pickupAddress || row.dropoffAddress
            ? `${row.pickupAddress ?? '—'} → ${row.dropoffAddress ?? '—'}`
            : translate(locale, 'adminWeb.ui.notAvailable')}
        </span>
      ),
    },
    {
      key: 'fare',
      header: translate(locale, 'adminWeb.dashboard.fare'),
      render: (row) => (
        <span className="font-bold" style={{ color: basytaColors.navy }}>
          {row.fareAmount} {translate(locale, 'financial.currency')}
        </span>
      ),
    },
    {
      key: 'status',
      header: translate(locale, 'adminWeb.ui.status'),
      render: (row) => (
        <StatusBadge tone={getOrderStatusTone(row.status)}>{row.status}</StatusBadge>
      ),
    },
  ];

  const anyPermissionMissing =
    !canReadOrders || !canReadCaptains || !canReadCustomers || !canReadFinancial || !canReadSettlements;

  return (
    <div className="space-y-6">
      <PageHeader
        title={translate(locale, 'adminWeb.dashboard.title')}
        subtitle={translate(locale, 'adminWeb.dashboard.subtitle')}
        breadcrumbs={[{ label: translate(locale, 'adminWeb.sidebar.dashboard') }]}
      />

      {anyPermissionMissing && (
        <div
          className="rounded-2xl border p-4 text-sm"
          style={{
            backgroundColor: basytaColors.surface,
            borderColor: basytaColors.border,
          }}
        >
          <p className="font-bold" style={{ color: basytaColors.navy }}>
            {translate(locale, 'adminWeb.dashboard.blockedPermissionsTitle')}
          </p>
          <p className="mt-1 text-xs" style={{ color: basytaColors.textMuted }}>
            {translate(locale, 'adminWeb.dashboard.blockedPermissionsBody')}
          </p>
          {!accessToken && (
            <div className="mt-3">
              <Link
                to="/finance"
                className="inline-flex min-h-[36px] items-center rounded-xl px-3.5 py-1.5 text-xs font-bold"
                style={{ backgroundColor: basytaColors.turquoise, color: basytaColors.navy }}
              >
                {translate(locale, 'adminWeb.ui.goToSignIn')}
              </Link>
            </div>
          )}
        </div>
      )}

      {/* Independent KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {/* 1. Active Orders KPI */}
        {!canReadOrders ? (
          <PermissionGateNotice requiredPermission="orders:read" compact />
        ) : ordersQuery.isLoading ? (
          <LoadingSkeleton rows={2} />
        ) : ordersQuery.isError ? (
          <ErrorState
            title={translate(locale, 'adminWeb.dashboard.activeOrdersKpi')}
            description={(ordersQuery.error as Error).message}
            retryLabel={translate(locale, 'common.retry')}
            onRetry={() => ordersQuery.refetch()}
          />
        ) : (
          <StatCard
            label={translate(locale, 'adminWeb.dashboard.activeOrdersKpi')}
            value={activeOrders.length}
            tone="turquoise"
            hint={`${translate(locale, 'adminWeb.dashboard.ridesCountLabel')}: ${ordersQuery.data?.rides.length ?? 0} · ${translate(locale, 'adminWeb.dashboard.deliveriesCountLabel')}: ${ordersQuery.data?.deliveries.length ?? 0}`}
          />
        )}

        {/* 2. Captains KPI */}
        {!canReadCaptains ? (
          <PermissionGateNotice requiredPermission="captains:read" compact />
        ) : captainsQuery.isLoading ? (
          <LoadingSkeleton rows={2} />
        ) : captainsQuery.isError ? (
          <ErrorState
            title={translate(locale, 'adminWeb.dashboard.captainsKpi')}
            description={(captainsQuery.error as Error).message}
            retryLabel={translate(locale, 'common.retry')}
            onRetry={() => captainsQuery.refetch()}
          />
        ) : (
          <StatCard
            label={translate(locale, 'adminWeb.dashboard.captainsKpi')}
            value={captainsQuery.data?.total ?? 0}
            tone="green"
            hint={`${translate(locale, 'adminWeb.dashboard.pendingCaptainsLabel')}: ${pendingCaptainsCount}`}
          />
        )}

        {/* 3. Customers KPI */}
        {!canReadCustomers ? (
          <PermissionGateNotice requiredPermission="customers:read" compact />
        ) : customersQuery.isLoading ? (
          <LoadingSkeleton rows={2} />
        ) : customersQuery.isError ? (
          <ErrorState
            title={translate(locale, 'adminWeb.dashboard.customersKpi')}
            description={(customersQuery.error as Error).message}
            retryLabel={translate(locale, 'common.retry')}
            onRetry={() => customersQuery.refetch()}
          />
        ) : (
          <StatCard
            label={translate(locale, 'adminWeb.dashboard.customersKpi')}
            value={customersQuery.data?.total ?? 0}
            tone="purple"
          />
        )}

        {/* 4. Platform Commissions KPI */}
        {!canReadFinancial ? (
          <PermissionGateNotice requiredPermission="financial:overview:read" compact />
        ) : financialQuery.isLoading ? (
          <LoadingSkeleton rows={2} />
        ) : financialQuery.isError ? (
          <ErrorState
            title={translate(locale, 'adminWeb.dashboard.commissionsKpi')}
            description={(financialQuery.error as Error).message}
            retryLabel={translate(locale, 'common.retry')}
            onRetry={() => financialQuery.refetch()}
          />
        ) : (
          <StatCard
            label={translate(locale, 'adminWeb.dashboard.commissionsKpi')}
            value={`${financialQuery.data?.totalPlatformCommissions ?? '0.00'} ${translate(locale, 'financial.currency')}`}
            tone="orange"
          />
        )}
      </div>

      {/* Main Content Grid */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        {/* Active Orders Table */}
        <div className="space-y-3 xl:col-span-2">
          <h3 className="text-[17px] font-bold" style={{ color: basytaColors.navy }}>
            {translate(locale, 'adminWeb.dashboard.activeOrdersTitle')}
          </h3>
          {!canReadOrders ? (
            <PermissionGateNotice requiredPermission="orders:read" />
          ) : ordersQuery.isLoading ? (
            <LoadingSkeleton rows={5} />
          ) : ordersQuery.isError ? (
            <ErrorState
              title={translate(locale, 'common.errorGeneric')}
              description={(ordersQuery.error as Error).message}
              retryLabel={translate(locale, 'common.retry')}
              onRetry={() => ordersQuery.refetch()}
            />
          ) : (
            <DataTable
              columns={orderColumns}
              rows={activeOrders}
              rowKey={(row) => `${row.orderType}-${row.id}`}
              emptyState={
                <EmptyState title={translate(locale, 'adminWeb.dashboard.noActiveOrders')} />
              }
            />
          )}
        </div>

        {/* Right/End Column: Needs Action + Weekly Settlement */}
        <div className="space-y-6">
          {/* Needs Action */}
          <section
            className="rounded-2xl border p-5 shadow-xs"
            style={{ backgroundColor: basytaColors.surface, borderColor: basytaColors.border }}
          >
            <h3 className="mb-3 text-[17px] font-bold" style={{ color: basytaColors.navy }}>
              {translate(locale, 'adminWeb.dashboard.needsActionTitle')}
            </h3>
            <div className="space-y-2.5 text-sm">
              {canReadCaptains ? (
                <div className="flex items-center justify-between gap-2">
                  <Link
                    to="/captains"
                    className="font-semibold hover:underline"
                    style={{ color: basytaColors.navy }}
                  >
                    {translate(locale, 'adminWeb.dashboard.pendingCaptainsItem')}
                  </Link>
                  <StatusBadge tone={pendingCaptainsCount > 0 ? 'golden' : 'neutral'}>
                    {captainsQuery.isLoading ? '...' : pendingCaptainsCount}
                  </StatusBadge>
                </div>
              ) : (
                <PermissionGateNotice requiredPermission="captains:read" compact />
              )}

              {canReadFinancial ? (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <Link
                      to="/finance"
                      className="font-semibold hover:underline"
                      style={{ color: basytaColors.navy }}
                    >
                      {translate(locale, 'adminWeb.dashboard.pendingPaymentsItem')}
                    </Link>
                    <StatusBadge
                      tone={(financialQuery.data?.pendingPaymentsCount ?? 0) > 0 ? 'orange' : 'neutral'}
                    >
                      {financialQuery.isLoading
                        ? '...'
                        : financialQuery.data?.pendingPaymentsCount ?? 0}
                    </StatusBadge>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <Link
                      to="/finance"
                      className="font-semibold hover:underline"
                      style={{ color: basytaColors.navy }}
                    >
                      {translate(locale, 'adminWeb.dashboard.openObjectionsItem')}
                    </Link>
                    <StatusBadge
                      tone={(financialQuery.data?.openObjectionsCount ?? 0) > 0 ? 'coral' : 'neutral'}
                    >
                      {financialQuery.isLoading
                        ? '...'
                        : financialQuery.data?.openObjectionsCount ?? 0}
                    </StatusBadge>
                  </div>
                </>
              ) : (
                <PermissionGateNotice requiredPermission="financial:overview:read" compact />
              )}
            </div>
          </section>

          {/* Weekly Settlement Summary */}
          <section
            className="rounded-2xl border p-5 shadow-xs"
            style={{ backgroundColor: basytaColors.surface, borderColor: basytaColors.border }}
          >
            <h3 className="mb-3 text-[17px] font-bold" style={{ color: basytaColors.navy }}>
              {translate(locale, 'adminWeb.dashboard.weeklySettlementTitle')}
            </h3>
            {!canReadSettlements ? (
              <PermissionGateNotice requiredPermission="financial:settlements:read" compact />
            ) : settlementsQuery.isLoading ? (
              <LoadingSkeleton rows={3} />
            ) : settlementsQuery.isError ? (
              <ErrorState
                title={translate(locale, 'common.errorGeneric')}
                description={(settlementsQuery.error as Error).message}
                retryLabel={translate(locale, 'common.retry')}
                onRetry={() => settlementsQuery.refetch()}
              />
            ) : settlementsQuery.data && settlementsQuery.data.items.length > 0 ? (
              <div className="space-y-3 text-sm">
                <div className="flex items-center justify-between">
                  <span style={{ color: basytaColors.textMuted }}>
                    {translate(locale, 'adminWeb.dashboard.settlementPeriod')}
                  </span>
                  <span className="font-bold" style={{ color: basytaColors.navy }}>
                    {settlementsQuery.data.items[0].periodKey}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span style={{ color: basytaColors.textMuted }}>
                    {translate(locale, 'adminWeb.dashboard.settlementStatus')}
                  </span>
                  <StatusBadge tone="golden">{settlementsQuery.data.items[0].status}</StatusBadge>
                </div>
                <div className="flex items-center justify-between">
                  <span style={{ color: basytaColors.textMuted }}>
                    {translate(locale, 'adminWeb.dashboard.settlementTotal')}
                  </span>
                  <span className="font-bold" style={{ color: basytaColors.navy }}>
                    {settlementsQuery.data.total}
                  </span>
                </div>
                <Link
                  to="/finance"
                  className="mt-2 inline-flex min-h-[40px] w-full items-center justify-center rounded-xl px-4 py-2 text-sm font-bold"
                  style={{ backgroundColor: basytaColors.turquoise, color: basytaColors.navy }}
                >
                  {translate(locale, 'adminWeb.dashboard.openSettlements')}
                </Link>
              </div>
            ) : (
              <EmptyState title={translate(locale, 'adminWeb.dashboard.noSettlements')} />
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
