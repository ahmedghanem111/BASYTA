import { adminColors as basytaColors } from '../../theme/colors';
import { translate } from '@basyta/localization';
import { useQuery } from '@tanstack/react-query';
import React, { useMemo, useState } from 'react';
import {
  Button,
  DataTable,
  DataTableColumn,
  Drawer,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  PageHeader,
  Pagination,
  PermissionGateNotice,
  SearchInput,
  StatCard,
  StatusBadge,
} from '../../components/ui';
import { apiFetch } from '../../lib/apiClient';
import {
  AuditLogItem,
  FinancialReportsResponse,
  PaginatedResponse,
  formatAdminDate,
  hasTokenPermission,
} from '../../lib/adminTypes';
import { useAdminStore } from '../../store/useAdminStore';

export const AdminReportsPage: React.FC = () => {
  const locale = useAdminStore((s) => s.locale);
  const accessToken = useAdminStore((s) => s.accessToken);
  const tokenPermissions = useAdminStore((s) => s.tokenPermissions);

  const canReadFinancialReports = hasTokenPermission(
    accessToken,
    tokenPermissions,
    'financial:reports:read',
  );
  const canReadAuditLogs = hasTokenPermission(accessToken, tokenPermissions, 'audit:read');

  const [auditPage, setAuditPage] = useState(1);
  const [auditSearch, setAuditSearch] = useState('');
  const [selectedLog, setSelectedLog] = useState<AuditLogItem | null>(null);

  const reportsQuery = useQuery({
    queryKey: ['admin', 'financial', 'reports'],
    queryFn: () => apiFetch<FinancialReportsResponse>('/admin/financial/reports'),
    enabled: canReadFinancialReports,
    retry: false,
  });

  const auditQuery = useQuery({
    queryKey: ['admin', 'audit-logs', auditPage],
    queryFn: () =>
      apiFetch<PaginatedResponse<AuditLogItem>>(`/admin/audit-logs?page=${auditPage}&limit=20`),
    enabled: canReadAuditLogs,
    retry: false,
  });

  const filteredLogs = useMemo(() => {
    const items = auditQuery.data?.items ?? [];
    const term = auditSearch.trim().toLowerCase();
    if (!term) return items;
    return items.filter(
      (item) =>
        item.action.toLowerCase().includes(term) ||
        item.targetType.toLowerCase().includes(term) ||
        (item.targetId?.toLowerCase().includes(term) ?? false) ||
        item.actorRole.toLowerCase().includes(term),
    );
  }, [auditQuery.data, auditSearch]);

  const auditColumns: Array<DataTableColumn<AuditLogItem>> = [
    {
      key: 'action',
      header: translate(locale, 'adminWeb.reports.action'),
      render: (row) => (
        <span className="font-mono text-xs font-bold" style={{ color: basytaColors.navy }}>
          {row.action}
        </span>
      ),
    },
    {
      key: 'actorRole',
      header: translate(locale, 'adminWeb.reports.actorRole'),
      render: (row) => <StatusBadge tone="neutral">{row.actorRole}</StatusBadge>,
    },
    {
      key: 'target',
      header: translate(locale, 'adminWeb.reports.targetType'),
      render: (row) => (
        <span className="text-xs" style={{ color: basytaColors.textMuted }}>
          {row.targetType} {row.targetId ? `· ${row.targetId.slice(0, 8)}` : ''}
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
        <Button variant="secondary" size="sm" onClick={() => setSelectedLog(row)}>
          {translate(locale, 'adminWeb.ui.viewDetails')}
        </Button>
      ),
    },
  ];

  const currencyLabel = reportsQuery.data?.currency ?? translate(locale, 'financial.currency');

  return (
    <div className="space-y-8">
      <PageHeader
        title={translate(locale, 'adminWeb.reports.title')}
        subtitle={translate(locale, 'adminWeb.reports.subtitle')}
        breadcrumbs={[
          { label: translate(locale, 'adminWeb.sidebar.dashboard'), to: '/' },
          { label: translate(locale, 'adminWeb.sidebar.reports') },
        ]}
      />

      {/* Section 1: Financial Reports (Independent) */}
      <section className="space-y-4">
        <h3 className="text-[17px] font-bold" style={{ color: basytaColors.navy }}>
          {translate(locale, 'adminWeb.reports.financialSectionTitle')}
        </h3>
        {!canReadFinancialReports ? (
          <PermissionGateNotice requiredPermission="financial:reports:read" />
        ) : reportsQuery.isLoading ? (
          <LoadingSkeleton rows={4} />
        ) : reportsQuery.isError ? (
          <ErrorState
            title={translate(locale, 'common.errorGeneric')}
            description={(reportsQuery.error as Error).message}
            retryLabel={translate(locale, 'common.retry')}
            onRetry={() => reportsQuery.refetch()}
          />
        ) : reportsQuery.data ? (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Rides Summary */}
            <div
              className="space-y-4 rounded-2xl border p-5"
              style={{ backgroundColor: basytaColors.surface, borderColor: basytaColors.border }}
            >
              <h4 className="text-base font-extrabold" style={{ color: basytaColors.navy }}>
                {translate(locale, 'adminWeb.reports.ridesTitle')}
              </h4>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <StatCard
                  label={translate(locale, 'adminWeb.reports.ordersCount')}
                  value={reportsQuery.data.rides.count}
                  tone="turquoise"
                />
                <StatCard
                  label={translate(locale, 'adminWeb.reports.grossFares')}
                  value={`${reportsQuery.data.rides.grossFares} ${currencyLabel}`}
                  tone="navy"
                />
                <StatCard
                  label={translate(locale, 'adminWeb.reports.platformCommission')}
                  value={`${reportsQuery.data.rides.platformCommission} ${currencyLabel}`}
                  tone="orange"
                />
                <StatCard
                  label={translate(locale, 'adminWeb.reports.captainNet')}
                  value={`${reportsQuery.data.rides.captainNet} ${currencyLabel}`}
                  tone="green"
                />
              </div>
            </div>

            {/* Deliveries Summary */}
            <div
              className="space-y-4 rounded-2xl border p-5"
              style={{ backgroundColor: basytaColors.surface, borderColor: basytaColors.border }}
            >
              <h4 className="text-base font-extrabold" style={{ color: basytaColors.navy }}>
                {translate(locale, 'adminWeb.reports.deliveriesTitle')}
              </h4>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <StatCard
                  label={translate(locale, 'adminWeb.reports.ordersCount')}
                  value={reportsQuery.data.deliveries.count}
                  tone="orange"
                />
                <StatCard
                  label={translate(locale, 'adminWeb.reports.grossDeliveryFees')}
                  value={`${reportsQuery.data.deliveries.grossDeliveryFees} ${currencyLabel}`}
                  tone="navy"
                />
                <StatCard
                  label={translate(locale, 'adminWeb.reports.platformCommission')}
                  value={`${reportsQuery.data.deliveries.platformCommission} ${currencyLabel}`}
                  tone="purple"
                />
                <StatCard
                  label={translate(locale, 'adminWeb.reports.captainNet')}
                  value={`${reportsQuery.data.deliveries.captainNet} ${currencyLabel}`}
                  tone="green"
                />
              </div>
            </div>
          </div>
        ) : null}
      </section>

      {/* Section 2: System Audit Logs (Independent) */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h3 className="text-[17px] font-bold" style={{ color: basytaColors.navy }}>
            {translate(locale, 'adminWeb.reports.auditSectionTitle')}
          </h3>
          {canReadAuditLogs && (
            <div className="w-full sm:w-80">
              <SearchInput
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder={translate(locale, 'adminWeb.reports.searchAuditPlaceholder')}
              />
              <p className="mt-1 text-xs" style={{ color: basytaColors.textSecondary }}>
                {translate(locale, 'adminWeb.reports.searchAuditNote')}
              </p>
            </div>
          )}
        </div>

        {!canReadAuditLogs ? (
          <PermissionGateNotice requiredPermission="audit:read" />
        ) : auditQuery.isLoading ? (
          <LoadingSkeleton rows={6} />
        ) : auditQuery.isError ? (
          <ErrorState
            title={translate(locale, 'common.errorGeneric')}
            description={(auditQuery.error as Error).message}
            retryLabel={translate(locale, 'common.retry')}
            onRetry={() => auditQuery.refetch()}
          />
        ) : (
          <>
            <DataTable
              columns={auditColumns}
              rows={filteredLogs}
              rowKey={(row) => row.id}
              emptyState={<EmptyState title={translate(locale, 'adminWeb.reports.noAuditLogs')} />}
            />
            {auditQuery.data && (
              <Pagination
                page={auditQuery.data.page}
                limit={auditQuery.data.limit}
                total={auditQuery.data.total}
                onPageChange={setAuditPage}
                previousLabel={translate(locale, 'adminWeb.ui.previous')}
                nextLabel={translate(locale, 'adminWeb.ui.next')}
                pageLabel={translate(locale, 'adminWeb.ui.pageOf')}
              />
            )}
          </>
        )}
      </section>

      {/* Audit Log Details Drawer */}
      <Drawer
        open={!!selectedLog}
        onClose={() => setSelectedLog(null)}
        title={translate(locale, 'adminWeb.reports.auditDetailsTitle')}
        closeLabel={translate(locale, 'adminWeb.ui.close')}
      >
        {selectedLog && (
          <dl className="space-y-4 text-xs">
            <div>
              <dt className="font-semibold" style={{ color: basytaColors.textMuted }}>
                {translate(locale, 'adminWeb.reports.action')}
              </dt>
              <dd className="mt-0.5 font-mono font-bold" style={{ color: basytaColors.navy }}>
                {selectedLog.action}
              </dd>
            </div>
            <div>
              <dt className="font-semibold" style={{ color: basytaColors.textMuted }}>
                {translate(locale, 'adminWeb.reports.requestId')}
              </dt>
              <dd className="mt-0.5 font-mono">
                {selectedLog.requestId || translate(locale, 'adminWeb.ui.notAvailable')}
              </dd>
            </div>
            <div>
              <dt className="font-semibold" style={{ color: basytaColors.textMuted }}>
                {translate(locale, 'adminWeb.reports.ipAddress')}
              </dt>
              <dd className="mt-0.5 font-mono" dir="ltr">
                {selectedLog.ipAddress || translate(locale, 'adminWeb.ui.notAvailable')}
              </dd>
            </div>
            <div>
              <dt className="font-semibold" style={{ color: basytaColors.textMuted }}>
                {translate(locale, 'adminWeb.reports.beforeJson')}
              </dt>
              <dd className="mt-1 rounded-xl border p-2 font-mono" dir="ltr" style={{ borderColor: basytaColors.border }}>
                <pre className="overflow-x-auto">
                  {selectedLog.beforeJson ? JSON.stringify(selectedLog.beforeJson, null, 2) : 'null'}
                </pre>
              </dd>
            </div>
            <div>
              <dt className="font-semibold" style={{ color: basytaColors.textMuted }}>
                {translate(locale, 'adminWeb.reports.afterJson')}
              </dt>
              <dd className="mt-1 rounded-xl border p-2 font-mono" dir="ltr" style={{ borderColor: basytaColors.border }}>
                <pre className="overflow-x-auto">
                  {selectedLog.afterJson ? JSON.stringify(selectedLog.afterJson, null, 2) : 'null'}
                </pre>
              </dd>
            </div>
          </dl>
        )}
      </Drawer>
    </div>
  );
};
