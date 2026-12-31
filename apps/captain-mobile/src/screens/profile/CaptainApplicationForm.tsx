import { translate } from '@basyta/localization';
import { normalizeEgyptianMobilePhone } from '@basyta/shared-types';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { I18nManager, Image, StyleSheet, Text, View } from 'react-native';
import { Asset, ImageLibraryOptions, launchImageLibrary } from 'react-native-image-picker';
import {
  BadgeTone,
  ErrorBanner,
  PrimaryButton,
  SecondaryButton,
  StatusBadge,
  TextField,
} from '../../components/ui';
import { resolveHeaderFlexDirection, resolveHeaderLayout } from '../../components/ui/BasytaHeader';
import {
  CaptainApiError,
  CaptainApplicationDocType,
  CaptainApplicationDto,
  submitCaptainApplication,
  uploadCaptainApplicationDocument,
} from '../../lib/apiClient';
import { isValidEgyptianNationalId, normalizeNationalIdInput } from '../../lib/digits';
import { formatPhoneForBidiDisplay } from '../auth/OtpVerificationScreen';
import { useCaptainStore } from '../../store/useAppStore';
import { captainFont, captainTheme } from '../../theme/theme';

export const MAX_APPLICATION_IMAGE_BYTES = 5 * 1024 * 1024;
export const ALLOWED_APPLICATION_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const APPLICATION_IMAGE_PICKER_OPTIONS: ImageLibraryOptions = {
  mediaType: 'photo',
  selectionLimit: 1,
  quality: 1,
};

export const REQUIRED_DOC_TYPES: CaptainApplicationDocType[] = [
  'NATIONAL_ID_FRONT',
  'NATIONAL_ID_BACK',
  'PERSONAL_PHOTO',
];

export type DocumentUploadState = 'required' | 'selected' | 'uploading' | 'uploaded' | 'failed';
export type SelectedImages = Record<CaptainApplicationDocType, Asset | null>;
export type DocumentUploadStates = Record<CaptainApplicationDocType, DocumentUploadState>;

export type ApplicationFlowMode =
  | 'CREATE_OR_RESUBMIT'
  | 'UPLOAD_ONLY_PENDING'
  | 'PENDING_COMPLETE';

interface Props {
  application: CaptainApplicationDto | null;
  phone: string | null;
  onUpdated: () => void;
  onApproved?: () => void;
  onRefreshStatus?: () => void | Promise<unknown>;
  isRefreshingStatus?: boolean;
}

const EMPTY_IMAGES: SelectedImages = {
  NATIONAL_ID_FRONT: null,
  NATIONAL_ID_BACK: null,
  PERSONAL_PHOTO: null,
};

export function getUploadedDocTypesFromBackend(
  application: CaptainApplicationDto | null,
  locallyConfirmedDocs?: ReadonlySet<CaptainApplicationDocType>,
): Set<CaptainApplicationDocType> {
  const set = new Set<CaptainApplicationDocType>(
    application?.documents.map((document) => document.docType) ?? [],
  );
  if (locallyConfirmedDocs) {
    for (const docType of locallyConfirmedDocs) {
      set.add(docType);
    }
  }
  return set;
}

export function getMissingApplicationDocTypes(
  application: CaptainApplicationDto | null,
  locallyConfirmedDocs?: ReadonlySet<CaptainApplicationDocType>,
): CaptainApplicationDocType[] {
  const uploaded = getUploadedDocTypesFromBackend(application, locallyConfirmedDocs);
  return REQUIRED_DOC_TYPES.filter((type) => !uploaded.has(type));
}

export function resolveApplicationFlowMode(
  application: CaptainApplicationDto | null,
  uploadedDocs: ReadonlySet<CaptainApplicationDocType>,
): ApplicationFlowMode {
  if (!application || application.status === 'REJECTED') {
    return 'CREATE_OR_RESUBMIT';
  }
  const hasAllDocs = REQUIRED_DOC_TYPES.every((type) => uploadedDocs.has(type));
  if (hasAllDocs) {
    return 'PENDING_COMPLETE';
  }
  if (application.status === 'PENDING') {
    return 'UPLOAD_ONLY_PENDING';
  }
  return 'PENDING_COMPLETE';
}

export function validateApplicationImageAsset(
  asset: Pick<Asset, 'uri' | 'type' | 'fileSize'> | undefined | null,
): 'OK' | 'INVALID_IMAGE_FILE' | 'DOCUMENT_TOO_LARGE' {
  if (!asset?.uri || !asset.type) {
    return 'INVALID_IMAGE_FILE';
  }
  const normalizedMime = asset.type.trim().toLowerCase();
  if (!ALLOWED_APPLICATION_IMAGE_MIMES.has(normalizedMime)) {
    return 'INVALID_IMAGE_FILE';
  }
  if (typeof asset.fileSize === 'number') {
    if (asset.fileSize <= 0) {
      return 'INVALID_IMAGE_FILE';
    }
    if (asset.fileSize > MAX_APPLICATION_IMAGE_BYTES) {
      return 'DOCUMENT_TOO_LARGE';
    }
  }
  return 'OK';
}

export function validateCaptainApplicationSubmission(params: {
  phone: string | null;
  fullName: string;
  nationalId: string;
  selectedImages: SelectedImages;
  uploadedDocs: Set<CaptainApplicationDocType>;
}):
  | { valid: true; normalizedFullName: string; normalizedNationalId: string }
  | {
      valid: false;
      errorKey:
        | 'captainApp.application.verifiedPhoneRequired'
        | 'captainApp.application.requiredFields'
        | 'captainApp.application.requiredImages';
    } {
  if (!params.phone || !normalizeEgyptianMobilePhone(params.phone)) {
    return { valid: false, errorKey: 'captainApp.application.verifiedPhoneRequired' };
  }
  const normalizedFullName = params.fullName.trim();
  const normalizedNationalId = normalizeNationalIdInput(params.nationalId);
  if (
    normalizedFullName.length < 2 ||
    normalizedFullName.length > 100 ||
    !isValidEgyptianNationalId(normalizedNationalId)
  ) {
    return { valid: false, errorKey: 'captainApp.application.requiredFields' };
  }
  if (
    REQUIRED_DOC_TYPES.some(
      (type) => !params.selectedImages[type] && !params.uploadedDocs.has(type),
    )
  ) {
    return { valid: false, errorKey: 'captainApp.application.requiredImages' };
  }
  return { valid: true, normalizedFullName, normalizedNationalId };
}

export function mapApplicationErrorCode(error: unknown, locale: 'ar' | 'en'): string {
  const apiError = error as CaptainApiError | undefined;
  const code = apiError?.code;
  const status = apiError?.status;
  const message = error instanceof Error ? error.message : undefined;

  if (message === 'CAPTAIN_API_TIMEOUT') {
    return translate(locale, 'captainApp.application.uploadTimeout');
  }
  if (status === 413 || code === 'PAYLOAD_TOO_LARGE' || code === 'DOCUMENT_TOO_LARGE') {
    return translate(locale, 'captainApp.application.imageTooLarge');
  }

  switch (code) {
    case 'NATIONAL_ID_ALREADY_IN_USE':
      return translate(locale, 'captainApp.application.nationalIdInUse');
    case 'CAPTAIN_VERIFIED_PHONE_REQUIRED':
      return translate(locale, 'captainApp.application.verifiedPhoneRequired');
    case 'INVALID_IMAGE_FILE':
      return translate(locale, 'captainApp.application.invalidImage');
    case 'DOCUMENT_FILE_REQUIRED':
      return translate(locale, 'captainApp.application.documentFileRequired');
    case 'INVALID_CAPTAIN_APPLICATION_DOCUMENT_TYPE':
      return translate(locale, 'captainApp.application.invalidDocumentType');
    case 'CAPTAIN_APPLICATION_ALREADY_APPROVED':
      return translate(locale, 'captainApp.application.alreadyApproved');
    case 'CAPTAIN_APPLICATION_NOT_EDITABLE':
      return translate(locale, 'captainApp.application.notEditable');
    case 'CAPTAIN_APPLICATION_NOT_FOUND':
      return translate(locale, 'captainApp.application.notFound');
    default:
      return translate(locale, 'common.errorGeneric');
  }
}

export function getApplicationStatusDisplay(
  status: CaptainApplicationDto['status'] | undefined,
  locale: 'ar' | 'en',
): { label: string; tone: BadgeTone } {
  switch (status) {
    case 'REJECTED':
      return {
        label: translate(locale, 'captainApp.application.rejected'),
        tone: 'coral',
      };
    case 'UNDER_REVIEW':
      return {
        label: translate(locale, 'captainApp.profile.statusUnderReview'),
        tone: 'golden',
      };
    case 'APPROVED':
      return {
        label: translate(locale, 'captainApp.profile.statusApproved'),
        tone: 'green',
      };
    case 'PENDING':
    default:
      return {
        label: translate(locale, 'captainApp.application.pending'),
        tone: 'golden',
      };
  }
}

export function getUploadOnlyCopy(
  hasFailedUploads: boolean,
  locale: 'ar' | 'en',
): { hint: string; buttonLabel: string } {
  return {
    hint: translate(locale, 'captainApp.application.missingDocsHint'),
    buttonLabel: translate(
      locale,
      hasFailedUploads
        ? 'captainApp.application.retryFailedUploads'
        : 'captainApp.application.uploadMissingDocuments',
    ),
  };
}

export function formatUploadProgressLabel(
  current: number,
  total: number,
  locale: 'ar' | 'en',
): string {
  return `${translate(locale, 'captainApp.application.uploadProgress')} ${current} / ${total}`;
}

export function formatConciseFileName(
  fileName: string | null | undefined,
  maxLength = 28,
): string | null {
  const trimmed = fileName?.trim();
  if (!trimmed) return null;
  if (trimmed.length <= maxLength) return trimmed;
  const dotIndex = trimmed.lastIndexOf('.');
  const hasExt = dotIndex > 0 && trimmed.length - dotIndex <= 6;
  const ext = hasExt ? trimmed.slice(dotIndex) : '';
  const base = hasExt ? trimmed.slice(0, dotIndex) : trimmed;
  const budget = Math.max(4, maxLength - ext.length - 1);
  return `${base.slice(0, budget)}…${ext}`;
}

export function resolveApplicationRowLayout(
  locale: 'ar' | 'en',
  nativeIsRtl: boolean = I18nManager.isRTL,
): {
  flexDirection: 'row' | 'row-reverse';
  textAlign: 'left' | 'right';
  writingDirection: 'rtl' | 'ltr';
  visualLeftToRightImageHeaderSlots: Array<'title' | 'badge'>;
  visualLeftToRightVehicleSlots: Array<'MOTORCYCLE' | 'TRICYCLE'>;
} {
  const flexDirection = resolveHeaderFlexDirection(locale, nativeIsRtl);
  const headerLayout = resolveHeaderLayout(locale, nativeIsRtl);
  const rendersRightToLeft =
    (nativeIsRtl && flexDirection === 'row') || (!nativeIsRtl && flexDirection === 'row-reverse');
  const baseHeader: Array<'title' | 'badge'> = ['title', 'badge'];
  const baseVehicles: Array<'MOTORCYCLE' | 'TRICYCLE'> = ['MOTORCYCLE', 'TRICYCLE'];
  return {
    flexDirection,
    textAlign: headerLayout.textAlign,
    writingDirection: headerLayout.writingDirection,
    visualLeftToRightImageHeaderSlots: rendersRightToLeft ? [...baseHeader].reverse() : baseHeader,
    visualLeftToRightVehicleSlots: rendersRightToLeft ? [...baseVehicles].reverse() : baseVehicles,
  };
}

export async function pickApplicationImageSafely(params: {
  pickerGuard: ReturnType<typeof createSingleFlightGuard>;
  submitGuard: ReturnType<typeof createSingleFlightGuard>;
  isMounted: () => boolean;
  launchPicker?: typeof launchImageLibrary;
}): Promise<
  | { outcome: 'IGNORED' }
  | { outcome: 'CANCELLED' }
  | { outcome: 'PICKER_ERROR' }
  | { outcome: 'INVALID_IMAGE_FILE' }
  | { outcome: 'DOCUMENT_TOO_LARGE' }
  | { outcome: 'SELECTED'; asset: Asset }
> {
  if (params.submitGuard.isLocked() || params.pickerGuard.isLocked()) {
    return { outcome: 'IGNORED' };
  }
  const launch = params.launchPicker ?? launchImageLibrary;
  const runResult = await params.pickerGuard.run(async () => {
    try {
      const result = await launch(APPLICATION_IMAGE_PICKER_OPTIONS);
      if (!params.isMounted() || params.submitGuard.isLocked()) {
        return { outcome: 'IGNORED' as const };
      }
      if (result.didCancel) {
        return { outcome: 'CANCELLED' as const };
      }
      if (result.errorCode) {
        return { outcome: 'PICKER_ERROR' as const };
      }
      const asset = result.assets?.[0];
      const validation = validateApplicationImageAsset(asset);
      if (validation === 'INVALID_IMAGE_FILE') {
        return { outcome: 'INVALID_IMAGE_FILE' as const };
      }
      if (validation === 'DOCUMENT_TOO_LARGE') {
        return { outcome: 'DOCUMENT_TOO_LARGE' as const };
      }
      return { outcome: 'SELECTED' as const, asset: asset! };
    } catch {
      if (!params.isMounted() || params.submitGuard.isLocked()) {
        return { outcome: 'IGNORED' as const };
      }
      return { outcome: 'PICKER_ERROR' as const };
    }
  });
  if (!runResult.executed) {
    return { outcome: 'IGNORED' };
  }
  return runResult.value;
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (error instanceof Error) {
    return error.message === 'CAPTAIN_API_ABORTED' || error.name === 'AbortError';
  }
  return false;
}

export async function uploadPendingApplicationDocuments(params: {
  selectedImages: SelectedImages;
  uploader?: typeof uploadCaptainApplicationDocument;
  signal?: AbortSignal;
  isActive?: () => boolean;
  onStatusChange?: (type: CaptainApplicationDocType, state: DocumentUploadState) => void;
  onProgress?: (progress: {
    current: number;
    total: number;
    docType: CaptainApplicationDocType;
  }) => void;
}): Promise<{
  uploaded: CaptainApplicationDocType[];
  failed: Array<{ docType: CaptainApplicationDocType; error: unknown }>;
  aborted: boolean;
}> {
  const uploader = params.uploader ?? uploadCaptainApplicationDocument;
  const isActive = params.isActive ?? (() => !params.signal?.aborted);
  const uploaded: CaptainApplicationDocType[] = [];
  const failed: Array<{ docType: CaptainApplicationDocType; error: unknown }> = [];
  let aborted = false;

  const queuedTypes = REQUIRED_DOC_TYPES.filter((type) => {
    const asset = params.selectedImages[type];
    return Boolean(asset?.uri && asset.type);
  });
  const total = queuedTypes.length;

  for (let index = 0; index < queuedTypes.length; index += 1) {
    const type = queuedTypes[index]!;
    if (params.signal?.aborted || !isActive()) {
      aborted = true;
      break;
    }
    const asset = params.selectedImages[type];
    if (!asset?.uri || !asset.type) continue;
    if (isActive()) {
      params.onProgress?.({ current: index + 1, total, docType: type });
      params.onStatusChange?.(type, 'uploading');
    }
    try {
      await uploader(
        type,
        {
          uri: asset.uri,
          type: asset.type,
          fileName: asset.fileName,
        },
        params.signal,
      );
      uploaded.push(type);
      if (isActive()) {
        params.onStatusChange?.(type, 'uploaded');
      }
    } catch (uploadError) {
      if (isAbortError(uploadError, params.signal) || !isActive()) {
        aborted = true;
        break;
      }
      failed.push({ docType: type, error: uploadError });
      if (isActive()) {
        params.onStatusChange?.(type, 'failed');
      }
    }
  }

  return { uploaded, failed, aborted };
}

/**
 * Synchronous ref-backed single-flight execution guard to prevent rapid double taps
 * from firing duplicate submission or document-upload requests before React commits state.
 */
export function createSingleFlightGuard(): {
  isLocked: () => boolean;
  run: <T>(operation: () => Promise<T>) => Promise<{ executed: true; value: T } | { executed: false }>;
} {
  let locked = false;
  return {
    isLocked: () => locked,
    async run<T>(operation: () => Promise<T>) {
      if (locked) {
        return { executed: false as const };
      }
      locked = true;
      try {
        const value = await operation();
        return { executed: true as const, value };
      } finally {
        locked = false;
      }
    },
  };
}

/**
 * Tracks one-shot transition notification when an application reaches APPROVED,
 * preventing duplicate callbacks or rerender loops while resetting if status changes away.
 */
export function createApprovedTransitionGuard(): {
  notifyIfApproved: (
    status: CaptainApplicationDto['status'] | undefined,
    onApproved?: () => void,
  ) => boolean;
} {
  let notified = false;
  return {
    notifyIfApproved(status, onApproved) {
      if (status === 'APPROVED') {
        if (!notified) {
          notified = true;
          onApproved?.();
          return true;
        }
        return false;
      }
      notified = false;
      return false;
    },
  };
}

function getUploadStateBadge(
  state: DocumentUploadState,
  locale: 'ar' | 'en',
): { label: string; tone: BadgeTone } {
  switch (state) {
    case 'uploaded':
      return {
        label: translate(locale, 'captainApp.application.uploadStatusUploaded'),
        tone: 'green',
      };
    case 'uploading':
      return {
        label: translate(locale, 'captainApp.application.uploadStatusUploading'),
        tone: 'turquoise',
      };
    case 'selected':
      return {
        label: translate(locale, 'captainApp.application.uploadStatusSelected'),
        tone: 'golden',
      };
    case 'failed':
      return {
        label: translate(locale, 'captainApp.application.uploadStatusFailed'),
        tone: 'coral',
      };
    case 'required':
    default:
      return {
        label: translate(locale, 'captainApp.application.uploadStatusRequired'),
        tone: 'neutral',
      };
  }
}

export const CaptainApplicationForm: React.FC<Props> = ({
  application,
  phone,
  onUpdated,
  onApproved,
  onRefreshStatus,
  isRefreshingStatus = false,
}) => {
  const { locale } = useCaptainStore();
  const [fullName, setFullName] = useState(application?.fullName ?? '');
  const [nationalId, setNationalId] = useState('');
  const [vehicleType, setVehicleType] = useState<'MOTORCYCLE' | 'TRICYCLE'>(
    application?.vehicleType ?? 'MOTORCYCLE',
  );
  const [images, setImages] = useState<SelectedImages>(EMPTY_IMAGES);
  const [locallyUploadedDocs, setLocallyUploadedDocs] = useState<Set<CaptainApplicationDocType>>(
    () => new Set(),
  );
  const [hasCreatedApplication, setHasCreatedApplication] = useState(Boolean(application));
  const [docStates, setDocStates] = useState<Partial<DocumentUploadStates>>({});
  const [uploadProgress, setUploadProgress] = useState<{ current: number; total: number } | null>(
    null,
  );
  const [successNotice, setSuccessNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isMountedRef = useRef(true);
  const submitGuardRef = useRef(createSingleFlightGuard());
  const pickerGuardRef = useRef(createSingleFlightGuard());
  const refreshGuardRef = useRef(createSingleFlightGuard());
  const activeAbortRef = useRef<AbortController | null>(null);
  const hasEditedProfileFieldsRef = useRef(false);
  const approvedTransitionGuardRef = useRef(createApprovedTransitionGuard());
  const onApprovedRef = useRef(onApproved);
  onApprovedRef.current = onApproved;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      activeAbortRef.current?.abort();
      activeAbortRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (application) {
      setHasCreatedApplication(true);
      if (!hasEditedProfileFieldsRef.current) {
        setFullName(application.fullName);
        setVehicleType(application.vehicleType);
      }
    }
  }, [application]);

  useEffect(() => {
    approvedTransitionGuardRef.current.notifyIfApproved(application?.status, () => {
      onApprovedRef.current?.();
    });
  }, [application?.status]);

  const existingDocs = useMemo(
    () => getUploadedDocTypesFromBackend(application, locallyUploadedDocs),
    [application, locallyUploadedDocs],
  );

  const flowMode = useMemo(
    () => resolveApplicationFlowMode(application, existingDocs),
    [application, existingDocs],
  );

  const isPendingComplete = flowMode === 'PENDING_COMPLETE';
  const isUploadOnlyPending = flowMode === 'UPLOAD_ONLY_PENDING';
  const hasFailedUploads = REQUIRED_DOC_TYPES.some((type) => docStates[type] === 'failed');
  const hasQueuedUploads = REQUIRED_DOC_TYPES.some((type) => Boolean(images[type]));
  const rowLayout = resolveApplicationRowLayout(locale);
  const textAlignStyle = { textAlign: rowLayout.textAlign };
  const displayedVerifiedPhone = phone ? formatPhoneForBidiDisplay(phone) : '';
  const statusDisplay = getApplicationStatusDisplay(application?.status, locale);
  const uploadOnlyCopy = getUploadOnlyCopy(hasFailedUploads, locale);

  const resolveDocState = (type: CaptainApplicationDocType): DocumentUploadState => {
    const explicit = docStates[type];
    if (explicit === 'uploading' || explicit === 'failed') return explicit;
    if (images[type]) return 'selected';
    if (existingDocs.has(type)) return 'uploaded';
    return 'required';
  };

  const handleApiError = (err: unknown) => {
    if (!isMountedRef.current) return;
    const code = (err as CaptainApiError | undefined)?.code;
    setError(mapApplicationErrorCode(err, locale));
    if (code === 'CAPTAIN_APPLICATION_ALREADY_APPROVED') {
      approvedTransitionGuardRef.current.notifyIfApproved('APPROVED', () => {
        onApprovedRef.current?.();
      });
    }
  };

  const chooseImage = async (type: CaptainApplicationDocType) => {
    if (submitGuardRef.current.isLocked() || pickerGuardRef.current.isLocked()) return;
    setError(null);
    setSuccessNotice(null);
    const picked = await pickApplicationImageSafely({
      pickerGuard: pickerGuardRef.current,
      submitGuard: submitGuardRef.current,
      isMounted: () => isMountedRef.current,
    });
    if (!isMountedRef.current) return;
    switch (picked.outcome) {
      case 'IGNORED':
      case 'CANCELLED':
        return;
      case 'PICKER_ERROR':
        setError(translate(locale, 'captainApp.application.imagePickerError'));
        return;
      case 'INVALID_IMAGE_FILE':
        setError(translate(locale, 'captainApp.application.invalidImage'));
        return;
      case 'DOCUMENT_TOO_LARGE':
        setError(translate(locale, 'captainApp.application.imageTooLarge'));
        return;
      case 'SELECTED':
        setImages((current) => ({ ...current, [type]: picked.asset }));
        setDocStates((current) => ({ ...current, [type]: 'selected' }));
        return;
    }
  };

  const runUploadsOnly = async (selected: SelectedImages) => {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    activeAbortRef.current = controller;
    try {
      const { uploaded, failed, aborted } = await uploadPendingApplicationDocuments({
        selectedImages: selected,
        signal: controller?.signal,
        isActive: () => isMountedRef.current,
        onProgress: ({ current, total }) => {
          if (!isMountedRef.current) return;
          setUploadProgress({ current, total });
        },
        onStatusChange: (type, state) => {
          if (!isMountedRef.current) return;
          setDocStates((current) => ({ ...current, [type]: state }));
        },
      });

      if (!isMountedRef.current || aborted) {
        return false;
      }

      if (uploaded.length > 0) {
        setLocallyUploadedDocs((current) => {
          const next = new Set(current);
          for (const docType of uploaded) next.add(docType);
          return next;
        });
        setImages((current) => {
          const next = { ...current };
          for (const docType of uploaded) {
            next[docType] = null;
          }
          return next;
        });
      }

      if (failed.length > 0) {
        handleApiError(failed[0]!.error);
        if (isMountedRef.current) {
          onUpdated();
        }
        return false;
      }

      if (isMountedRef.current) {
        if (uploaded.length > 0) {
          setSuccessNotice(translate(locale, 'captainApp.application.uploadSuccessNotice'));
        }
        onUpdated();
      }
      return true;
    } finally {
      if (isMountedRef.current) {
        setUploadProgress(null);
      }
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
      }
    }
  };

  const handleSubmit = async () => {
    await submitGuardRef.current.run(async () => {
      const validation = validateCaptainApplicationSubmission({
        phone,
        fullName,
        nationalId,
        selectedImages: images,
        uploadedDocs: existingDocs,
      });
      if (!validation.valid) {
        if (isMountedRef.current) {
          setError(translate(locale, validation.errorKey));
        }
        return;
      }

      if (isMountedRef.current) {
        setIsSubmitting(true);
        setError(null);
        setSuccessNotice(null);
      }
      try {
        await submitCaptainApplication({
          fullName: validation.normalizedFullName,
          nationalId: validation.normalizedNationalId,
          vehicleType,
        });
        if (!isMountedRef.current) return;
        setHasCreatedApplication(true);
        await runUploadsOnly(images);
      } catch (submitError) {
        handleApiError(submitError);
      } finally {
        if (isMountedRef.current) {
          setIsSubmitting(false);
        }
      }
    });
  };

  const handleRetryRemainingUploads = async () => {
    if (!hasQueuedUploads) return;
    await submitGuardRef.current.run(async () => {
      if (isMountedRef.current) {
        setIsSubmitting(true);
        setError(null);
        setSuccessNotice(null);
      }
      try {
        await runUploadsOnly(images);
      } finally {
        if (isMountedRef.current) {
          setIsSubmitting(false);
        }
      }
    });
  };

  const handleRefreshStatus = async () => {
    if (!onRefreshStatus || isSubmitting || isRefreshingStatus) return;
    await refreshGuardRef.current.run(async () => {
      await onRefreshStatus();
    });
  };

  const documentLabel = (type: CaptainApplicationDocType) => {
    switch (type) {
      case 'NATIONAL_ID_FRONT':
        return translate(locale, 'captainApp.application.frontImage');
      case 'NATIONAL_ID_BACK':
        return translate(locale, 'captainApp.application.backImage');
      case 'PERSONAL_PHOTO':
        return translate(locale, 'captainApp.application.personalPhoto');
    }
  };

  const renderUploadProgressBanner = () =>
    isSubmitting && uploadProgress ? (
      <View testID="captain-upload-progress-banner" style={styles.progressBanner}>
        <Text style={[styles.progressText, textAlignStyle]}>
          {formatUploadProgressLabel(uploadProgress.current, uploadProgress.total, locale)}
        </Text>
      </View>
    ) : null;

  const renderSuccessBanner = () =>
    successNotice && !error ? (
      <View testID="captain-upload-success-banner" style={styles.successBanner}>
        <Text style={[styles.successText, textAlignStyle]}>{successNotice}</Text>
      </View>
    ) : null;

  const renderRefreshStatusButton = () =>
    onRefreshStatus ? (
      <SecondaryButton
        testID="captain-refresh-status-btn"
        label={translate(locale, 'captainApp.application.refreshStatus')}
        loading={isRefreshingStatus}
        disabled={isSubmitting || isRefreshingStatus}
        onPress={() => void handleRefreshStatus()}
      />
    ) : null;

  const renderImagePicker = (type: CaptainApplicationDocType) => {
    const selected = images[type];
    const docState = resolveDocState(type);
    const badge = getUploadStateBadge(docState, locale);
    const conciseName = formatConciseFileName(selected?.fileName);
    return (
      <View key={type} style={styles.imageField}>
        <View style={[styles.imageHeaderRow, { flexDirection: rowLayout.flexDirection }]}>
          <Text style={[styles.docTitle, textAlignStyle]}>{documentLabel(type)}</Text>
          <StatusBadge label={badge.label} tone={badge.tone} />
        </View>
        <SecondaryButton
          testID={`captain-doc-btn-${type}`}
          label={documentLabel(type)}
          selected={docState === 'selected' || docState === 'uploaded'}
          loading={docState === 'uploading'}
          onPress={() => void chooseImage(type)}
          disabled={
            isSubmitting ||
            application?.status === 'UNDER_REVIEW' ||
            application?.status === 'APPROVED'
          }
        />
        {conciseName ? (
          <Text
            testID={`captain-doc-filename-${type}`}
            numberOfLines={1}
            ellipsizeMode="middle"
            style={[styles.fileNameCaption, textAlignStyle]}
          >
            {`${translate(locale, 'captainApp.application.selectedFile')}: ${conciseName}`}
          </Text>
        ) : null}
        {selected?.uri ? (
          <Image source={{ uri: selected.uri }} style={styles.preview} resizeMode="contain" />
        ) : null}
      </View>
    );
  };

  return (
    <View style={styles.container}>
      {isPendingComplete ? (
        <View style={styles.card}>
          <StatusBadge label={statusDisplay.label} tone={statusDisplay.tone} />
          <Text style={[styles.heading, textAlignStyle]}>
            {translate(locale, 'captainApp.application.submittedTitle')}
          </Text>
          <Text style={[styles.body, textAlignStyle]}>
            {translate(locale, 'captainApp.application.submittedHint')}
          </Text>
          <TextField
            testID="captain-app-verified-phone"
            label={translate(locale, 'captainApp.application.verifiedPhone')}
            value={displayedVerifiedPhone}
            editable={false}
            style={[styles.ltrPhoneInput, textAlignStyle]}
          />
          {renderUploadProgressBanner()}
          {renderSuccessBanner()}
          {error ? <ErrorBanner message={error} /> : null}
          <View style={styles.imageButtons}>{REQUIRED_DOC_TYPES.map(renderImagePicker)}</View>
          {hasQueuedUploads ? (
            <PrimaryButton
              testID="captain-upload-replacements-btn"
              label={translate(locale, 'captainApp.application.uploadReplacements')}
              loading={isSubmitting}
              disabled={isSubmitting}
              onPress={() => void handleRetryRemainingUploads()}
            />
          ) : null}
          {renderRefreshStatusButton()}
        </View>
      ) : isUploadOnlyPending ? (
        <View style={styles.card}>
          <StatusBadge label={statusDisplay.label} tone={statusDisplay.tone} />
          <Text style={[styles.heading, textAlignStyle]}>{application?.fullName ?? ''}</Text>
          <Text style={[styles.body, textAlignStyle]}>{uploadOnlyCopy.hint}</Text>
          <TextField
            testID="captain-app-verified-phone"
            label={translate(locale, 'captainApp.application.verifiedPhone')}
            value={displayedVerifiedPhone}
            editable={false}
            style={[styles.ltrPhoneInput, textAlignStyle]}
          />
          {renderUploadProgressBanner()}
          {renderSuccessBanner()}
          {error ? <ErrorBanner message={error} /> : null}
          <View style={styles.imageButtons}>{REQUIRED_DOC_TYPES.map(renderImagePicker)}</View>
          <PrimaryButton
            testID="captain-retry-uploads-btn"
            label={uploadOnlyCopy.buttonLabel}
            loading={isSubmitting}
            disabled={isSubmitting || !hasQueuedUploads}
            onPress={() => void handleRetryRemainingUploads()}
          />
          {renderRefreshStatusButton()}
        </View>
      ) : (
        <View style={styles.card}>
          {application?.status === 'REJECTED' ? (
            <View style={styles.rejected}>
              <StatusBadge label={statusDisplay.label} tone={statusDisplay.tone} />
              {application.rejectionReason ? (
                <Text style={[styles.body, textAlignStyle]}>{application.rejectionReason}</Text>
              ) : null}
            </View>
          ) : null}
          <Text style={[styles.body, textAlignStyle]}>
            {translate(locale, 'captainApp.application.intro')}
          </Text>
          {renderUploadProgressBanner()}
          {renderSuccessBanner()}
          {error ? <ErrorBanner message={error} /> : null}
          <TextField
            testID="captain-app-verified-phone"
            label={translate(locale, 'captainApp.application.verifiedPhone')}
            value={displayedVerifiedPhone}
            editable={false}
            style={[styles.ltrPhoneInput, textAlignStyle]}
          />
          <TextField
            testID="captain-app-fullname-input"
            label={translate(locale, 'captainApp.application.fullName')}
            value={fullName}
            onChangeText={(text) => {
              hasEditedProfileFieldsRef.current = true;
              setFullName(text);
            }}
            maxLength={100}
            editable={!isSubmitting}
          />
          <TextField
            testID="captain-app-nationalid-input"
            label={translate(locale, 'captainApp.application.nationalId')}
            value={nationalId}
            onChangeText={(text) => setNationalId(normalizeNationalIdInput(text).slice(0, 14))}
            keyboardType="number-pad"
            maxLength={14}
            editable={!isSubmitting}
          />
          <Text style={[styles.label, textAlignStyle]}>
            {translate(locale, 'captainApp.application.vehicleType')}
          </Text>
          <View style={[styles.vehicleButtons, { flexDirection: rowLayout.flexDirection }]}>
            {(['MOTORCYCLE', 'TRICYCLE'] as const).map((value) => {
              const isSelected = vehicleType === value;
              return (
                <View key={value} style={styles.vehicleButtonSlot}>
                  <SecondaryButton
                    testID={`captain-vehicle-${value}`}
                    label={translate(
                      locale,
                      value === 'MOTORCYCLE'
                        ? 'captainApp.profile.vehicleMotorcycle'
                        : 'captainApp.profile.vehicleTricycle',
                    )}
                    selected={isSelected}
                    disabled={isSubmitting}
                    onPress={() => {
                      hasEditedProfileFieldsRef.current = true;
                      setVehicleType(value);
                    }}
                  />
                </View>
              );
            })}
          </View>
          <View style={styles.imageButtons}>{REQUIRED_DOC_TYPES.map(renderImagePicker)}</View>
          {hasCreatedApplication && hasFailedUploads && hasQueuedUploads ? (
            <PrimaryButton
              testID="captain-retry-uploads-btn"
              label={translate(locale, 'captainApp.application.retryFailedUploads')}
              loading={isSubmitting}
              disabled={isSubmitting}
              onPress={() => void handleRetryRemainingUploads()}
            />
          ) : null}
          <PrimaryButton
            testID="captain-submit-app-btn"
            label={translate(locale, 'captainApp.application.submit')}
            loading={isSubmitting}
            disabled={isSubmitting || !phone}
            onPress={() => void handleSubmit()}
          />
        </View>
      )}
    </View>
  );
};

export const captainApplicationStyles = StyleSheet.create({
  container: {
    gap: captainTheme.spacing.md,
  },
  card: {
    backgroundColor: captainTheme.colors.surface,
    borderWidth: 1,
    borderColor: captainTheme.colors.border,
    borderRadius: captainTheme.radius.lg,
    padding: captainTheme.spacing.lg,
    gap: captainTheme.spacing.md,
  },
  heading: {
    color: captainTheme.colors.navy,
    fontSize: 18,
    ...captainFont('extraBold'),
  },
  body: {
    color: captainTheme.colors.textMuted,
    fontSize: 14,
    ...captainFont('regular'),
  },
  label: {
    color: captainTheme.colors.navy,
    fontSize: 14,
    ...captainFont('bold'),
  },
  ltrPhoneInput: {
    writingDirection: 'ltr',
  },
  vehicleButtons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: captainTheme.spacing.sm,
  },
  vehicleButtonSlot: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 130,
  },
  imageButtons: {
    gap: captainTheme.spacing.sm,
  },
  imageField: {
    gap: captainTheme.spacing.xs,
  },
  imageHeaderRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: captainTheme.spacing.xs,
  },
  docTitle: {
    color: captainTheme.colors.navy,
    fontSize: 13,
    ...captainFont('semiBold'),
    flexShrink: 1,
  },
  fileNameCaption: {
    color: captainTheme.colors.textMuted,
    fontSize: 12,
    ...captainFont('regular'),
  },
  progressBanner: {
    backgroundColor: '#E3F7F6',
    borderWidth: 1,
    borderColor: captainTheme.colors.turquoise,
    borderRadius: captainTheme.radius.md,
    padding: captainTheme.spacing.sm,
  },
  progressText: {
    color: captainTheme.colors.navy,
    fontSize: 13,
    ...captainFont('bold'),
  },
  successBanner: {
    backgroundColor: '#E6F7EE',
    borderWidth: 1,
    borderColor: captainTheme.colors.green,
    borderRadius: captainTheme.radius.md,
    padding: captainTheme.spacing.sm,
  },
  successText: {
    color: captainTheme.colors.navy,
    fontSize: 13,
    ...captainFont('bold'),
  },
  preview: {
    width: 140,
    height: 110,
    borderRadius: captainTheme.radius.md,
    backgroundColor: captainTheme.colors.background,
  },
  rejected: {
    gap: captainTheme.spacing.sm,
  },
});

const styles = captainApplicationStyles;
