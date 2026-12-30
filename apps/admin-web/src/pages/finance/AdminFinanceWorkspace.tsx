import {
  adminColors as basytaColors,
  adminSemanticColors as basytaSemanticColors,
} from '../../theme/colors';
import { translate } from '@basyta/localization';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useState } from 'react';
import { PermissionGateNotice } from '../../components/ui';
import { apiFetch, scheduleProactiveRefresh } from '../../lib/apiClient';
import { hasTokenPermission } from '../../lib/adminTypes';
import { useAdminStore } from '../../store/useAdminStore';

type FinanceTab =
  | 'overview'
  | 'captains'
  | 'debts'
  | 'settlements'
  | 'payments'
  | 'cancellations'
  | 'ledger'
  | 'reports'
  | 'settings'
  | 'audit';

interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

interface OverviewData {
  currency: string;
  totalCaptainEntitlements: string;
  totalCaptainDirectCash: string;
  totalHeldByPlatform: string;
  totalCaptainDebt: string;
  totalConfirmedCaptainPayments: string;
  totalCustomerOutstandingDebt: string;
  totalPlatformCommissions: string;
  totalCancellationPlatformShare: string;
  completedCommissionedOrders: number;
  pendingPaymentsCount: number;
  openObjectionsCount: number;
}

const TABS: Array<{ id: FinanceTab; labelKey: string; requiredAnyPermissions: string[] }> = [
  { id: 'overview', labelKey: 'financial.overviewTitle', requiredAnyPermissions: ['financial:overview:read'] },
  { id: 'captains', labelKey: 'financial.captainAccounts', requiredAnyPermissions: ['financial:captain_accounts:read'] },
  { id: 'debts', labelKey: 'financial.customerDebts', requiredAnyPermissions: ['financial:customer_debts:read'] },
  {
    id: 'settlements',
    labelKey: 'financial.settlements',
    requiredAnyPermissions: ['financial:settlements:read', 'financial:objections:read'],
  },
  { id: 'payments', labelKey: 'financial.payments', requiredAnyPermissions: ['financial:payments:read'] },
  { id: 'cancellations', labelKey: 'financial.cancellationFees', requiredAnyPermissions: ['financial:overview:read'] },
  { id: 'ledger', labelKey: 'financial.ledger', requiredAnyPermissions: ['financial:ledger:read'] },
  { id: 'reports', labelKey: 'financial.reports', requiredAnyPermissions: ['financial:reports:read'] },
  { id: 'settings', labelKey: 'financial.settings', requiredAnyPermissions: ['financial:settings:read'] },
  { id: 'audit', labelKey: 'financial.auditHistory', requiredAnyPermissions: ['financial:ledger:read'] },
];

export const AdminFinanceWorkspace: React.FC = () => {
  const { locale, accessToken, tokenPermissions, sessionStatus, setAuthenticatedSession } =
    useAdminStore();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<FinanceTab>('overview');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  const canReadOverview = hasTokenPermission(accessToken, tokenPermissions, 'financial:overview:read');
  const canReadCaptainAccounts = hasTokenPermission(accessToken, tokenPermissions, 'financial:captain_accounts:read');
  const canReadCustomerDebts = hasTokenPermission(accessToken, tokenPermissions, 'financial:customer_debts:read');
  const canReadSettlements = hasTokenPermission(accessToken, tokenPermissions, 'financial:settlements:read');
  const canReviewSettlements = hasTokenPermission(accessToken, tokenPermissions, 'financial:settlements:review');
  const canApproveSettlements = hasTokenPermission(accessToken, tokenPermissions, 'financial:settlements:approve');
  const canReadObjections = hasTokenPermission(accessToken, tokenPermissions, 'financial:objections:read');
  const canResolveObjections = hasTokenPermission(accessToken, tokenPermissions, 'financial:objections:resolve');
  const canReadPayments = hasTokenPermission(accessToken, tokenPermissions, 'financial:payments:read');
  const canConfirmPayments = hasTokenPermission(accessToken, tokenPermissions, 'financial:payments:confirm');
  const canReadLedger = hasTokenPermission(accessToken, tokenPermissions, 'financial:ledger:read');
  const canCreateReversal = hasTokenPermission(accessToken, tokenPermissions, 'financial:reversals:create');
  const canReadReports = hasTokenPermission(accessToken, tokenPermissions, 'financial:reports:read');
  const canReadSettings = hasTokenPermission(accessToken, tokenPermissions, 'financial:settings:read');
  const canUpdateSettings = hasTokenPermission(accessToken, tokenPermissions, 'financial:settings:update');

  const visibleTabs = TABS.filter((tab) =>
    tab.requiredAnyPermissions.some((perm) => hasTokenPermission(accessToken, tokenPermissions, perm)),
  );
  const effectiveTab: FinanceTab | null = visibleTabs.some((t) => t.id === activeTab)
    ? activeTab
    : (visibleTabs[0]?.id ?? null);

  // Cash handover & Reversal inline form states
  const [handoverCaptainId, setHandoverCaptainId] = useState('');
  const [handoverAmount, setHandoverAmount] = useState('');
  const [reversalTxId, setReversalTxId] = useState('');
  const [reversalReason, setReversalReason] = useState('');

  const loginMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ accessToken: string; refreshToken: string; expiresInSeconds: number }>(
        '/auth/admin/login',
        {
          method: 'POST',
          body: JSON.stringify({ email: loginEmail, password: loginPassword }),
        },
      ),
    onSuccess: (data) => {
      const ok = setAuthenticatedSession({
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
      });
      if (ok) {
        scheduleProactiveRefresh(data.expiresInSeconds);
        setActionError(null);
        void queryClient.invalidateQueries({ queryKey: ['admin-finance'] });
      }
    },
    onError: (err: Error) => setActionError(err.message),
  });

  const overviewQuery = useQuery({
    queryKey: ['admin-finance', 'overview'],
    queryFn: () => apiFetch<OverviewData>('/admin/financial/overview'),
    enabled: canReadOverview && effectiveTab === 'overview',
  });

  const captainsQuery = useQuery({
    queryKey: ['admin-finance', 'captains', page],
    queryFn: () => apiFetch<PaginatedResponse<Record<string, unknown>>>(`/admin/financial/captain-accounts?page=${page}&limit=20`),
    enabled: canReadCaptainAccounts && effectiveTab === 'captains',
  });

  const debtsQuery = useQuery({
    queryKey: ['admin-finance', 'debts', page],
    queryFn: () => apiFetch<PaginatedResponse<Record<string, unknown>>>(`/admin/financial/customer-debts?page=${page}&limit=20`),
    enabled: canReadCustomerDebts && effectiveTab === 'debts',
  });

  const settlementsQuery = useQuery({
    queryKey: ['admin-finance', 'settlements', page],
    queryFn: () => apiFetch<PaginatedResponse<Record<string, unknown>>>(`/admin/settlements?page=${page}&limit=20`),
    enabled: canReadSettlements && effectiveTab === 'settlements',
  });

  const objectionsQuery = useQuery({
    queryKey: ['admin-finance', 'objections', page],
    queryFn: () => apiFetch<PaginatedResponse<Record<string, unknown>>>(`/admin/settlements/objections?page=${page}&limit=20`),
    enabled: canReadObjections && effectiveTab === 'settlements',
  });

  const paymentsQuery = useQuery({
    queryKey: ['admin-finance', 'payments', page],
    queryFn: () => apiFetch<PaginatedResponse<Record<string, unknown>>>(`/admin/payments?page=${page}&limit=20`),
    enabled: canReadPayments && effectiveTab === 'payments',
  });

  const cancellationsQuery = useQuery({
    queryKey: ['admin-finance', 'cancellations', page],
    queryFn: () => apiFetch<PaginatedResponse<Record<string, unknown>>>(`/admin/financial/cancellation-fees?page=${page}&limit=20`),
    enabled: canReadOverview && effectiveTab === 'cancellations',
  });

  const ledgerQuery = useQuery({
    queryKey: ['admin-finance', 'ledger', page],
    queryFn: () => apiFetch<PaginatedResponse<Record<string, unknown>>>(`/admin/financial/ledger?page=${page}&limit=20`),
    enabled: canReadLedger && effectiveTab === 'ledger',
  });

  const reportsQuery = useQuery({
    queryKey: ['admin-finance', 'reports'],
    queryFn: () => apiFetch<Record<string, Record<string, string | number>>>('/admin/financial/reports'),
    enabled: canReadReports && effectiveTab === 'reports',
  });

  const settingsQuery = useQuery({
    queryKey: ['admin-finance', 'settings'],
    queryFn: () => apiFetch<Array<{ key: string; valueJson: Record<string, unknown>; description: string }>>('/admin/financial/settings'),
    enabled: canReadSettings && effectiveTab === 'settings',
  });

  const auditQuery = useQuery({
    queryKey: ['admin-finance', 'audit', page],
    queryFn: () => apiFetch<PaginatedResponse<Record<string, unknown>>>(`/admin/financial/audit-logs?page=${page}&limit=20`),
    enabled: canReadLedger && effectiveTab === 'audit',
  });

  const actionMutation = useMutation({
    mutationFn: ({ path, method = 'POST', body }: { path: string; method?: string; body?: unknown }) =>
      apiFetch<unknown>(path, {
        method,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      }),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['admin-finance'] });
    },
    onError: (err: Error) => setActionError(err.message),
  });

  const currencyLabel = translate(locale, 'financial.currency');

  const filterRows = (rows: Array<Record<string, unknown>>) => {
    if (!search.trim()) return rows;
    const q = search.trim().toLowerCase();
    return rows.filter((row) => JSON.stringify(row).toLowerCase().includes(q));
  };

  if (sessionStatus === 'RESTORING') {
    return (
      <div
        className="mx-auto max-w-md rounded-xl p-6 text-sm shadow-sm"
        style={{ backgroundColor: basytaSemanticColors.cardSurface, color: basytaColors.navy }}
      >
        {translate(locale, 'adminWeb.auth.restoringSession')}
      </div>
    );
  }

  if (!accessToken) {
    return (
      <div
        className="mx-auto max-w-md rounded-xl p-6 shadow-sm"
        style={{ backgroundColor: basytaSemanticColors.cardSurface }}
      >
        <h2 className="mb-3 text-lg font-bold" style={{ color: basytaColors.navy }}>
          {translate(locale, 'adminWeb.sidebar.finance')}
        </h2>
        {actionError && (
          <div className="mb-3 rounded-lg p-2 text-sm text-white" style={{ backgroundColor: basytaColors.coral }}>
            {actionError}
          </div>
        )}
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            loginMutation.mutate();
          }}
        >
          <input
            type="email"
            required
            placeholder="admin@basyta.example"
            value={loginEmail}
            onChange={(e) => setLoginEmail(e.target.value)}
            className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
          />
          <input
            type="password"
            required
            placeholder="••••••••"
            value={loginPassword}
            onChange={(e) => setLoginPassword(e.target.value)}
            className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
          />
          <button
            type="submit"
            disabled={loginMutation.isPending}
            className="rounded-lg px-4 py-2 text-sm font-semibold"
            style={{
              backgroundColor: basytaSemanticColors.primaryButtonBg,
              color: basytaSemanticColors.primaryButtonText,
            }}
          >
            {loginMutation.isPending ? translate(locale, 'common.loading') : 'Sign In'}
          </button>
        </form>
      </div>
    );
  }

  if (visibleTabs.length === 0 || !effectiveTab) {
    return <PermissionGateNotice />;
  }

  return (
    <div className="flex flex-col gap-4">
      <div
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl p-4 shadow-sm"
        style={{ backgroundColor: basytaSemanticColors.cardSurface }}
      >
        <div className="flex flex-wrap gap-2">
          {visibleTabs.map((tab) => {
            const active = effectiveTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  setPage(1);
                }}
                className="rounded-lg px-3 py-1.5 text-xs font-semibold transition"
                style={{
                  backgroundColor: active ? basytaColors.turquoise : basytaColors.background,
                  color: basytaColors.navy,
                }}
              >
                {translate(locale, tab.labelKey)}
              </button>
            );
          })}
        </div>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="..."
          className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
        />
      </div>

      {actionError && (
        <div className="rounded-lg p-3 text-sm font-medium text-white" style={{ backgroundColor: basytaColors.coral }}>
          {actionError}
        </div>
      )}

      {effectiveTab === 'overview' && canReadOverview && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {overviewQuery.isLoading && <p>{translate(locale, 'common.loading')}</p>}
          {overviewQuery.data && (
            <>
              <MetricCard label={translate(locale, 'financial.economicEntitlements')} value={`${overviewQuery.data.totalCaptainEntitlements} ${currencyLabel}`} accent={basytaColors.green} />
              <MetricCard label={translate(locale, 'financial.directCashCollected')} value={`${overviewQuery.data.totalCaptainDirectCash} ${currencyLabel}`} accent={basytaColors.orange} />
              <MetricCard label={translate(locale, 'financial.heldByPlatform')} value={`${overviewQuery.data.totalHeldByPlatform} ${currencyLabel}`} accent={basytaColors.turquoise} />
              <MetricCard label={translate(locale, 'financial.platformDebt')} value={`${overviewQuery.data.totalCaptainDebt} ${currencyLabel}`} accent={basytaColors.coral} />
              <MetricCard label={translate(locale, 'financial.customerDebts')} value={`${overviewQuery.data.totalCustomerOutstandingDebt} ${currencyLabel}`} accent={basytaColors.purple} />
              <MetricCard label={translate(locale, 'financial.reports')} value={`${overviewQuery.data.totalPlatformCommissions} ${currencyLabel}`} accent={basytaColors.navy} />
            </>
          )}
        </div>
      )}

      {effectiveTab === 'captains' && canReadCaptainAccounts && (
        <DataPanel
          loading={captainsQuery.isLoading}
          error={captainsQuery.isError}
          emptyText={translate(locale, 'financial.noRecords')}
          rows={filterRows(captainsQuery.data?.items ?? [])}
          page={page}
          onPageChange={setPage}
        />
      )}

      {effectiveTab === 'debts' && canReadCustomerDebts && (
        <DataPanel
          loading={debtsQuery.isLoading}
          error={debtsQuery.isError}
          emptyText={translate(locale, 'financial.noRecords')}
          rows={filterRows(debtsQuery.data?.items ?? [])}
          page={page}
          onPageChange={setPage}
        />
      )}

      {effectiveTab === 'cancellations' && canReadOverview && (
        <div
          className="rounded-xl p-4 shadow-sm"
          style={{ backgroundColor: basytaSemanticColors.cardSurface }}
        >
          <div className="flex flex-col gap-2">
            {filterRows(cancellationsQuery.data?.items ?? []).map((item) => (
              <div key={String(item.id)} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 py-2 text-xs">
                <div>
                  <span className="font-bold">{String(item.orderType)}</span> — {String(item.feeAmount)} {currencyLabel} ({String(item.status)})
                </div>
                {canConfirmPayments && item.status === 'ASSESSED' && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!window.confirm(translate(locale, 'financial.confirmPayment'))) return;
                      actionMutation.mutate({
                        path: `/admin/financial/cancellation-fees/${String(item.id)}/collect`,
                        body: { method: 'CASH_HANDOVER', idempotencyKey: `collect-${String(item.id)}-${Date.now()}` },
                      });
                    }}
                    className="rounded px-2.5 py-1 font-semibold"
                    style={{ backgroundColor: basytaColors.green, color: basytaColors.navy }}
                  >
                    {translate(locale, 'financial.confirmPayment')}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {effectiveTab === 'payments' && canReadPayments && (
        <div className="flex flex-col gap-4">
          {canConfirmPayments && (
            <div className="rounded-xl p-4 shadow-sm" style={{ backgroundColor: basytaSemanticColors.cardSurface }}>
              <h3 className="mb-2 text-sm font-bold" style={{ color: basytaColors.navy }}>
                {translate(locale, 'financial.cashHandover')}
              </h3>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  placeholder="Captain UUID"
                  value={handoverCaptainId}
                  onChange={(e) => setHandoverCaptainId(e.target.value)}
                  className="rounded border border-slate-200 px-2 py-1 text-xs"
                />
                <input
                  type="text"
                  placeholder="100.00"
                  value={handoverAmount}
                  onChange={(e) => setHandoverAmount(e.target.value)}
                  className="rounded border border-slate-200 px-2 py-1 text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!handoverCaptainId || !handoverAmount) return;
                    if (!window.confirm(translate(locale, 'financial.confirmPayment'))) return;
                    actionMutation.mutate({
                      path: '/admin/payments/cash-handover',
                      body: {
                        captainId: handoverCaptainId,
                        amount: handoverAmount,
                        idempotencyKey: `cash-${handoverCaptainId}-${Date.now()}`,
                      },
                    });
                  }}
                  className="rounded px-3 py-1 text-xs font-semibold"
                  style={{ backgroundColor: basytaColors.turquoise, color: basytaColors.navy }}
                >
                  {translate(locale, 'financial.confirmPayment')}
                </button>
              </div>
            </div>
          )}

          <div className="rounded-xl p-4 shadow-sm" style={{ backgroundColor: basytaSemanticColors.cardSurface }}>
            {filterRows(paymentsQuery.data?.items ?? []).map((p) => (
              <div key={String(p.id)} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 py-2 text-xs">
                <div>
                  <span className="font-bold">{String(p.paymentNumber)}</span> — {String(p.amount)} {currencyLabel} ({String(p.method)} / {String(p.status)})
                </div>
                {canConfirmPayments && p.status === 'PENDING' && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (!window.confirm(translate(locale, 'financial.confirmPayment'))) return;
                        actionMutation.mutate({
                          path: `/admin/payments/${String(p.id)}/confirm`,
                          body: { idempotencyKey: `confirm-${String(p.id)}` },
                        });
                      }}
                      className="rounded px-2.5 py-1 font-semibold"
                      style={{ backgroundColor: basytaColors.green, color: basytaColors.navy }}
                    >
                      {translate(locale, 'financial.confirmPayment')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const reason = window.prompt(translate(locale, 'financial.rejectPayment'));
                        if (!reason) return;
                        actionMutation.mutate({
                          path: `/admin/payments/${String(p.id)}/reject`,
                          body: { reason },
                        });
                      }}
                      className="rounded px-2.5 py-1 font-semibold text-white"
                      style={{ backgroundColor: basytaColors.coral }}
                    >
                      {translate(locale, 'financial.rejectPayment')}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {effectiveTab === 'settlements' && (canReadSettlements || canReadObjections) && (
        <div className="flex flex-col gap-4">
          {canReviewSettlements && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => actionMutation.mutate({ path: '/admin/settlements/generate' })}
                className="rounded-lg px-4 py-2 text-xs font-semibold"
                style={{ backgroundColor: basytaColors.turquoise, color: basytaColors.navy }}
              >
                {translate(locale, 'financial.settlements')} +
              </button>
            </div>
          )}
          {canReadSettlements && (
            <div className="rounded-xl p-4 shadow-sm" style={{ backgroundColor: basytaSemanticColors.cardSurface }}>
              {filterRows(settlementsQuery.data?.items ?? []).map((s) => (
                <div key={String(s.id)} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 py-2 text-xs">
                  <div>
                    <span className="font-bold">{String(s.periodKey)}</span> — Debt: {String(s.outstandingDebt)} {currencyLabel} ({String(s.status)})
                  </div>
                  {canApproveSettlements && (
                    <div className="flex gap-2">
                      {(s.status === 'GENERATED' || s.status === 'UNDER_REVIEW') && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!window.confirm(translate(locale, 'financial.approveSettlement'))) return;
                            actionMutation.mutate({ path: `/admin/settlements/${String(s.id)}/approve`, body: {} });
                          }}
                          className="rounded px-2.5 py-1 font-semibold"
                          style={{ backgroundColor: basytaColors.green, color: basytaColors.navy }}
                        >
                          {translate(locale, 'financial.approveSettlement')}
                        </button>
                      )}
                      {s.status === 'APPROVED' && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!window.confirm(translate(locale, 'financial.closeSettlement'))) return;
                            actionMutation.mutate({ path: `/admin/settlements/${String(s.id)}/close` });
                          }}
                          className="rounded px-2.5 py-1 font-semibold"
                          style={{ backgroundColor: basytaColors.orange, color: basytaColors.navy }}
                        >
                          {translate(locale, 'financial.closeSettlement')}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {canReadObjections && (
            <div className="rounded-xl p-4 shadow-sm" style={{ backgroundColor: basytaSemanticColors.cardSurface }}>
              <h3 className="mb-2 text-sm font-bold" style={{ color: basytaColors.navy }}>
                {translate(locale, 'financial.objectionReason')}
              </h3>
              {filterRows(objectionsQuery.data?.items ?? []).map((o) => (
                <div key={String(o.id)} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 py-2 text-xs">
                  <div>{String(o.reason)} — ({String(o.status)})</div>
                  {canResolveObjections && (o.status === 'SUBMITTED' || o.status === 'UNDER_REVIEW') && (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const decisionReason = window.prompt('Decision reason');
                          if (!decisionReason) return;
                          const adj = window.prompt('Adjustment EGP (optional)', '0.00');
                          actionMutation.mutate({
                            path: `/admin/settlements/objections/${String(o.id)}/resolve`,
                            body: {
                              decision: 'ACCEPTED',
                              decisionReason,
                              adjustmentAmount: adj && Number(adj) > 0 ? adj : undefined,
                              idempotencyKey: `obj-acc-${String(o.id)}`,
                            },
                          });
                        }}
                        className="rounded px-2 py-1 font-semibold"
                        style={{ backgroundColor: basytaColors.green, color: basytaColors.navy }}
                      >
                        Accept
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const decisionReason = window.prompt('Rejection reason');
                          if (!decisionReason) return;
                          actionMutation.mutate({
                            path: `/admin/settlements/objections/${String(o.id)}/resolve`,
                            body: {
                              decision: 'REJECTED',
                              decisionReason,
                              idempotencyKey: `obj-rej-${String(o.id)}`,
                            },
                          });
                        }}
                        className="rounded px-2 py-1 font-semibold text-white"
                        style={{ backgroundColor: basytaColors.coral }}
                      >
                        Reject
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {effectiveTab === 'ledger' && canReadLedger && (
        <div className="flex flex-col gap-4">
          {canCreateReversal && (
            <div className="rounded-xl p-4 shadow-sm" style={{ backgroundColor: basytaSemanticColors.cardSurface }}>
              <h3 className="mb-2 text-sm font-bold" style={{ color: basytaColors.navy }}>
                {translate(locale, 'financial.reverseEntry')}
              </h3>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  placeholder="Transaction UUID"
                  value={reversalTxId}
                  onChange={(e) => setReversalTxId(e.target.value)}
                  className="rounded border border-slate-200 px-2 py-1 text-xs"
                />
                <input
                  type="text"
                  placeholder="Mandatory reason"
                  value={reversalReason}
                  onChange={(e) => setReversalReason(e.target.value)}
                  className="rounded border border-slate-200 px-2 py-1 text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!reversalTxId || !reversalReason) return;
                    if (!window.confirm(translate(locale, 'financial.reverseEntry'))) return;
                    actionMutation.mutate({
                      path: '/admin/financial/reversals',
                      body: {
                        transactionId: reversalTxId,
                        reason: reversalReason,
                        idempotencyKey: `rev-${reversalTxId}-${Date.now()}`,
                      },
                    });
                  }}
                  className="rounded px-3 py-1 text-xs font-semibold text-white"
                  style={{ backgroundColor: basytaColors.coral }}
                >
                  {translate(locale, 'financial.reverseEntry')}
                </button>
              </div>
            </div>
          )}

          <DataPanel
            loading={ledgerQuery.isLoading}
            error={ledgerQuery.isError}
            emptyText={translate(locale, 'financial.noRecords')}
            rows={filterRows(ledgerQuery.data?.items ?? [])}
            page={page}
            onPageChange={setPage}
          />
        </div>
      )}

      {effectiveTab === 'reports' && canReadReports && (
        <div className="rounded-xl p-4 shadow-sm" style={{ backgroundColor: basytaSemanticColors.cardSurface }}>
          <pre className="overflow-auto text-xs">{JSON.stringify(reportsQuery.data ?? {}, null, 2)}</pre>
        </div>
      )}

      {effectiveTab === 'settings' && canReadSettings && (
        <div className="rounded-xl p-4 shadow-sm" style={{ backgroundColor: basytaSemanticColors.cardSurface }}>
          {(settingsQuery.data ?? []).map((s) => (
            <div key={s.key} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 py-2 text-xs">
              <div>
                <div className="font-bold">{s.key}</div>
                <div style={{ color: basytaColors.textSecondary }}>{s.description}</div>
              </div>
              <div className="flex items-center gap-2">
                <code>{JSON.stringify(s.valueJson)}</code>
                {canUpdateSettings && (
                  <button
                    type="button"
                    onClick={() => {
                      const isRate = s.key.includes('rate');
                      const input = window.prompt(`New ${isRate ? 'ratePercent' : 'amount'} for ${s.key}`);
                      if (input === null) return;
                      const num = Number(input);
                      if (Number.isNaN(num)) return;
                      actionMutation.mutate({
                        path: `/admin/financial/settings/${s.key}`,
                        method: 'PATCH',
                        body: isRate ? { ratePercent: num } : { amount: num },
                      });
                    }}
                    className="rounded px-2.5 py-1 font-semibold"
                    style={{ backgroundColor: basytaColors.turquoise, color: basytaColors.navy }}
                  >
                    Edit
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {effectiveTab === 'audit' && canReadLedger && (
        <DataPanel
          loading={auditQuery.isLoading}
          error={auditQuery.isError}
          emptyText={translate(locale, 'financial.noRecords')}
          rows={filterRows(auditQuery.data?.items ?? [])}
          page={page}
          onPageChange={setPage}
        />
      )}
    </div>
  );
};

const MetricCard: React.FC<{ label: string; value: string; accent: string }> = ({ label, value, accent }) => (
  <div
    className="rounded-xl border-s-4 p-4 shadow-sm"
    style={{ backgroundColor: basytaSemanticColors.cardSurface, borderColor: accent }}
  >
    <div className="text-xs font-medium" style={{ color: basytaColors.textSecondary }}>{label}</div>
    <div className="mt-1 text-lg font-bold" style={{ color: basytaColors.navy }}>{value}</div>
  </div>
);

const DataPanel: React.FC<{
  loading: boolean;
  error: boolean;
  emptyText: string;
  rows: Array<Record<string, unknown>>;
  page: number;
  onPageChange: (next: number) => void;
}> = ({ loading, error, emptyText, rows, page, onPageChange }) => {
  if (loading) return <div className="rounded-xl p-4 text-sm" style={{ backgroundColor: basytaSemanticColors.cardSurface }}>...</div>;
  if (error) return <div className="rounded-xl p-4 text-sm text-white" style={{ backgroundColor: basytaColors.coral }}>Error loading records</div>;
  if (rows.length === 0) return <div className="rounded-xl p-4 text-sm" style={{ backgroundColor: basytaSemanticColors.cardSurface }}>{emptyText}</div>;

  return (
    <div className="rounded-xl p-4 shadow-sm" style={{ backgroundColor: basytaSemanticColors.cardSurface }}>
      <div className="flex flex-col gap-2">
        {rows.map((row, idx) => (
          <pre key={String(row.id ?? idx)} className="overflow-auto rounded bg-slate-50 p-2 text-xs">
            {JSON.stringify(row, null, 2)}
          </pre>
        ))}
      </div>
      <div className="mt-3 flex items-center justify-end gap-2">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="rounded border border-slate-200 px-3 py-1 text-xs disabled:opacity-40"
        >
          &lt;
        </button>
        <span className="text-xs font-semibold">{page}</span>
        <button
          type="button"
          onClick={() => onPageChange(page + 1)}
          className="rounded border border-slate-200 px-3 py-1 text-xs"
        >
          &gt;
        </button>
      </div>
    </div>
  );
};
