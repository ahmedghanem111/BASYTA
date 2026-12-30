import { DEFAULT_LOCALE, isRtl, SupportedLocale } from '@basyta/localization';
import {
  CaptainApprovalStatus as SharedCaptainApprovalStatus,
  CaptainAvailability as SharedCaptainAvailability,
  ServiceType,
  VehicleType as SharedVehicleType,
} from '@basyta/shared-types';
import { I18nManager } from 'react-native';
import { create } from 'zustand';
import { TrackingUiState } from '../tracking/adaptiveLocationCollector';

export type CaptainSessionStatus =
  | 'UNAUTHENTICATED'
  | 'AUTHENTICATED'
  | 'UNKNOWN_REFRESH_RESULT';

export type CaptainSessionNotice =
  | 'UNKNOWN_REFRESH_RESULT'
  | 'SERVER_LOGOUT_UNCONFIRMED'
  | null;

export type CaptainApprovalStatus = `${SharedCaptainApprovalStatus}`;
export type CaptainAvailability = `${SharedCaptainAvailability}`;
export type CaptainVehicleType = `${SharedVehicleType}`;

export interface CaptainProfileUserDto {
  id: string;
  phone: string | null;
  status: string;
  preferredLang: string;
}

export interface CaptainProfileDocumentDto {
  id: string;
  captainId: string;
  docType: string;
  verificationStatus: string;
  createdAt?: string;
}

export interface CaptainProfileActiveAssignmentDto {
  captainId: string;
  orderType: ServiceType;
  orderId: string;
  assignedAt?: string;
}

export interface CaptainProfileDto {
  userId: string;
  fullName: string | null;
  vehicleType: CaptainVehicleType;
  approvalStatus: CaptainApprovalStatus;
  availability: CaptainAvailability;
  rejectionReason: string | null;
  ratingAvg: string;
  user?: CaptainProfileUserDto;
  documents?: CaptainProfileDocumentDto[];
  activeAssignment?: CaptainProfileActiveAssignmentDto | null;
}

interface CaptainAppState {
  locale: SupportedLocale;
  isBootstrapping: boolean;
  captainId: string | null;
  accessToken: string | null;
  refreshToken: string | null;
  sessionStatus: CaptainSessionStatus;
  sessionEpoch: number;
  sessionNotice: CaptainSessionNotice;
  captainProfile: CaptainProfileDto | null;
  trackingState: TrackingUiState;
  trackingReason: string | null;
  activeTrackingSessionId: string | null;
  setLocale: (locale: SupportedLocale) => void;
  toggleLocale: () => void;
  setBootstrapping: (value: boolean) => void;
  setAccessToken: (token: string | null) => void;
  setAuthSession: (captainId: string | null, token: string | null) => void;
  setAuthenticatedSession: (params: {
    captainId: string;
    accessToken: string;
    refreshToken: string | null;
  }) => void;
  markUnknownRefreshResult: (expectedEpoch: number) => void;
  setSessionNotice: (notice: CaptainSessionNotice) => void;
  setCaptainProfile: (profile: CaptainProfileDto | null) => void;
  clearSession: (notice?: CaptainSessionNotice) => void;
  setTrackingStatus: (state: TrackingUiState, reason: string | null, sessionId: string | null) => void;
}

export const useCaptainStore = create<CaptainAppState>((set, get) => ({
  locale: DEFAULT_LOCALE,
  isBootstrapping: false,
  captainId: null,
  accessToken: null,
  refreshToken: null,
  sessionStatus: 'UNAUTHENTICATED',
  sessionEpoch: 0,
  sessionNotice: null,
  captainProfile: null,
  trackingState: 'TERMINAL',
  trackingReason: null,
  activeTrackingSessionId: null,
  setLocale: (locale) => {
    const shouldBeRtl = isRtl(locale);
    if (typeof I18nManager?.allowRTL === 'function') {
      I18nManager.allowRTL(shouldBeRtl);
      I18nManager.forceRTL(shouldBeRtl);
    }
    set({ locale });
  },
  toggleLocale: () => {
    const next: SupportedLocale = get().locale === 'ar' ? 'en' : 'ar';
    get().setLocale(next);
  },
  setBootstrapping: (isBootstrapping) => set({ isBootstrapping }),
  setAccessToken: (accessToken) =>
    set((state) => ({
      accessToken,
      sessionStatus: accessToken ? 'AUTHENTICATED' : 'UNAUTHENTICATED',
      sessionEpoch: state.sessionEpoch + 1,
    })),
  setAuthSession: (captainId, accessToken) =>
    set((state) => ({
      captainId,
      accessToken,
      sessionStatus: captainId && accessToken ? 'AUTHENTICATED' : 'UNAUTHENTICATED',
      sessionNotice: null,
      sessionEpoch: state.sessionEpoch + 1,
    })),
  setAuthenticatedSession: ({ captainId, accessToken, refreshToken }) =>
    set((state) => ({
      captainId,
      accessToken,
      refreshToken,
      sessionStatus: 'AUTHENTICATED',
      sessionNotice: null,
      sessionEpoch: state.sessionEpoch + 1,
    })),
  markUnknownRefreshResult: (expectedEpoch) => {
    if (get().sessionEpoch !== expectedEpoch) return;
    set({
      accessToken: null,
      sessionStatus: 'UNKNOWN_REFRESH_RESULT',
      sessionNotice: 'UNKNOWN_REFRESH_RESULT',
    });
  },
  setSessionNotice: (sessionNotice) => set({ sessionNotice }),
  setCaptainProfile: (captainProfile) => set({ captainProfile }),
  clearSession: (notice = null) =>
    set((state) => ({
      captainId: null,
      accessToken: null,
      refreshToken: null,
      captainProfile: null,
      sessionStatus: 'UNAUTHENTICATED',
      sessionNotice: notice,
      sessionEpoch: state.sessionEpoch + 1,
    })),
  setTrackingStatus: (trackingState, trackingReason, activeTrackingSessionId) =>
    set({ trackingState, trackingReason, activeTrackingSessionId }),
}));
