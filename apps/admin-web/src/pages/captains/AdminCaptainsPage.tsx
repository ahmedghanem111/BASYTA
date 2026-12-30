import { adminColors as basytaColors } from '../../theme/colors';
import { translate } from '@basyta/localization';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useEffect, useMemo, useState } from 'react';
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
  Pagination,
  PermissionGateNotice,
  SearchInput,
  StatusBadge,
} from '../../components/ui';
import { apiFetch } from '../../lib/apiClient';
import {
  AdminCaptainItem,
  CaptainApprovalStatus,
  PaginatedResponse,
  formatAdminDate,
  hasTokenPermission,
} from '../../lib/adminTypes';
import { useAdminStore } from '../../store/useAdminStore';

type CaptainFilter = 'ALL' | CaptainApprovalStatus;

function getApprovalTone(status: CaptainApprovalStatus): BadgeTone {
  switch (status) {
    case 'APPROVED':
      return 'green';
    case 'PENDING':
      return 'golden';
    case 'REJECTED':
      return 'coral';
    case 'SUSPENDED':
      return 'neutral';
  }
}

function getApprovalLabel(status: CaptainApprovalStatus, locale: 'ar' | 'en'): string {
  switch (status) {
    case 'APPROVED':
      return translate(locale, 'adminWeb.captains.filterApproved');
    case 'PENDING':
      return translate(locale, 'adminWeb.captains.filterPending');
    case 'REJECTED':
      return translate(locale, 'adminWeb.captains.filterRejected');
    case 'SUSPENDED':
      return translate(locale, 'adminWeb.captains.filterSuspended');
  }
}

function escapeCsvCell(value: string): string {
  const safe = value.replace(/"/g, '""');
  return `"${safe}"`;
}

export const AdminCaptainsPage: React.FC = () => {
  const locale = useAdminStore((s) => s.locale);
  const accessToken = useAdminStore((s) => s.accessToken);
  const tokenPermissions = useAdminStore((s) => s.tokenPermissions);
  const queryClient = useQueryClient();

  const canRead = hasTokenPermission(accessToken, tokenPermissions, 'captains:read');
  const canApprove = hasTokenPermission(accessToken, tokenPermissions, 'captains:approve');

  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<CaptainFilter>('ALL');
  const [selectedCaptain, setSelectedCaptain] = useState<AdminCaptainItem | null>(null);
  const [decisionTarget, setDecisionTarget] = useState<{
    captain: AdminCaptainItem;
    approvalStatus: Exclude<CaptainApprovalStatus, 'PENDING'>;
    isReactivate?: boolean;
  } | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const captainsQuery = useQuery({
    queryKey: ['admin', 'captains', page, search.trim()],
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page), limit: '20' });
      if (search.trim()) params.set('phone', search.trim());
      return apiFetch<PaginatedResponse<AdminCaptainItem>>(`/admin/captains?${params.toString()}`);
    },
    enabled: canRead,
    retry: false,
  });

  const decisionMutation = useMutation({
    mutationFn: ({
      id,
      approvalStatus,
      reason,
    }: {
      id: string;
      approvalStatus: Exclude<CaptainApprovalStatus, 'PENDING'>;
      reason?: string;
    }) =>
      apiFetch(`/admin/captains/${id}/decision`, {
        method: 'PATCH',
        body: JSON.stringify({
          approvalStatus,
          ...(reason ? { rejectionReason: reason } : {}),
        }),
      }),
    onSuccess: () => {
      setFeedback({ kind: 'success', message: translate(locale, 'adminWeb.ui.actionSucceeded') });
      setDecisionTarget(null);
      setRejectionReason('');
      setReasonError(null);
      setSelectedCaptain(null);
      queryClient.invalidateQueries({ queryKey: ['admin', 'captains'] });
    },
    onError: (err: Error) => {
      setFeedback({ kind: 'error', message: err.message });
    },
  });

  const filteredRows = useMemo(() => {
    const items = captainsQuery.data?.items ?? [];
    return items.filter((item) => {
      if (statusFilter !== 'ALL' && item.approvalStatus !== statusFilter) return false;
      return true;
    });
  }, [captainsQuery.data, statusFilter]);

  const handleExportCsv = () => {
    if (filteredRows.length === 0) return;
    const headers = ['userId', 'fullName', 'phone', 'vehicleType', 'plateNumber', 'approvalStatus'];
    const lines = [
      headers.join(','),
      ...filteredRows.map((c) =>
        [
          escapeCsvCell(c.userId),
          escapeCsvCell(c.fullName ?? ''),
          escapeCsvCell(c.user.phone),
          escapeCsvCell(c.vehicleType),
          escapeCsvCell(c.plateNumber ?? ''),
          escapeCsvCell(c.approvalStatus),
        ].join(','),
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `basyta-captains-page-${page}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const openDecisionModal = (
    captain: AdminCaptainItem,
    approvalStatus: Exclude<CaptainApprovalStatus, 'PENDING'>,
    isReactivate = false,
  ) => {
    setRejectionReason('');
    setReasonError(null);
    setDecisionTarget({ captain, approvalStatus, isReactivate });
  };

  const submitDecision = () => {
    if (!decisionTarget) return;
    if (decisionTarget.approvalStatus === 'REJECTED' && rejectionReason.trim().length === 0) {
      setReasonError(translate(locale, 'adminWeb.captains.rejectionReasonRequired'));
      return;
    }
    decisionMutation.mutate({
      id: decisionTarget.captain.userId,
      approvalStatus: decisionTarget.approvalStatus,
      reason: decisionTarget.approvalStatus === 'REJECTED' ? rejectionReason.trim() : undefined,
    });
  };

  const columns: Array<DataTableColumn<AdminCaptainItem>> = [
    {
      key: 'captain',
      header: translate(locale, 'adminWeb.captains.captain'),
      render: (row) => (
        <div>
          <p className="font-bold" style={{ color: basytaColors.navy }}>
            {row.fullName || translate(locale, 'adminWeb.ui.notAvailable')}
          </p>
          <p className="text-xs" dir="ltr" style={{ color: basytaColors.textMuted }}>
            {row.user.phone}
          </p>
        </div>
      ),
    },
    {
      key: 'vehicle',
      header: translate(locale, 'adminWeb.captains.vehicle'),
      render: (row) => (
        <span className="text-sm">
          {row.vehicleType} {row.plateNumber ? `· ${row.plateNumber}` : ''}
        </span>
      ),
    },
    {
      key: 'documents',
      header: translate(locale, 'adminWeb.captains.documents'),
      render: (row) => (
        <Button variant="secondary" size="sm" onClick={() => setSelectedCaptain(row)}>
          {translate(locale, 'adminWeb.captains.viewDocuments')} ({row.documents.length})
        </Button>
      ),
    },
    {
      key: 'approval',
      header: translate(locale, 'adminWeb.captains.approvalStatus'),
      render: (row) => (
        <StatusBadge tone={getApprovalTone(row.approvalStatus)}>
          {getApprovalLabel(row.approvalStatus, locale)}
        </StatusBadge>
      ),
    },
    {
      key: 'actions',
      header: translate(locale, 'adminWeb.ui.actions'),
      render: (row) => {
        if (!canApprove) {
          return (
            <span className="text-xs" style={{ color: basytaColors.textSecondary }}>
              {translate(locale, 'adminWeb.ui.notAvailable')}
            </span>
          );
        }
        return (
          <div className="flex flex-wrap items-center gap-2">
            {row.approvalStatus === 'PENDING' && (
              <>
                <Button variant="success" size="sm" onClick={() => openDecisionModal(row, 'APPROVED')}>
                  {translate(locale, 'adminWeb.captains.approve')}
                </Button>
                <Button variant="danger" size="sm" onClick={() => openDecisionModal(row, 'REJECTED')}>
                  {translate(locale, 'adminWeb.captains.reject')}
                </Button>
              </>
            )}
            {row.approvalStatus === 'APPROVED' && (
              <Button variant="secondary" size="sm" onClick={() => openDecisionModal(row, 'SUSPENDED')}>
                {translate(locale, 'adminWeb.captains.suspend')}
              </Button>
            )}
            {(row.approvalStatus === 'SUSPENDED' || row.approvalStatus === 'REJECTED') && (
              <Button
                variant="primary"
                size="sm"
                onClick={() => openDecisionModal(row, 'APPROVED', true)}
              >
                {translate(locale, 'adminWeb.captains.reactivate')}
              </Button>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={translate(locale, 'adminWeb.captains.title')}
        subtitle={translate(locale, 'adminWeb.captains.subtitle')}
        breadcrumbs={[
          { label: translate(locale, 'adminWeb.sidebar.dashboard'), to: '/' },
          { label: translate(locale, 'adminWeb.sidebar.captains') },
        ]}
        actions={
          canRead ? (
            <Button
              variant="secondary"
              disabled={filteredRows.length === 0}
              onClick={handleExportCsv}
            >
              {translate(locale, 'adminWeb.captains.exportCurrentPage')}
            </Button>
          ) : undefined
        }
      />

      {!canRead ? (
        <PermissionGateNotice requiredPermission="captains:read" />
      ) : (
        <>
          {!canApprove && (
            <div
              className="rounded-2xl border px-4 py-3 text-xs font-semibold"
              style={{
                backgroundColor: basytaColors.surface,
                borderColor: basytaColors.border,
                color: basytaColors.textMuted,
              }}
            >
              {translate(locale, 'adminWeb.captains.managePermissionMissing')}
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
              onSelect={(v) => setStatusFilter(v as CaptainFilter)}
              items={[
                { id: 'ALL', label: translate(locale, 'adminWeb.captains.filterAll') },
                { id: 'PENDING', label: translate(locale, 'adminWeb.captains.filterPending') },
                { id: 'APPROVED', label: translate(locale, 'adminWeb.captains.filterApproved') },
                { id: 'REJECTED', label: translate(locale, 'adminWeb.captains.filterRejected') },
                { id: 'SUSPENDED', label: translate(locale, 'adminWeb.captains.filterSuspended') },
              ]}
            />
            <SearchInput
              className="w-full sm:w-80"
              value={searchInput}
              inputMode="tel"
              onChange={(e) => {
                setSearchInput(e.target.value);
              }}
              placeholder={translate(locale, 'adminWeb.captains.searchPlaceholder')}
              aria-label={translate(locale, 'adminWeb.captains.searchPlaceholder')}
            />
          </div>

          {captainsQuery.isLoading ? (
            <LoadingSkeleton rows={6} />
          ) : captainsQuery.isError ? (
            <ErrorState
              title={translate(locale, 'common.errorGeneric')}
              description={(captainsQuery.error as Error).message}
              retryLabel={translate(locale, 'common.retry')}
              onRetry={() => captainsQuery.refetch()}
            />
          ) : (
            <>
              <DataTable
                columns={columns}
                rows={filteredRows}
                rowKey={(row) => row.userId}
                emptyState={<EmptyState title={translate(locale, 'adminWeb.captains.noCaptains')} />}
              />
              {captainsQuery.data && (
                <Pagination
                  page={captainsQuery.data.page}
                  limit={captainsQuery.data.limit}
                  total={captainsQuery.data.total}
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

      {/* Captain & Documents Drawer */}
      <Drawer
        open={!!selectedCaptain}
        onClose={() => setSelectedCaptain(null)}
        title={translate(locale, 'adminWeb.captains.detailsTitle')}
        closeLabel={translate(locale, 'adminWeb.ui.close')}
      >
        {selectedCaptain && (
          <div className="space-y-5 text-sm">
            <dl className="space-y-3">
              <div>
                <dt className="text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                  {translate(locale, 'adminWeb.captains.captainId')}
                </dt>
                <dd className="mt-0.5 font-mono text-xs" style={{ color: basytaColors.navy }}>
                  {selectedCaptain.userId}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                  {translate(locale, 'adminWeb.captains.captain')}
                </dt>
                <dd className="mt-0.5 font-bold" style={{ color: basytaColors.navy }}>
                  {selectedCaptain.fullName || translate(locale, 'adminWeb.ui.notAvailable')}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                  {translate(locale, 'adminWeb.captains.vehicle')} / {translate(locale, 'adminWeb.captains.plateNumber')}
                </dt>
                <dd className="mt-0.5">
                  {selectedCaptain.vehicleType} · {selectedCaptain.plateNumber || translate(locale, 'adminWeb.ui.notAvailable')}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                  {translate(locale, 'adminWeb.captains.availability')}
                </dt>
                <dd className="mt-0.5">{selectedCaptain.availability}</dd>
              </div>
              {selectedCaptain.rejectionReason && (
                <div>
                  <dt className="text-xs font-semibold" style={{ color: basytaColors.coralDark }}>
                    {translate(locale, 'adminWeb.captains.rejectionReasonLabel')}
                  </dt>
                  <dd className="mt-0.5">{selectedCaptain.rejectionReason}</dd>
                </div>
              )}
            </dl>

            <div className="border-t pt-4" style={{ borderColor: basytaColors.border }}>
              <h4 className="mb-3 font-bold" style={{ color: basytaColors.navy }}>
                {translate(locale, 'adminWeb.captains.documents')}
              </h4>
              {selectedCaptain.documents.length === 0 ? (
                <p className="text-xs" style={{ color: basytaColors.textMuted }}>
                  {translate(locale, 'adminWeb.captains.noDocuments')}
                </p>
              ) : (
                <ul className="space-y-2">
                  {selectedCaptain.documents.map((doc) => (
                    <li
                      key={doc.id}
                      className="rounded-xl border p-3"
                      style={{ borderColor: basytaColors.border }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold" style={{ color: basytaColors.navy }}>
                          {doc.documentType}
                        </span>
                        <StatusBadge tone="neutral">{doc.status}</StatusBadge>
                      </div>
                      <p className="mt-1 text-xs" style={{ color: basytaColors.textMuted }}>
                        {formatAdminDate(doc.createdAt, locale)}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </Drawer>

      {/* Decision Modal */}
      <Modal
        open={!!decisionTarget}
        onClose={() => setDecisionTarget(null)}
        title={
          decisionTarget?.approvalStatus === 'REJECTED'
            ? translate(locale, 'adminWeb.captains.confirmRejectTitle')
            : decisionTarget?.approvalStatus === 'SUSPENDED'
              ? translate(locale, 'adminWeb.captains.confirmSuspendTitle')
              : decisionTarget?.isReactivate
                ? translate(locale, 'adminWeb.captains.confirmReactivateTitle')
                : translate(locale, 'adminWeb.captains.confirmApproveTitle')
        }
        closeLabel={translate(locale, 'adminWeb.ui.close')}
      >
        {decisionTarget && (
          <div className="space-y-4">
            {decisionTarget.approvalStatus === 'REJECTED' ? (
              <div>
                <label
                  htmlFor="captain-rejection-reason"
                  className="mb-1.5 block text-xs font-bold"
                  style={{ color: basytaColors.navy }}
                >
                  {translate(locale, 'adminWeb.captains.rejectionReasonLabel')}
                </label>
                <textarea
                  id="captain-rejection-reason"
                  rows={3}
                  value={rejectionReason}
                  onChange={(e) => {
                    setRejectionReason(e.target.value);
                    if (reasonError) setReasonError(null);
                  }}
                  placeholder={translate(locale, 'adminWeb.captains.rejectionReasonPlaceholder')}
                  className="w-full rounded-xl border p-3 text-sm"
                  style={{ borderColor: basytaColors.border, color: basytaColors.textPrimary }}
                />
                {reasonError && (
                  <p className="mt-1 text-xs font-semibold" style={{ color: basytaColors.coralDark }}>
                    {reasonError}
                  </p>
                )}
              </div>
            ) : (
              <p className="text-sm" style={{ color: basytaColors.textMuted }}>
                {decisionTarget.approvalStatus === 'SUSPENDED'
                  ? translate(locale, 'adminWeb.captains.confirmSuspendBody')
                  : decisionTarget.isReactivate
                    ? translate(locale, 'adminWeb.captains.confirmReactivateBody')
                    : translate(locale, 'adminWeb.captains.confirmApproveBody')}
              </p>
            )}

            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setDecisionTarget(null)}>
                {translate(locale, 'adminWeb.ui.cancel')}
              </Button>
              <Button
                variant={decisionTarget.approvalStatus === 'REJECTED' ? 'danger' : 'primary'}
                disabled={decisionMutation.isPending}
                onClick={submitDecision}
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
