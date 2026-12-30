import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native';
import { captainFont, captainTheme } from '../../theme/theme';

interface ButtonProps {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  tone?: 'turquoise' | 'green' | 'danger';
  testID?: string;
}

interface SecondaryButtonProps extends Omit<ButtonProps, 'tone'> {
  selected?: boolean;
}

export const PrimaryButton: React.FC<ButtonProps> = ({
  label,
  onPress,
  disabled = false,
  loading = false,
  tone = 'turquoise',
  testID,
}) => {
  const isDisabled = disabled || loading;
  const bg =
    tone === 'green'
      ? captainTheme.colors.green
      : tone === 'danger'
        ? captainTheme.colors.coral
        : captainTheme.colors.turquoise;
  const textColor = tone === 'danger' ? captainTheme.colors.surface : captainTheme.colors.navy;

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      disabled={isDisabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.primary,
        { backgroundColor: bg, opacity: isDisabled ? 0.55 : pressed ? 0.85 : 1 },
      ]}
    >
      {loading ? (
        <ActivityIndicator color={textColor} />
      ) : (
        <Text style={[styles.primaryText, { color: textColor }]}>{label}</Text>
      )}
    </Pressable>
  );
};

export const SecondaryButton: React.FC<SecondaryButtonProps> = ({
  label,
  onPress,
  disabled = false,
  loading = false,
  selected,
  testID,
}) => {
  const isDisabled = disabled || loading;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{
        disabled: isDisabled,
        busy: loading,
        ...(selected !== undefined ? { selected } : {}),
      }}
      disabled={isDisabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.secondary,
        selected ? styles.secondarySelected : null,
        { opacity: isDisabled ? 0.55 : pressed ? 0.8 : 1 },
      ]}
    >
      {loading ? (
        <ActivityIndicator color={captainTheme.colors.navy} />
      ) : (
        <Text style={[styles.secondaryText, selected ? styles.secondaryTextSelected : null]}>
          {label}
        </Text>
      )}
    </Pressable>
  );
};

const styles = StyleSheet.create({
  primary: {
    minHeight: 48,
    borderRadius: captainTheme.radius.md,
    paddingHorizontal: captainTheme.spacing.lg,
    paddingVertical: captainTheme.spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: {
    fontSize: 15,
    ...captainFont('extraBold'),
  },
  secondary: {
    minHeight: 48,
    borderRadius: captainTheme.radius.md,
    borderWidth: 1,
    borderColor: captainTheme.colors.border,
    backgroundColor: captainTheme.colors.surface,
    paddingHorizontal: captainTheme.spacing.lg,
    paddingVertical: captainTheme.spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondarySelected: {
    borderWidth: 2,
    borderColor: captainTheme.colors.turquoise,
    backgroundColor: '#E3F7F6',
  },
  secondaryText: {
    color: captainTheme.colors.navy,
    fontSize: 15,
    ...captainFont('bold'),
  },
  secondaryTextSelected: {
    color: captainTheme.colors.navy,
    ...captainFont('extraBold'),
  },
});
