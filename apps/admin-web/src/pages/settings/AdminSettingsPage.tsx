import { adminColors as basytaColors } from '../../theme/colors';
import { translate } from '@basyta/localization';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useState } from 'react';
import {
  Button,
  DataTable,
  DataTableColumn,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  Modal,
  PageHeader,
  PermissionGateNotice,
} from '../../components/ui';
import { apiFetch } from '../../lib/apiClient';
import {
  PlatformSettingItem,
  formatAdminDate,
  hasTokenPermission,
  parseValidJsonObject,
} from '../../lib/adminTypes';
import { useAdminStore } from '../../store/useAdminStore';

export const AdminSettingsPage: React.FC = () => {
  const locale = useAdminStore((s) => s.locale);
  const accessToken = useAdminStore((s) => s.accessToken);
  const tokenPermissions = useAdminStore((s) => s.tokenPermissions);
  const queryClient = useQueryClient();

  const canRead = hasTokenPermission(accessToken, tokenPermissions, 'settings:read');
  const canManage = hasTokenPermission(accessToken, tokenPermissions, 'settings:manage');

  const [editingSetting, setEditingSetting] = useState<PlatformSettingItem | null>(null);
  const [jsonText, setJsonText] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);

  const settingsQuery = useQuery({
    queryKey: ['admin', 'settings'],
    queryFn: () => apiFetch<PlatformSettingItem[]>('/admin/settings'),
    enabled: canRead,
    retry: false,
  });

  const updateMutation = useMutation({
    mutationFn: ({ key, valueJson }: { key: string; valueJson: Record<string, unknown> }) =>
      apiFetch<PlatformSettingItem>(`/admin/settings/${encodeURIComponent(key)}`, {
        method: 'PATCH',
        body: JSON.stringify({ valueJson }),
      }),
    onSuccess: () => {
      setFeedback({ kind: 'success', message: translate(locale, 'adminWeb.ui.actionSucceeded') });
      setEditingSetting(null);
      setFormError(null);
      queryClient.invalidateQueries({ queryKey: ['admin', 'settings'] });
    },
    onError: (err: Error) => setFormError(err.message),
  });

  const openEditModal = (item: PlatformSettingItem) => {
    setFormError(null);
    setJsonText(JSON.stringify(item.valueJson, null, 2));
    setEditingSetting(item);
  };

  const submitEdit = () => {
    if (!editingSetting) return;
    const parsed = parseValidJsonObject(jsonText);
    if (!parsed) {
      setFormError(translate(locale, 'adminWeb.settings.invalidJsonObject'));
      return;
    }
    setFormError(null);
    updateMutation.mutate({ key: editingSetting.key, valueJson: parsed });
  };

  const columns: Array<DataTableColumn<PlatformSettingItem>> = [
    {
      key: 'key',
      header: translate(locale, 'adminWeb.settings.key'),
      render: (row) => (
        <span className="font-mono text-xs font-bold" style={{ color: basytaColors.navy }}>
          {row.key}
        </span>
      ),
    },
    {
      key: 'description',
      header: translate(locale, 'adminWeb.settings.description'),
      render: (row) => (
        <span className="text-sm" style={{ color: basytaColors.textPrimary }}>
          {row.description}
        </span>
      ),
    },
    {
      key: 'valueJson',
      header: translate(locale, 'adminWeb.settings.valueJson'),
      render: (row) => (
        <code
          dir="ltr"
          className="inline-block max-w-xs truncate rounded-lg bg-slate-100 px-2 py-1 font-mono text-xs"
          style={{ color: basytaColors.navy }}
        >
          {JSON.stringify(row.valueJson)}
        </code>
      ),
    },
    {
      key: 'updatedAt',
      header: translate(locale, 'adminWeb.settings.updatedAt'),
      render: (row) => formatAdminDate(row.updatedAt, locale),
    },
    {
      key: 'actions',
      header: translate(locale, 'adminWeb.ui.actions'),
      render: (row) =>
        canManage ? (
          <Button variant="secondary" size="sm" onClick={() => openEditModal(row)}>
            {translate(locale, 'adminWeb.settings.editSetting')}
          </Button>
        ) : (
          <span className="text-xs" style={{ color: basytaColors.textSecondary }}>
            {translate(locale, 'adminWeb.ui.notAvailable')}
          </span>
        ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={translate(locale, 'adminWeb.settings.title')}
        subtitle={translate(locale, 'adminWeb.settings.subtitle')}
        breadcrumbs={[
          { label: translate(locale, 'adminWeb.sidebar.dashboard'), to: '/' },
          { label: translate(locale, 'adminWeb.sidebar.settings') },
        ]}
      />

      {!canRead ? (
        <PermissionGateNotice requiredPermission="settings:read" />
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
              {translate(locale, 'adminWeb.settings.managePermissionMissing')}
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

          {settingsQuery.isLoading ? (
            <LoadingSkeleton rows={6} />
          ) : settingsQuery.isError ? (
            <ErrorState
              title={translate(locale, 'common.errorGeneric')}
              description={(settingsQuery.error as Error).message}
              retryLabel={translate(locale, 'common.retry')}
              onRetry={() => settingsQuery.refetch()}
            />
          ) : (
            <DataTable
              columns={columns}
              rows={settingsQuery.data ?? []}
              rowKey={(row) => row.key}
              emptyState={<EmptyState title={translate(locale, 'adminWeb.settings.noSettings')} />}
            />
          )}
        </>
      )}

      <Modal
        open={!!editingSetting}
        onClose={() => {
          if (!updateMutation.isPending) setEditingSetting(null);
        }}
        title={
          editingSetting
            ? `${translate(locale, 'adminWeb.settings.editSetting')}: ${editingSetting.key}`
            : translate(locale, 'adminWeb.settings.editSetting')
        }
        closeLabel={translate(locale, 'adminWeb.ui.close')}
      >
        {editingSetting && (
          <div className="space-y-4 text-sm">
            <p className="text-xs" style={{ color: basytaColors.textMuted }}>
              {editingSetting.description}
            </p>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold" style={{ color: basytaColors.navy }}>
                {translate(locale, 'adminWeb.settings.valueJson')}
              </span>
              <textarea
                id="setting-value-json"
                dir="ltr"
                rows={6}
                value={jsonText}
                onChange={(e) => {
                  setJsonText(e.target.value);
                  if (formError) setFormError(null);
                }}
                className="w-full rounded-xl border p-3 font-mono text-xs"
                style={{ borderColor: basytaColors.border }}
              />
            </label>
            {formError && (
              <p className="text-xs font-semibold" style={{ color: basytaColors.coralDark }} role="alert">
                {formError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                disabled={updateMutation.isPending}
                onClick={() => setEditingSetting(null)}
              >
                {translate(locale, 'adminWeb.ui.cancel')}
              </Button>
              <Button variant="primary" disabled={updateMutation.isPending} onClick={submitEdit}>
                {translate(locale, 'adminWeb.settings.save')}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
