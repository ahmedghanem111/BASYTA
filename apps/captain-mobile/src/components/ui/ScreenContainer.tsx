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
  scrollViewRef?: React.RefObject<ScrollView>;
}

export function resolveScreenStatusBarConfig(hasHeader: boolean): {
  backgroundColor: string;
  barStyle: 'light-content' | 'dark-content';
} {
  return hasHeader
    ? {
        backgroundColor: captainTheme.colors.navy,
        barStyle: 'light-content',
      }
    : {
        backgroundColor: captainTheme.colors.background,
        barStyle: 'dark-content',
      };
}

export const ScreenContainer: React.FC<ScreenContainerProps> = ({
  children,
  scrollable = true,
  header,
  scrollViewRef,
}) => {
  const locale = useCaptainStore((s) => s.locale);
  const direction = getDirection(locale);

  const content = scrollable ? (
    <ScrollView
      ref={scrollViewRef}
      contentContainerStyle={styles.scrollContent}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  ) : (
    <View style={styles.body}>{children}</View>
  );

  const statusBarConfig = resolveScreenStatusBarConfig(Boolean(header));

  return (
    <View style={[styles.root, { direction }]}>
      <StatusBar
        barStyle={statusBarConfig.barStyle}
        backgroundColor={statusBarConfig.backgroundColor}
      />
      <SafeAreaView
        style={{ backgroundColor: statusBarConfig.backgroundColor }}
        edges={['top', 'left', 'right']}
      >
        {header}
      </SafeAreaView>
      <SafeAreaView style={styles.contentSafe} edges={['left', 'right']}>
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          {content}
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: captainTheme.colors.background,
  },
  contentSafe: {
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
