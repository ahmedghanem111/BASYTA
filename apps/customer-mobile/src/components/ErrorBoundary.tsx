import { translate } from '@basyta/localization';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useCustomerStore } from '../store/useAppStore';
import { customerTheme } from '../theme/theme';

interface State {
  hasError: boolean;
}

export class CustomerErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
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
  const locale = useCustomerStore((s) => s.locale);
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
    backgroundColor: customerTheme.colors.background,
    padding: customerTheme.spacing.xl,
  },
  message: {
    color: customerTheme.colors.coral,
    fontSize: customerTheme.typography.sizes.subtitle,
    textAlign: 'center',
    marginBottom: customerTheme.spacing.lg,
  },
  button: {
    minHeight: customerTheme.spacing.minTouchTarget,
    paddingHorizontal: customerTheme.spacing.xl,
    justifyContent: 'center',
    borderRadius: customerTheme.radii.md,
    backgroundColor: customerTheme.colors.turquoise,
  },
  buttonText: {
    color: customerTheme.colors.navy,
    fontWeight: '700',
  },
});
