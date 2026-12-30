import { translate } from '@basyta/localization';
import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useCaptainStore } from '../store/useAppStore';
import { captainFont, captainTheme } from '../theme/theme';

export const LoadingView: React.FC = () => {
  const locale = useCaptainStore((s) => s.locale);
  return (
    <View style={styles.container}>
      <ActivityIndicator size="large" color={captainTheme.colors.navy} />
      <Text style={styles.text}>{translate(locale, 'common.loading')}</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: captainTheme.colors.background,
    padding: captainTheme.spacing.lg,
  },
  text: {
    marginTop: captainTheme.spacing.md,
    color: captainTheme.colors.textPrimary,
    fontSize: captainTheme.typography.sizes.body,
    ...captainFont('regular'),
  },
});
