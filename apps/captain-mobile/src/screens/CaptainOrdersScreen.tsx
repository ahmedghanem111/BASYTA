import { translate } from '@basyta/localization';
import { ServiceType } from '@basyta/shared-types';
import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  CaptainActiveAssignmentDto,
  CaptainOrderOfferDto,
  fetchCaptainOffers,
} from '../orders/captainOrdersApi';
import { useCaptainStore } from '../store/useAppStore';
import { captainFont, captainTheme } from '../theme/theme';
import {
  getOrCreateOrderLifecycleController,
  runStartupRecoveryIfAuthenticated,
} from '../tracking/trackingRuntime';

export const CaptainOrdersScreen: React.FC = () => {
  const { locale, captainId, accessToken, trackingState, activeTrackingSessionId } =
    useCaptainStore();
  const [assignment, setAssignment] = useState<CaptainActiveAssignmentDto | null>(null);
  const [offers, setOffers] = useState<CaptainOrderOfferDto[]>([]);
  const [errorText, setErrorText] = useState<string | null>(null);

  const refreshOrders = useCallback(async () => {
    if (!accessToken || !captainId) return;
    try {
      setErrorText(null);
      await runStartupRecoveryIfAuthenticated();
      const lifecycle = getOrCreateOrderLifecycleController();
      const active = await lifecycle.syncActiveAssignment(captainId, locale);
      setAssignment(active);
      if (!active) {
        const pendingOffers = await fetchCaptainOffers();
        setOffers(pendingOffers);
      } else {
        setOffers([]);
      }
    } catch {
      setErrorText(translate(locale, 'common.errorGeneric'));
    }
  }, [accessToken, captainId, locale]);

  useEffect(() => {
    void refreshOrders();
  }, [refreshOrders]);

  const handleAccept = async (offer: CaptainOrderOfferDto) => {
    if (!captainId) return;
    const lifecycle = getOrCreateOrderLifecycleController();
    const accepted = await lifecycle.acceptOfferAndStartTracking(
      offer.orderType,
      offer.orderId,
      captainId,
      locale,
    );
    setAssignment(accepted);
    setOffers([]);
  };

  const handleComplete = async () => {
    if (!assignment || !captainId) return;
    const lifecycle = getOrCreateOrderLifecycleController();
    const nextStatus = assignment.orderType === ServiceType.RIDE ? 'COMPLETED' : 'DELIVERED';
    await lifecycle.transitionOrderStatus(
      assignment.orderType,
      assignment.orderId,
      nextStatus,
      captainId,
      true,
      locale,
    );
    setAssignment(null);
  };

  return (
    <View style={styles.container}>
      <Text style={styles.title}>{translate(locale, 'captainApp.title')}</Text>
      <Text style={styles.meta}>
        {trackingState} {activeTrackingSessionId ? `(${activeTrackingSessionId})` : ''}
      </Text>
      {errorText ? <Text style={styles.error}>{errorText}</Text> : null}
      {assignment ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>
            {assignment.orderType} — {assignment.status}
          </Text>
          <Pressable onPress={() => void handleComplete()} style={styles.button}>
            <Text style={styles.buttonText}>{translate(locale, 'services.ride')}</Text>
          </Pressable>
        </View>
      ) : (
        offers.map((offer) => (
          <View key={`${offer.orderType}:${offer.orderId}`} style={styles.card}>
            <Text style={styles.cardTitle}>
              {offer.orderType} — {offer.orderId}
            </Text>
            <Pressable onPress={() => void handleAccept(offer)} style={styles.button}>
              <Text style={styles.buttonText}>{translate(locale, 'common.retry')}</Text>
            </Pressable>
          </View>
        ))
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: captainTheme.spacing.lg,
    backgroundColor: captainTheme.colors.background,
  },
  title: {
    fontSize: captainTheme.typography.sizes.heading,
    ...captainFont('bold'),
    color: captainTheme.colors.navy,
    marginBottom: captainTheme.spacing.sm,
  },
  meta: {
    fontSize: captainTheme.typography.sizes.body,
    ...captainFont('regular'),
    color: captainTheme.colors.textPrimary,
    marginBottom: captainTheme.spacing.md,
  },
  error: {
    color: '#B91C1C',
    ...captainFont('semiBold'),
    marginBottom: captainTheme.spacing.md,
  },
  card: {
    backgroundColor: captainTheme.colors.surface,
    borderRadius: captainTheme.radii.md,
    padding: captainTheme.spacing.md,
    marginBottom: captainTheme.spacing.md,
  },
  cardTitle: {
    fontSize: captainTheme.typography.sizes.subtitle,
    ...captainFont('semiBold'),
    color: captainTheme.colors.navy,
    marginBottom: captainTheme.spacing.sm,
  },
  button: {
    minHeight: captainTheme.spacing.minTouchTarget,
    backgroundColor: captainTheme.colors.turquoise,
    borderRadius: captainTheme.radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: {
    color: captainTheme.colors.navy,
    ...captainFont('bold'),
  },
});
