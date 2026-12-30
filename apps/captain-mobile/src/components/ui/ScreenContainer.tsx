import { getDirection } from '@basyta/localization';
import React from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StatusBar, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useCaptainStore } from '../../store/useAppStore';
import { captainTheme } from '../../theme/theme';

interface ScreenContainerProps {
  children: React.ReactNode;
  scrollable?: boolean;
  header?: React.ReactNode;
}

export const ScreenContainer: React.FC<ScreenContainerProps> = ({
  children,
  scrollable = true,
  header,
}) => {
  const locale = useCaptainStore((s) => s.locale);
  const direction = getDirection(locale);

  const content = scrollable ? (
    <ScrollView
      contentContainerStyle={styles.scrollContent}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  ) : (
    <View style={styles.body}>{children}</View>
  );

  return (
    <SafeAreaView style={[styles.safe, { direction }]} edges={['top', 'left', 'right']}>
      <StatusBar
        barStyle="dark-content"
        backgroundColor={captainTheme.colors.background}
      />
      {header}
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {content}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: captainTheme.colors.background,
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    padding: captainTheme.spacing.lg,
    gap: captainTheme.spacing.md,
    flexGrow: 1,
  },
  body: {
    flex: 1,
    padding: captainTheme.spacing.lg,
  },
});
