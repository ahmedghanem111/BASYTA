import { translate } from '@basyta/localization';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useCaptainStore } from '../store/useAppStore';
import { captainFont, captainTheme } from '../theme/theme';

interface State {
  hasError: boolean;
}

export class CaptainErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return <ErrorFallback onRetry={() => this.setState({ hasError: false })} />;
    }
    return this.props.children;
  }
}

function ErrorFallback({ onRetry }: { onRetry: () => void }) {
  const locale = useCaptainStore((s) => s.locale);
  return (
    <View style={styles.container}>
      <Text style={styles.message}>{translate(locale, 'common.errorGeneric')}</Text>
      <Pressable onPress={onRetry} style={styles.button}>
        <Text style={styles.buttonText}>{translate(locale, 'common.retry')}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: captainTheme.colors.background,
    padding: captainTheme.spacing.xl,
  },
  message: {
    color: captainTheme.colors.coral,
    fontSize: captainTheme.typography.sizes.subtitle,
    textAlign: 'center',
    marginBottom: customerSpacingFallback(),
    ...captainFont('semiBold'),
  },
  button: {
    minHeight: captainTheme.spacing.minTouchTarget,
    paddingHorizontal: captainTheme.spacing.xl,
    justifyContent: 'center',
    borderRadius: captainTheme.radii.md,
    backgroundColor: captainTheme.colors.turquoise,
  },
  buttonText: {
    color: captainTheme.colors.navy,
    ...captainFont('bold'),
  },
});

function customerSpacingFallback(): number {
  return captainTheme.spacing.lg;
}
