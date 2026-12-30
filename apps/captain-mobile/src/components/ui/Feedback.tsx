import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { captainTheme } from '../../theme/theme';
import { PrimaryButton, SecondaryButton } from './Buttons';

export const EmptyState: React.FC<{ title: string; description?: string }> = ({
  title,
  description,
}) => (
  <View style={styles.emptyCard}>
    <Text style={styles.emptyTitle}>{title}</Text>
    {description ? <Text style={styles.emptyBody}>{description}</Text> : null}
  </View>
);

export const ErrorBanner: React.FC<{
  message: string;
  retryLabel?: string;
  onRetry?: () => void;
}> = ({ message, retryLabel, onRetry }) => (
  <View style={styles.errorCard} accessibilityRole="alert">
    <Text style={styles.errorText}>{message}</Text>
    {onRetry && retryLabel ? (
      <SecondaryButton label={retryLabel} onPress={onRetry} />
    ) : null}
  </View>
);

export const OfflineBanner: React.FC<{ message: string; actionLabel?: string; onAction?: () => void }> = ({
  message,
  actionLabel,
  onAction,
}) => (
  <View style={styles.offlineCard}>
    <Text style={styles.offlineText}>{message}</Text>
    {actionLabel && onAction ? (
      <PrimaryButton label={actionLabel} tone="danger" onPress={onAction} />
    ) : null}
  </View>
);

export const LoadingState: React.FC<{ label?: string }> = ({ label }) => (
  <View style={styles.loadingCard}>
    <ActivityIndicator size="large" color={captainTheme.colors.navy} />
    {label ? <Text style={styles.loadingText}>{label}</Text> : null}
  </View>
);

const styles = StyleSheet.create({
  emptyCard: {
    backgroundColor: captainTheme.colors.surface,
    borderWidth: 1,
    borderColor: captainTheme.colors.border,
    borderRadius: captainTheme.radius.lg,
    padding: captainTheme.spacing.lg,
    alignItems: 'center',
    gap: captainTheme.spacing.xs,
  },
  emptyTitle: {
    color: captainTheme.colors.navy,
    fontSize: 16,
    fontWeight: '700',
    fontFamily: 'Cairo',
    textAlign: 'center',
  },
  emptyBody: {
    color: captainTheme.colors.textMuted,
    fontSize: 14,
    fontFamily: 'Cairo',
    textAlign: 'center',
  },
  errorCard: {
    backgroundColor: '#FFF5F5',
    borderWidth: 1,
    borderColor: captainTheme.colors.coral,
    borderRadius: captainTheme.radius.md,
    padding: captainTheme.spacing.md,
    gap: captainTheme.spacing.sm,
  },
  errorText: {
    color: captainTheme.colors.coralDark,
    fontSize: 14,
    fontWeight: '700',
    fontFamily: 'Cairo',
  },
  offlineCard: {
    backgroundColor: '#FEF4E6',
    borderWidth: 1,
    borderColor: captainTheme.colors.golden,
    borderRadius: captainTheme.radius.md,
    padding: captainTheme.spacing.md,
    gap: captainTheme.spacing.sm,
  },
  offlineText: {
    color: captainTheme.colors.navy,
    fontSize: 14,
    fontWeight: '700',
    fontFamily: 'Cairo',
  },
  loadingCard: {
    padding: captainTheme.spacing.xl,
    alignItems: 'center',
    justifyContent: 'center',
    gap: captainTheme.spacing.sm,
  },
  loadingText: {
    color: captainTheme.colors.textMuted,
    fontSize: 14,
    fontFamily: 'Cairo',
  },
});
