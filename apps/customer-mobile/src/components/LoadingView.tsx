import { translate } from '@basyta/localization';
import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useCustomerStore } from '../store/useAppStore';
import { customerTheme } from '../theme/theme';

export const LoadingView: React.FC = () => {
  const locale = useCustomerStore((s) => s.locale);
  return (
    <View style={styles.container}>
      <ActivityIndicator size="large" color={customerTheme.colors.turquoise} />
      <Text style={styles.text}>{translate(locale, 'common.loading')}</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: customerTheme.colors.background,
    padding: customerTheme.spacing.lg,
  },
  text: {
    marginTop: customerTheme.spacing.md,
    color: customerTheme.colors.textPrimary,
    fontSize: customerTheme.typography.sizes.body,
  },
});
