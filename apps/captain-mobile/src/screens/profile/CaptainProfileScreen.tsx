import { translate } from '@basyta/localization';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useEffect, useState } from 'react';
import { Modal, StyleSheet, Text, View } from 'react-native';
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
import { CaptainApplicationForm } from './CaptainApplicationForm';
import { CaptainApprovalStatus, useCaptainStore } from '../../store/useAppStore';
import { captainTheme } from '../../theme/theme';

function getApprovalTone(status: CaptainApprovalStatus): BadgeTone {
  switch (status) {
    case 'APPROVED':
      return 'green';
    case 'PENDING':
      return 'golden';
    case 'REJECTED':
    case 'SUSPENDED':
      return 'coral';
  }
}

function getApprovalLabel(status: CaptainApprovalStatus, locale: 'ar' | 'en'): string {
  switch (status) {
    case 'APPROVED':
      return translate(locale, 'captainApp.profile.statusApproved');
    case 'PENDING':
      return translate(locale, 'captainApp.profile.statusPending');
    case 'REJECTED':
      return translate(locale, 'captainApp.profile.statusRejected');
    case 'SUSPENDED':
      return translate(locale, 'captainApp.profile.statusSuspended');
  }
}

export const CaptainProfileScreen: React.FC = () => {
  const { locale, toggleLocale, accessToken, setCaptainProfile } = useCaptainStore();
  const queryClient = useQueryClient();
  const [confirmLogoutOpen, setConfirmLogoutOpen] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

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
              value={profileQuery.data.availability}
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

      <Modal
        visible={confirmLogoutOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setConfirmLogoutOpen(false)}
      >
        <View style={styles.modalBackdrop}>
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
    fontWeight: '800',
    fontFamily: 'Cairo',
  },
  hint: {
    color: captainTheme.colors.textMuted,
    fontSize: 13,
    fontFamily: 'Cairo',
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
    fontWeight: '800',
    fontFamily: 'Cairo',
  },
  modalBody: {
    color: captainTheme.colors.textMuted,
    fontSize: 14,
    fontFamily: 'Cairo',
  },
  modalActions: {
    gap: captainTheme.spacing.sm,
  },
});
