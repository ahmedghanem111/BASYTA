import { translate } from '@basyta/localization';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Modal, StyleSheet, Text, View } from 'react-native';
import {
  BadgeTone,
  BasytaHeader,
  ErrorBanner,
  LoadingState,
  PrimaryButton,
  ScreenContainer,
  SecondaryButton,
  SectionHeader,
  StatCard,
  StatusBadge,
} from '../../components/ui';
import {
  CaptainApiError,
  fetchCaptainApplication,
  fetchCaptainProfile,
  logoutCaptainSession,
} from '../../lib/apiClient';
import {
  CaptainApprovalStatus,
  CaptainAvailability,
  CaptainProfileDto,
  useCaptainStore,
} from '../../store/useAppStore';
import { captainFont, captainTheme } from '../../theme/theme';
import { CaptainApplicationForm, createSingleFlightGuard } from './CaptainApplicationForm';

export async function refreshCaptainApplicationStatus(params: {
  guard: ReturnType<typeof createSingleFlightGuard>;
  refetchProfile: () => Promise<{ data?: CaptainProfileDto | null }>;
  refetchApplication: () => Promise<unknown>;
}): Promise<'IGNORED' | 'APPROVED_PROFILE_LOADED' | 'APPLICATION_REFRESHED'> {
  const result = await params.guard.run(async () => {
    const profileResult = await params.refetchProfile();
    if (profileResult?.data) {
      return 'APPROVED_PROFILE_LOADED' as const;
    }
    await params.refetchApplication();
    return 'APPLICATION_REFRESHED' as const;
  });
  return result.executed ? result.value : 'IGNORED';
}

export function getApprovalTone(status: CaptainApprovalStatus | string): BadgeTone {
  switch (status) {
    case 'APPROVED':
      return 'green';
    case 'PENDING':
    case 'UNDER_REVIEW':
      return 'golden';
    case 'REJECTED':
    case 'SUSPENDED':
      return 'coral';
    default:
      return 'neutral';
  }
}

export function getApprovalLabel(
  status: CaptainApprovalStatus | string,
  locale: 'ar' | 'en',
): string {
  switch (status) {
    case 'APPROVED':
      return translate(locale, 'captainApp.profile.statusApproved');
    case 'PENDING':
      return translate(locale, 'captainApp.profile.statusPending');
    case 'UNDER_REVIEW':
      return translate(locale, 'captainApp.profile.statusUnderReview');
    case 'REJECTED':
      return translate(locale, 'captainApp.profile.statusRejected');
    case 'SUSPENDED':
      return translate(locale, 'captainApp.profile.statusSuspended');
    default:
      return translate(locale, 'captainApp.profile.statusUnknown');
  }
}

export function getAvailabilityLabel(
  availability: CaptainAvailability | string,
  locale: 'ar' | 'en',
): string {
  switch (availability) {
    case 'AVAILABLE':
      return translate(locale, 'captainApp.profile.availabilityAvailable');
    case 'UNAVAILABLE':
      return translate(locale, 'captainApp.profile.availabilityUnavailable');
    default:
      return translate(locale, 'captainApp.profile.statusUnknown');
  }
}

export const CaptainProfileScreen: React.FC = () => {
  const { locale, toggleLocale, accessToken, setCaptainProfile } = useCaptainStore();
  const queryClient = useQueryClient();
  const [confirmLogoutOpen, setConfirmLogoutOpen] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const refreshGuardRef = useRef(createSingleFlightGuard());

  const profileQuery = useQuery({
    queryKey: ['captain', 'profile'],
    queryFn: fetchCaptainProfile,
    enabled: Boolean(accessToken),
    retry: false,
  });
  const isNotSubmitted =
    profileQuery.isError &&
    ((profileQuery.error as CaptainApiError)?.status === 404 ||
      (profileQuery.error as CaptainApiError)?.code === 'CAPTAIN_PROFILE_NOT_FOUND');
  const applicationQuery = useQuery({
    queryKey: ['captain', 'application'],
    queryFn: fetchCaptainApplication,
    enabled: Boolean(accessToken) && isNotSubmitted,
    retry: false,
  });

  useEffect(() => {
    if (profileQuery.data) {
      setCaptainProfile(profileQuery.data);
    }
  }, [profileQuery.data, setCaptainProfile]);

  useEffect(() => {
    if (!isNotSubmitted || typeof Keyboard?.addListener !== 'function') {
      setKeyboardHeight(0);
      return;
    }
    const showSub = Keyboard.addListener('keyboardDidShow', (event) => {
      setKeyboardHeight(event?.endCoordinates?.height ?? 0);
    });
    const hideSub = Keyboard.addListener('keyboardDidHide', () => {
      setKeyboardHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [isNotSubmitted]);

  const handleRefreshApplicationStatus = useCallback(async () => {
    await refreshCaptainApplicationStatus({
      guard: refreshGuardRef.current,
      refetchProfile: () => profileQuery.refetch(),
      refetchApplication: () => applicationQuery.refetch(),
    });
  }, [profileQuery, applicationQuery]);

  const handleApplicationApproved = useCallback(() => {
    void profileQuery.refetch();
  }, [profileQuery]);

  const handleConfirmLogout = async () => {
    setIsLoggingOut(true);
    try {
      await logoutCaptainSession();
      queryClient.clear();
    } finally {
      setIsLoggingOut(false);
      setConfirmLogoutOpen(false);
    }
  };

  return (
    <ScreenContainer
      header={
        <BasytaHeader title={translate(locale, 'captainApp.profile.title')} showLanguageToggle />
      }
    >
      {profileQuery.isLoading ? (
        <LoadingState label={translate(locale, 'common.loading')} />
      ) : isNotSubmitted ? (
        applicationQuery.isLoading ? (
          <LoadingState label={translate(locale, 'common.loading')} />
        ) : applicationQuery.isError ? (
          <ErrorBanner
            message={translate(locale, 'common.errorGeneric')}
            retryLabel={translate(locale, 'captainApp.profile.retry')}
            onRetry={() => void applicationQuery.refetch()}
          />
        ) : (
          <CaptainApplicationForm
            application={applicationQuery.data?.application ?? null}
            phone={applicationQuery.data?.phone ?? null}
            onUpdated={() => void applicationQuery.refetch()}
            onApproved={handleApplicationApproved}
            onRefreshStatus={handleRefreshApplicationStatus}
            isRefreshingStatus={profileQuery.isFetching || applicationQuery.isFetching}
          />
        )
      ) : profileQuery.isError ? (
        <ErrorBanner
          message={translate(locale, 'common.errorGeneric')}
          retryLabel={translate(locale, 'captainApp.profile.retry')}
          onRetry={() => void profileQuery.refetch()}
        />
      ) : profileQuery.data ? (
        <View style={styles.section}>
          <View style={styles.profileCard}>
            <Text style={styles.name}>
              {profileQuery.data.fullName ?? translate(locale, 'captainApp.home.welcome')}
            </Text>
            <StatusBadge
              label={getApprovalLabel(profileQuery.data.approvalStatus, locale)}
              tone={getApprovalTone(profileQuery.data.approvalStatus)}
            />
            {profileQuery.data.approvalStatus === 'REJECTED' &&
            profileQuery.data.rejectionReason ? (
              <View style={styles.rejectionBox}>
                <Text style={styles.rejectionTitle}>
                  {translate(locale, 'captainApp.profile.rejectionReason')}
                </Text>
                <Text style={styles.rejectionBody}>{profileQuery.data.rejectionReason}</Text>
              </View>
            ) : null}
            {profileQuery.data.approvalStatus !== 'APPROVED' ? (
              <Text style={styles.hint}>
                {translate(locale, 'captainApp.profile.profilePendingHint')}
              </Text>
            ) : null}
          </View>

          <View style={styles.grid}>
            <StatCard
              label={translate(locale, 'captainApp.profile.vehicleType')}
              value={
                profileQuery.data.vehicleType === 'TRICYCLE'
                  ? translate(locale, 'captainApp.profile.vehicleTricycle')
                  : translate(locale, 'captainApp.profile.vehicleMotorcycle')
              }
            />
            <StatCard
              label={translate(locale, 'captainApp.profile.availabilityStatus')}
              value={getAvailabilityLabel(profileQuery.data.availability, locale)}
            />
            <StatCard
              label={translate(locale, 'captainApp.profile.rating')}
              value={profileQuery.data.ratingAvg}
            />
          </View>
        </View>
      ) : null}

      <View style={styles.settingsCard}>
        <SectionHeader title={translate(locale, 'captainApp.profile.language')} />
        <SecondaryButton
          testID="captain-profile-lang-btn"
          label={translate(locale, 'common.switchLanguage')}
          onPress={toggleLocale}
        />
        <PrimaryButton
          testID="captain-logout-btn"
          label={translate(locale, 'captainApp.profile.logout')}
          tone="danger"
          onPress={() => setConfirmLogoutOpen(true)}
        />
      </View>

      {isNotSubmitted && keyboardHeight > 0 ? (
        <View
          testID="captain-application-keyboard-spacer"
          style={{ height: keyboardHeight + captainTheme.spacing.lg }}
        />
      ) : null}

      <Modal
        visible={confirmLogoutOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setConfirmLogoutOpen(false)}
      >
        <View style={styles.modalBackdrop} accessibilityViewIsModal>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>
              {translate(locale, 'captainApp.profile.logoutConfirmTitle')}
            </Text>
            <Text style={styles.modalBody}>
              {translate(locale, 'captainApp.profile.logoutConfirmBody')}
            </Text>
            <View style={styles.modalActions}>
              <SecondaryButton
                label={translate(locale, 'captainApp.profile.cancel')}
                disabled={isLoggingOut}
                onPress={() => setConfirmLogoutOpen(false)}
              />
              <PrimaryButton
                testID="captain-confirm-logout-btn"
                label={translate(locale, 'captainApp.profile.confirm')}
                tone="danger"
                loading={isLoggingOut}
                onPress={() => void handleConfirmLogout()}
              />
            </View>
          </View>
        </View>
      </Modal>
    </ScreenContainer>
  );
};

const styles = StyleSheet.create({
  section: {
    gap: captainTheme.spacing.md,
  },
  profileCard: {
    backgroundColor: captainTheme.colors.surface,
    borderWidth: 1,
    borderColor: captainTheme.colors.border,
    borderRadius: captainTheme.radius.lg,
    padding: captainTheme.spacing.lg,
    gap: captainTheme.spacing.xs,
  },
  name: {
    color: captainTheme.colors.navy,
    fontSize: 20,
    ...captainFont('extraBold'),
  },
  rejectionBox: {
    backgroundColor: '#FFF5F5',
    borderWidth: 1,
    borderColor: captainTheme.colors.coral,
    borderRadius: captainTheme.radius.md,
    padding: captainTheme.spacing.sm,
    marginTop: captainTheme.spacing.xs,
    gap: 2,
  },
  rejectionTitle: {
    color: captainTheme.colors.coralDark,
    fontSize: 13,
    ...captainFont('bold'),
  },
  rejectionBody: {
    color: captainTheme.colors.textPrimary,
    fontSize: 13,
    ...captainFont('regular'),
  },
  hint: {
    color: captainTheme.colors.textMuted,
    fontSize: 13,
    ...captainFont('regular'),
    marginTop: 4,
  },
  grid: {
    gap: captainTheme.spacing.sm,
  },
  settingsCard: {
    backgroundColor: captainTheme.colors.surface,
    borderWidth: 1,
    borderColor: captainTheme.colors.border,
    borderRadius: captainTheme.radius.lg,
    padding: captainTheme.spacing.lg,
    gap: captainTheme.spacing.sm,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(18, 54, 83, 0.5)',
    justifyContent: 'center',
    padding: captainTheme.spacing.lg,
  },
  modalCard: {
    backgroundColor: captainTheme.colors.surface,
    borderRadius: captainTheme.radius.lg,
    padding: captainTheme.spacing.lg,
    gap: captainTheme.spacing.md,
  },
  modalTitle: {
    color: captainTheme.colors.navy,
    fontSize: 18,
    ...captainFont('extraBold'),
  },
  modalBody: {
    color: captainTheme.colors.textMuted,
    fontSize: 14,
    ...captainFont('regular'),
  },
  modalActions: {
    gap: captainTheme.spacing.sm,
  },
});
