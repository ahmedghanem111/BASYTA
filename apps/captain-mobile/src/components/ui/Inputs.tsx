import React from 'react';
import { StyleSheet, Text, TextInput, TextInputProps, View } from 'react-native';
import { captainTheme } from '../../theme/theme';

interface TextFieldProps extends TextInputProps {
  label: string;
  prefix?: string;
  errorText?: string | null;
}

export const TextField: React.FC<TextFieldProps> = ({
  label,
  prefix,
  errorText,
  style,
  ...rest
}) => (
  <View style={styles.group}>
    <Text style={styles.label}>{label}</Text>
    <View style={[styles.inputRow, errorText ? styles.inputError : null]}>
      {prefix ? <Text style={styles.prefix}>{prefix}</Text> : null}
      <TextInput
        placeholderTextColor={captainTheme.colors.textSecondary}
        style={[styles.input, style]}
        {...rest}
      />
    </View>
    {errorText ? <Text style={styles.error}>{errorText}</Text> : null}
  </View>
);

interface OtpInputProps {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  errorText?: string | null;
  editable?: boolean;
  testID?: string;
}

export const OtpInput: React.FC<OtpInputProps> = ({
  label,
  value,
  onChangeText,
  errorText,
  editable = true,
  testID,
}) => (
  <View style={styles.group}>
    <Text style={styles.label}>{label}</Text>
    <TextInput
      testID={testID}
      value={value}
      onChangeText={(text) => onChangeText(text.replace(/\D/g, '').slice(0, 4))}
      keyboardType="number-pad"
      maxLength={4}
      editable={editable}
      placeholder="••••"
      placeholderTextColor={captainTheme.colors.textSecondary}
      style={[styles.otpInput, errorText ? styles.inputError : null]}
      accessibilityLabel={label}
    />
    {errorText ? <Text style={styles.error}>{errorText}</Text> : null}
  </View>
);

const styles = StyleSheet.create({
  group: {
    gap: captainTheme.spacing.xs,
  },
  label: {
    color: captainTheme.colors.navy,
    fontSize: 14,
    fontWeight: '700',
    fontFamily: 'Cairo',
  },
  inputRow: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: captainTheme.colors.surface,
    borderWidth: 1,
    borderColor: captainTheme.colors.border,
    borderRadius: captainTheme.radius.md,
    paddingHorizontal: captainTheme.spacing.md,
    gap: captainTheme.spacing.xs,
  },
  prefix: {
    color: captainTheme.colors.navy,
    fontSize: 15,
    fontWeight: '700',
    fontFamily: 'Cairo',
  },
  input: {
    flex: 1,
    minHeight: 48,
    color: captainTheme.colors.textPrimary,
    fontSize: 16,
    fontFamily: 'Cairo',
  },
  otpInput: {
    minHeight: 54,
    backgroundColor: captainTheme.colors.surface,
    borderWidth: 1,
    borderColor: captainTheme.colors.border,
    borderRadius: captainTheme.radius.md,
    color: captainTheme.colors.navy,
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: 12,
    textAlign: 'center',
    fontFamily: 'Cairo',
  },
  inputError: {
    borderColor: captainTheme.colors.coral,
  },
  error: {
    color: captainTheme.colors.coralDark,
    fontSize: 13,
    fontWeight: '600',
    fontFamily: 'Cairo',
  },
});
