import { translate } from '@basyta/localization';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  PageHeader,
  PermissionGateNotice,
} from '../../components/ui';
import { apiFetch, apiFetchBlob } from '../../lib/apiClient';
import { hasTokenPermission, PaginatedResponse } from '../../lib/adminTypes';
import { useAdminStore } from '../../store/useAdminStore';
import { adminColors as basytaColors } from '../../theme/colors';

type ApplicationStatus = 'PENDING' | 'UNDER_REVIEW' | 'APPROVED' | 'REJECTED';
type ApplicationDocumentType =
  | 'NATIONAL_ID_FRONT'
  | 'NATIONAL_ID_BACK'
  | 'DRIVER_LICENSE'
  | 'VEHICLE_LICENSE'
  | 'PERSONAL_PHOTO'
  | 'CRIMINAL_RECORD';
type ApplicationStatusFilter = '' | ApplicationStatus;

interface CaptainApplicationDocument {
  docType: ApplicationDocumentType;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

interface CaptainApplicationItem {
  userId: string;
  fullName: string;
  vehicleType: string;
  status: ApplicationStatus;
  rejectionReason: string | null;
  nationalIdLastFour: string;
  createdAt: string;
  reviewedAt: string | null;
  reviewedByUserId: string | null;
  reviewedByUser: { email: string | null } | null;
  user: { phone: string | null };
  documents: CaptainApplicationDocument[];
}

interface CaptainApplicationDetails extends Omit<CaptainApplicationItem, 'nationalIdLastFour'> {
  nationalIdentity: { nationalId: string };
}

const REQUIRED_DOCUMENT_TYPES: ApplicationDocumentType[] = [
  'NATIONAL_ID_FRONT',
  'NATIONAL_ID_BACK',
  'PERSONAL_PHOTO',
];

export const AdminCaptainApplicationsPage: React.FC = () => {
  const locale = useAdminStore((state) => state.locale);
  const accessToken = useAdminStore((state) => state.accessToken);
  const tokenPermissions = useAdminStore((state) => state.tokenPermissions);
  const queryClient = useQueryClient();
  const canRead = hasTokenPermission(accessToken, tokenPermissions, 'captains:read');
  const canApprove = hasTokenPermission(accessToken, tokenPermissions, 'captains:approve');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedDocument, setSelectedDocument] = useState<ApplicationDocumentType | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [zoomedImage, setZoomedImage] = useState(false);
  const [phoneInput, setPhoneInput] = useState('');
  const [phoneFilter, setPhoneFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<ApplicationStatusFilter>('');
  const [page, setPage] = useState(1);
  const pageSize = 20;

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setPhoneFilter(phoneInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [phoneInput]);

  const applicationsQuery = useQuery({
    queryKey: ['admin', 'captain-applications', page, pageSize, statusFilter, phoneFilter],
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page), limit: String(pageSize) });
      if (statusFilter) params.set('status', statusFilter);
      if (phoneFilter) params.set('phone', phoneFilter);
      return apiFetch<PaginatedResponse<CaptainApplicationItem>>(
        `/admin/captain-applications?${params.toString()}`,
      );
    },
    enabled: canRead,
    retry: false,
  });
  const selectedDetailsQuery = useQuery({
    queryKey: ['admin', 'captain-application-details', selectedId],
    queryFn: () => apiFetch<CaptainApplicationDetails>(`/admin/captain-applications/${selectedId}`),
    enabled: canRead && Boolean(selectedId),
    retry: false,
  });

  const decideMutation = useMutation({
    mutationFn: ({
      id,
      status,
      reason,
    }: {
      id: string;
      status: 'APPROVED' | 'REJECTED';
      reason?: string;
    }) =>
      apiFetch(`/admin/captain-applications/${id}/decision`, {
        method: 'PATCH',
        body: JSON.stringify({ status, ...(reason ? { rejectionReason: reason } : {}) }),
      }),
    onSuccess: () => {
      setFeedback(translate(locale, 'adminWeb.ui.actionSucceeded'));
      setSelectedId(null);
      setSelectedDocument(null);
      setRejectionReason('');
      void queryClient.invalidateQueries({ queryKey: ['admin', 'captain-applications'] });
    },
    onError: (error: Error) => setFeedback(error.message),
  });

  const selectedApplication = useMemo(
    () => applicationsQuery.data?.items.find((item) => item.userId === selectedId) ?? null,
    [applicationsQuery.data, selectedId],
  );
  const hasAllRequiredDocuments = REQUIRED_DOCUMENT_TYPES.every((type) =>
    selectedApplication?.documents.some((document) => document.docType === type),
  );
  const documentQuery = useQuery({
    queryKey: ['admin', 'captain-application-document', selectedId, selectedDocument],
    queryFn: () =>
      apiFetchBlob(`/admin/captain-applications/${selectedId}/documents/${selectedDocument}`),
    enabled: canRead && Boolean(selectedId && selectedDocument),
    retry: false,
  });
  const [imageUrl, setImageUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!documentQuery.data) {
      setImageUrl(null);
      return;
    }
    const url = URL.createObjectURL(documentQuery.data);
    setImageUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [documentQuery.data]);

  if (!canRead) return <PermissionGateNotice requiredPermission="captains:read" />;

  return (
    <div className="space-y-5">
      <PageHeader
        title={translate(locale, 'adminWeb.captainApplications.title')}
        breadcrumbs={[
          { label: translate(locale, 'adminWeb.sidebar.dashboard'), to: '/' },
          { label: translate(locale, 'adminWeb.captainApplications.title') },
        ]}
      />
      {feedback ? (
        <div
          role="status"
          className="rounded-xl border p-3 text-sm"
          style={{ borderColor: basytaColors.border }}
        >
          {feedback}
          <button type="button" className="ms-3 underline" onClick={() => setFeedback(null)}>
            {translate(locale, 'adminWeb.ui.close')}
          </button>
        </div>
      ) : null}
      {!canApprove ? <PermissionGateNotice requiredPermission="captains:approve" compact /> : null}
      <form
        className="flex flex-wrap items-end gap-3 rounded-xl border p-3"
        style={{ borderColor: basytaColors.border }}
        onSubmit={(event) => {
          event.preventDefault();
          setPhoneFilter(phoneInput.trim());
          setPage(1);
        }}
      >
        <label className="min-w-56 flex-1 space-y-1 text-sm">
          <span>{translate(locale, 'adminWeb.captainApplications.phoneSearch')}</span>
          <input
            className="w-full rounded-lg border px-3 py-2"
            value={phoneInput}
            onChange={(event) => setPhoneInput(event.target.value)}
            inputMode="tel"
            dir="ltr"
          />
        </label>
        <label className="min-w-44 space-y-1 text-sm">
          <span>{translate(locale, 'adminWeb.captainApplications.status')}</span>
          <select
            className="w-full rounded-lg border px-3 py-2"
            value={statusFilter}
            onChange={(event) => {
              setStatusFilter(event.target.value as ApplicationStatusFilter);
              setPage(1);
            }}
          >
            <option value="">
              {translate(locale, 'adminWeb.captainApplications.allStatuses')}
            </option>
            {(['PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED'] as const).map((status) => (
              <option key={status} value={status}>
                {translate(locale, `adminWeb.captainApplications.statuses.${status}`)}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" variant="primary">
          {translate(locale, 'adminWeb.captainApplications.search')}
        </Button>
      </form>
      {applicationsQuery.isLoading ? <LoadingSkeleton rows={5} /> : null}
      {applicationsQuery.isError ? (
        <ErrorState
          title={translate(locale, 'common.errorGeneric')}
          description={(applicationsQuery.error as Error).message}
          onRetry={() => void applicationsQuery.refetch()}
        />
      ) : null}
      {!applicationsQuery.isLoading && applicationsQuery.data?.items.length === 0 ? (
        <EmptyState
          title={translate(locale, 'adminWeb.captainApplications.empty')}
          description={translate(locale, 'adminWeb.captainApplications.emptyHint')}
        />
      ) : null}
      {applicationsQuery.data?.items.length ? (
        <div
          className="overflow-x-auto rounded-2xl border"
          style={{ borderColor: basytaColors.border }}
        >
          <table className="w-full min-w-[760px] text-start text-sm">
            <thead style={{ backgroundColor: basytaColors.background }}>
              <tr>
                <th className="p-3">{translate(locale, 'adminWeb.captainApplications.name')}</th>
                <th className="p-3">{translate(locale, 'adminWeb.captainApplications.phone')}</th>
                <th className="p-3">
                  {translate(locale, 'adminWeb.captainApplications.nationalId')}
                </th>
                <th className="p-3">{translate(locale, 'adminWeb.captainApplications.vehicle')}</th>
                <th className="p-3">{translate(locale, 'adminWeb.captainApplications.status')}</th>
                <th className="p-3">
                  {translate(locale, 'adminWeb.captainApplications.reviewedAt')}
                </th>
                <th className="p-3">
                  {translate(locale, 'adminWeb.captainApplications.documents')}
                </th>
              </tr>
            </thead>
            <tbody>
              {applicationsQuery.data.items.map((application) => (
                <tr
                  key={application.userId}
                  className="border-t"
                  style={{ borderColor: basytaColors.border }}
                >
                  <td className="p-3 font-semibold">{application.fullName}</td>
                  <td className="p-3" dir="ltr">
                    {application.user.phone ?? '—'}
                  </td>
                  <td className="p-3" dir="ltr">
                    ••••••••••{application.nationalIdLastFour}
                  </td>
                  <td className="p-3">{application.vehicleType}</td>
                  <td className="p-3">
                    {translate(
                      locale,
                      `adminWeb.captainApplications.statuses.${application.status}`,
                    )}
                  </td>
                  <td className="p-3">
                    {application.reviewedAt
                      ? new Date(application.reviewedAt).toLocaleString(locale)
                      : '—'}
                  </td>
                  <td className="p-3">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setSelectedId(application.userId);
                        setSelectedDocument(null);
                        setRejectionReason('');
                      }}
                    >
                      {translate(locale, 'adminWeb.captainApplications.review')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {applicationsQuery.data ? (
        <div className="flex items-center justify-between gap-3 text-sm">
          <span>
            {applicationsQuery.data.total} · {applicationsQuery.data.page} /{' '}
            {Math.max(1, Math.ceil(applicationsQuery.data.total / pageSize))}
          </span>
          <div className="flex gap-2">
            <Button
              variant="secondary"
              disabled={page <= 1 || applicationsQuery.isFetching}
              onClick={() => setPage((current) => current - 1)}
            >
              {translate(locale, 'adminWeb.captainApplications.previous')}
            </Button>
            <Button
              variant="secondary"
              disabled={
                page >= Math.ceil(applicationsQuery.data.total / pageSize) ||
                applicationsQuery.isFetching
              }
              onClick={() => setPage((current) => current + 1)}
            >
              {translate(locale, 'adminWeb.captainApplications.next')}
            </Button>
          </div>
        </div>
      ) : null}

      {selectedApplication ? (
        <section
          className="space-y-4 rounded-2xl border p-4 sm:p-6"
          style={{ borderColor: basytaColors.border }}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-extrabold">{selectedApplication.fullName}</h2>
              <p className="text-sm text-slate-600">
                {selectedApplication.vehicleType} ·{' '}
                {translate(
                  locale,
                  `adminWeb.captainApplications.statuses.${selectedApplication.status}`,
                )}
              </p>
            </div>
            <Button
              variant="ghost"
              onClick={() => {
                setSelectedId(null);
                setSelectedDocument(null);
              }}
            >
              {translate(locale, 'adminWeb.ui.close')}
            </Button>
          </div>
          {selectedDetailsQuery.isLoading ? <LoadingSkeleton rows={1} /> : null}
          {selectedDetailsQuery.isError ? (
            <p role="alert">{(selectedDetailsQuery.error as Error).message}</p>
          ) : null}
          {selectedDetailsQuery.data ? (
            <dl
              className="grid grid-cols-2 gap-x-6 gap-y-4 rounded-xl p-3 text-sm"
              style={{ backgroundColor: basytaColors.background }}
            >
              <div
                className="col-span-2 block w-full border-b pb-3"
                style={{ borderColor: basytaColors.border, direction: 'rtl', textAlign: 'right' }}
              >
                <p className="mb-1 block text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                  {translate(locale, 'adminWeb.captainApplications.nationalId')}
                </p>
                <p className="block font-bold text-right" style={{ color: basytaColors.textPrimary }}>
                  {selectedDetailsQuery.data.nationalIdentity.nationalId}
                </p>
              </div>
              <div className="col-start-1 row-start-3">
                <p className="mb-1 text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                  {translate(locale, 'adminWeb.captainApplications.submittedAt')}
                </p>
                <p>{new Date(selectedDetailsQuery.data.createdAt).toLocaleString(locale)}</p>
              </div>
              <div className="col-start-2 row-start-3 text-right">
                <p className="mb-1 text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                  {translate(locale, 'adminWeb.captainApplications.reviewedAt')}
                </p>
                <p>
                  {selectedDetailsQuery.data.reviewedAt
                    ? new Date(selectedDetailsQuery.data.reviewedAt).toLocaleString(locale)
                    : '—'}
                </p>
              </div>
              <div className="col-start-1 row-start-2">
                <p className="mb-1 text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
                  {translate(locale, 'adminWeb.captainApplications.reviewer')}
                </p>
                <p>
                  {selectedDetailsQuery.data.reviewedByUser?.email ??
                    selectedDetailsQuery.data.reviewedByUserId ??
                    '—'}
                </p>
              </div>
            </dl>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {REQUIRED_DOCUMENT_TYPES.map((type) => {
              const exists = selectedApplication.documents.some(
                (document) => document.docType === type,
              );
              const labelKey =
                type === 'NATIONAL_ID_FRONT'
                  ? 'adminWeb.captainApplications.front'
                  : type === 'NATIONAL_ID_BACK'
                    ? 'adminWeb.captainApplications.back'
                    : 'adminWeb.captainApplications.personalPhoto';
              return (
                <Button
                  key={type}
                  size="sm"
                  variant="secondary"
                  disabled={!exists}
                  onClick={() => setSelectedDocument(type)}
                >
                  {translate(locale, labelKey)}
                </Button>
              );
            })}
          </div>
          {documentQuery.isLoading ? <LoadingSkeleton rows={2} /> : null}
          {documentQuery.isError ? (
            <p role="alert">{(documentQuery.error as Error).message}</p>
          ) : null}
          {imageUrl ? (
            <button
              type="button"
              onClick={() => setZoomedImage(true)}
              aria-label={translate(locale, 'adminWeb.captainApplications.zoomImage')}
            >
              <img
                src={imageUrl}
                alt={selectedDocument ?? ''}
                className="max-h-[480px] max-w-full rounded-xl border object-contain"
              />
            </button>
          ) : null}
          {selectedApplication.rejectionReason ? (
            <p className="text-sm text-red-700">{selectedApplication.rejectionReason}</p>
          ) : null}
          {canApprove &&
          (selectedApplication.status === 'PENDING' ||
            selectedApplication.status === 'UNDER_REVIEW') ? (
            <div className="space-y-3 border-t pt-4" style={{ borderColor: basytaColors.border }}>
              <label className="block space-y-1 text-sm font-semibold">
                <span>{translate(locale, 'adminWeb.captainApplications.rejectionReason')}</span>
                <textarea
                  className="w-full rounded-xl border p-3"
                  maxLength={500}
                  value={rejectionReason}
                  onChange={(event) => setRejectionReason(event.target.value)}
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="success"
                  disabled={!hasAllRequiredDocuments || decideMutation.isPending}
                  onClick={() => {
                    if (
                      !window.confirm(
                        translate(locale, 'adminWeb.captainApplications.confirmApprove'),
                      )
                    )
                      return;
                    decideMutation.mutate({ id: selectedApplication.userId, status: 'APPROVED' });
                  }}
                >
                  {translate(locale, 'adminWeb.captainApplications.approve')}
                </Button>
                <Button
                  variant="danger"
                  disabled={!rejectionReason.trim() || decideMutation.isPending}
                  onClick={() => {
                    if (
                      !window.confirm(
                        translate(locale, 'adminWeb.captainApplications.confirmReject'),
                      )
                    )
                      return;
                    decideMutation.mutate({
                      id: selectedApplication.userId,
                      status: 'REJECTED',
                      reason: rejectionReason.trim(),
                    });
                  }}
                >
                  {translate(locale, 'adminWeb.captainApplications.reject')}
                </Button>
              </div>
              {!hasAllRequiredDocuments ? (
                <p className="text-xs text-slate-600">
                  {translate(locale, 'adminWeb.captainApplications.requiredImages')}
                </p>
              ) : null}
              {zoomedImage && imageUrl ? (
                <button
                  type="button"
                  className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4"
                  onClick={() => setZoomedImage(false)}
                  aria-label={translate(locale, 'adminWeb.captainApplications.closeImage')}
                >
                  <img
                    src={imageUrl}
                    alt={selectedDocument ?? ''}
                    className="max-h-full max-w-full object-contain"
                  />
                </button>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
};
