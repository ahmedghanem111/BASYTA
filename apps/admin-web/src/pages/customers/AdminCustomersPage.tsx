import { adminColors as basytaColors } from '../../theme/colors';
import { translate } from '@basyta/localization';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useEffect, useMemo, useState } from 'react';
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
  Pagination,
  PermissionGateNotice,
  SearchInput,
  StatusBadge,
} from '../../components/ui';
import { apiFetch } from '../../lib/apiClient';
import {
  AdminCustomerItem,
  PaginatedResponse,
  UserStatus,
  formatAdminDate,
  hasTokenPermission,
} from '../../lib/adminTypes';
import { useAdminStore } from '../../store/useAdminStore';

type CustomerFilter = 'ALL' | UserStatus;

export const AdminCustomersPage: React.FC = () => {
  const locale = useAdminStore((s) => s.locale);
  const accessToken = useAdminStore((s) => s.accessToken);
  const tokenPermissions = useAdminStore((s) => s.tokenPermissions);
  const queryClient = useQueryClient();

  const canRead = hasTokenPermission(accessToken, tokenPermissions, 'customers:read');
  const canManage = hasTokenPermission(accessToken, tokenPermissions, 'customers:manage');

  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<CustomerFilter>('ALL');
  const [selectedCustomer, setSelectedCustomer] = useState<AdminCustomerItem | null>(null);
  const [pendingAction, setPendingAction] = useState<{
    customer: AdminCustomerItem;
    nextStatus: UserStatus;
  } | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const customersQuery = useQuery({
    queryKey: ['admin', 'customers', page, search.trim()],
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page), limit: '20' });
      if (search.trim()) params.set('phone', search.trim());
      return apiFetch<PaginatedResponse<AdminCustomerItem>>(`/admin/customers?${params.toString()}`);
    },
    enabled: canRead,
    retry: false,
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: UserStatus }) =>
      apiFetch(`/admin/customers/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      setFeedback({ kind: 'success', message: translate(locale, 'adminWeb.ui.actionSucceeded') });
      setPendingAction(null);
      setSelectedCustomer(null);
      queryClient.invalidateQueries({ queryKey: ['admin', 'customers'] });
    },
    onError: (err: Error) => {
      setFeedback({ kind: 'error', message: err.message });
    },
  });

  const filteredRows = useMemo(() => {
    const items = customersQuery.data?.items ?? [];
    return items.filter((item) => statusFilter === 'ALL' || item.status === statusFilter);
  }, [customersQuery.data, statusFilter]);

  const columns: Array<DataTableColumn<AdminCustomerItem>> = [
    {
      key: 'name',
      header: translate(locale, 'adminWeb.customers.name'),
      render: (row) => (
        <span className="font-bold" style={{ color: basytaColors.navy }}>
          {row.customerProfile?.fullName || translate(locale, 'adminWeb.customers.unnamed')}
        </span>
      ),
    },
    {
      key: 'phone',
      header: translate(locale, 'adminWeb.ui.phone'),
      render: (row) => <span dir="ltr">{row.phone}</span>,
    },
    {
      key: 'lang',
      header: translate(locale, 'adminWeb.ui.language'),
      render: (row) => row.preferredLang.toUpperCase(),
    },
    {
      key: 'status',
      header: translate(locale, 'adminWeb.ui.status'),
      render: (row) => (
        <StatusBadge tone={row.status === 'ACTIVE' ? 'green' : 'coral'}>
          {row.status === 'ACTIVE'
            ? translate(locale, 'adminWeb.customers.filterActive')
            : translate(locale, 'adminWeb.customers.filterSuspended')}
        </StatusBadge>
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
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => setSelectedCustomer(row)}>
            {translate(locale, 'adminWeb.ui.viewDetails')}
          </Button>
          {canManage &&
            (row.status === 'ACTIVE' ? (
              <Button
                variant="danger"
                size="sm"
                onClick={() => setPendingAction({ customer: row, nextStatus: 'SUSPENDED' })}
              >
                {translate(locale, 'adminWeb.customers.suspend')}
              </Button>
            ) : (
              <Button
                variant="primary"
                size="sm"
                onClick={() => setPendingAction({ customer: row, nextStatus: 'ACTIVE' })}
              >
                {translate(locale, 'adminWeb.customers.activate')}
              </Button>
            ))}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={translate(locale, 'adminWeb.customers.title')}
        subtitle={translate(locale, 'adminWeb.customers.subtitle')}
        breadcrumbs={[
          { label: translate(locale, 'adminWeb.sidebar.dashboard'), to: '/' },
          { label: translate(locale, 'adminWeb.sidebar.users') },
        ]}
      />

      {!canRead ? (
        <PermissionGateNotice requiredPermission="customers:read" />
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
              {translate(locale, 'adminWeb.customers.managePermissionMissing')}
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

          <div className="flex flex-wrap items-center justify-between gap-4">
            <FilterPills
              activeId={statusFilter}
              onSelect={(v) => setStatusFilter(v as CustomerFilter)}
              items={[
                { id: 'ALL', label: translate(locale, 'adminWeb.customers.filterAll') },
                { id: 'ACTIVE', label: translate(locale, 'adminWeb.customers.filterActive') },
                { id: 'SUSPENDED', label: translate(locale, 'adminWeb.customers.filterSuspended') },
              ]}
            />
            <SearchInput
              className="w-full sm:w-80"
              value={searchInput}
              inputMode="tel"
              onChange={(e) => {
                setSearchInput(e.target.value);
              }}
              placeholder={translate(locale, 'adminWeb.customers.searchPlaceholder')}
              aria-label={translate(locale, 'adminWeb.customers.searchPlaceholder')}
            />
          </div>

          {customersQuery.isLoading ? (
            <LoadingSkeleton rows={6} />
          ) : customersQuery.isError ? (
            <ErrorState
              title={translate(locale, 'common.errorGeneric')}
              description={(customersQuery.error as Error).message}
              retryLabel={translate(locale, 'common.retry')}
              onRetry={() => customersQuery.refetch()}
            />
          ) : (
            <>
              <DataTable
                columns={columns}
                rows={filteredRows}
                rowKey={(row) => row.id}
                emptyState={<EmptyState title={translate(locale, 'adminWeb.customers.noCustomers')} />}
              />
              {customersQuery.data && (
                <Pagination
                  page={customersQuery.data.page}
                  limit={customersQuery.data.limit}
                  total={customersQuery.data.total}
                  onPageChange={setPage}
                  previousLabel={translate(locale, 'adminWeb.ui.previous')}
                  nextLabel={translate(locale, 'adminWeb.ui.next')}
                  pageLabel={translate(locale, 'adminWeb.ui.pageOf')}
                />
              )}
            </>
          )}
        </>
      )}

      {/* Details Drawer */}
      <Drawer
        open={!!selectedCustomer}
        onClose={() => setSelectedCustomer(null)}
        title={translate(locale, 'adminWeb.customers.detailsTitle')}
        closeLabel={translate(locale, 'adminWeb.ui.close')}
      >
        {selectedCustomer && (
          <dl className="space-y-4 text-sm">
            <div>
              <dt className="text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                {translate(locale, 'adminWeb.customers.customerId')}
              </dt>
              <dd className="mt-0.5 font-mono text-xs" style={{ color: basytaColors.navy }}>
                {selectedCustomer.id}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                {translate(locale, 'adminWeb.customers.name')}
              </dt>
              <dd className="mt-0.5 font-bold" style={{ color: basytaColors.navy }}>
                {selectedCustomer.customerProfile?.fullName ||
                  translate(locale, 'adminWeb.customers.unnamed')}
              </dd>
            </div>
            <div
              className="border-b pb-3"
              style={{ borderColor: basytaColors.border, direction: 'rtl', textAlign: 'right' }}
            >
              <p className="mb-1 text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                {translate(locale, 'adminWeb.ui.phone')}
              </p>
              <p className="block text-right font-bold" style={{ color: basytaColors.textPrimary }}>
                {selectedCustomer.phone}
              </p>
            </div>
            <div>
              <dt className="text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                {translate(locale, 'adminWeb.customers.defaultNotes')}
              </dt>
              <dd className="mt-0.5" style={{ color: basytaColors.textPrimary }}>
                {selectedCustomer.customerProfile?.defaultNotes ||
                  translate(locale, 'adminWeb.ui.notAvailable')}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                {translate(locale, 'adminWeb.ui.createdAt')}
              </dt>
              <dd className="mt-0.5">{formatAdminDate(selectedCustomer.createdAt, locale)}</dd>
            </div>
          </dl>
        )}
      </Drawer>

      {/* Confirmation Modal */}
      <Modal
        open={!!pendingAction}
        onClose={() => setPendingAction(null)}
        title={
          pendingAction?.nextStatus === 'SUSPENDED'
            ? translate(locale, 'adminWeb.customers.confirmSuspendTitle')
            : translate(locale, 'adminWeb.customers.confirmActivateTitle')
        }
        closeLabel={translate(locale, 'adminWeb.ui.close')}
      >
        {pendingAction && (
          <div className="space-y-4">
            <p className="text-sm" style={{ color: basytaColors.textMuted }}>
              {pendingAction.nextStatus === 'SUSPENDED'
                ? translate(locale, 'adminWeb.customers.confirmSuspendBody')
                : translate(locale, 'adminWeb.customers.confirmActivateBody')}
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setPendingAction(null)}>
                {translate(locale, 'adminWeb.ui.cancel')}
              </Button>
              <Button
                variant={pendingAction.nextStatus === 'SUSPENDED' ? 'danger' : 'primary'}
                disabled={statusMutation.isPending}
                onClick={() =>
                  statusMutation.mutate({
                    id: pendingAction.customer.id,
                    status: pendingAction.nextStatus,
                  })
                }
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
