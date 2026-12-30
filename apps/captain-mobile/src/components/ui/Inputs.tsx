import React from 'react';
import { I18nManager, StyleSheet, Text, TextInput, TextInputProps, View } from 'react-native';
import { normalizeOtpDigits } from '../../lib/digits';
import { captainFont, captainTheme } from '../../theme/theme';

interface TextFieldProps extends TextInputProps {
  label: string;
  prefix?: string;
  errorText?: string | null;
}

export function resolvePrefixedInputLtrStyle(nativeIsRtl: boolean = I18nManager.isRTL): {
  rowFlexDirection: 'row' | 'row-reverse';
  inputTextAlign: 'left' | 'right';
} {
  return {
    rowFlexDirection: nativeIsRtl ? 'row-reverse' : 'row',
    inputTextAlign: nativeIsRtl ? 'right' : 'left',
  };
}

export const TextField: React.FC<TextFieldProps> = ({
  label,
  prefix,
  errorText,
  style,
  ...rest
}) => {
  const prefixedLtr = prefix ? resolvePrefixedInputLtrStyle() : null;
  return (
    <View style={styles.group}>
      <Text style={styles.label}>{label}</Text>
      <View
        style={[
          styles.inputRow,
          prefixedLtr ? { flexDirection: prefixedLtr.rowFlexDirection } : null,
          errorText ? styles.inputError : null,
        ]}
      >
        {prefix ? <Text style={styles.prefix}>{prefix}</Text> : null}
        <TextInput
          placeholderTextColor={captainTheme.colors.textSecondary}
          style={[
            styles.input,
            prefixedLtr ? { textAlign: prefixedLtr.inputTextAlign } : null,
            style,
          ]}
          {...rest}
        />
      </View>
      {errorText ? <Text style={styles.error}>{errorText}</Text> : null}
    </View>
  );
};

interface OtpInputProps {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  errorText?: string | null;
  editable?: boolean;
  testID?: string;
  onFocus?: () => void;
  onSubmitEditing?: () => void;
}

export const OtpInput: React.FC<OtpInputProps> = ({
  label,
  value,
  onChangeText,
  errorText,
  editable = true,
  testID,
  onFocus,
  onSubmitEditing,
}) => (
  <View style={styles.group}>
    <Text style={styles.label}>{label}</Text>
    <TextInput
      testID={testID}
      value={value}
      onChangeText={(text) => onChangeText(normalizeOtpDigits(text))}
      onFocus={onFocus}
      onSubmitEditing={onSubmitEditing}
      keyboardType="number-pad"
      autoComplete="sms-otp"
      textContentType="oneTimeCode"
      returnKeyType="done"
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
    ...captainFont('bold'),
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
    fontSize: 16,
    textAlignVertical: 'center',
    ...captainFont('bold'),
  },
  input: {
    flex: 1,
    minHeight: 48,
    paddingVertical: 8,
    textAlignVertical: 'center',
    color: captainTheme.colors.textPrimary,
    fontSize: 16,
    ...captainFont('regular'),
  },
  otpInput: {
    minHeight: 54,
    backgroundColor: captainTheme.colors.surface,
    borderWidth: 1,
    borderColor: captainTheme.colors.border,
    borderRadius: captainTheme.radius.md,
    color: captainTheme.colors.navy,
    fontSize: 24,
    letterSpacing: 12,
    textAlign: 'center',
    ...captainFont('extraBold'),
  },
  inputError: {
    borderColor: captainTheme.colors.coral,
  },
  error: {
    color: captainTheme.colors.coralDark,
    fontSize: 13,
    ...captainFont('semiBold'),
  },
});
