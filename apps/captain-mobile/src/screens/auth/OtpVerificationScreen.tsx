import { translate } from '@basyta/localization';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
  BasytaHeader,
  ErrorBanner,
  OtpInput,
  PrimaryButton,
  ScreenContainer,
  SecondaryButton,
} from '../../components/ui';
import { CaptainApiError, requestCaptainOtp, verifyCaptainOtp } from '../../lib/apiClient';
import type { CaptainAuthStackParamList } from '../../navigation/RootNavigator';
import { useCaptainStore } from '../../store/useAppStore';
import { captainTheme } from '../../theme/theme';

type Props = NativeStackScreenProps<CaptainAuthStackParamList, 'OtpVerification'>;

function mapVerifyError(err: unknown, locale: 'ar' | 'en'): string {
  const apiErr = err as CaptainApiError | undefined;
  switch (apiErr?.code) {
    case 'INVALID_OTP':
    case 'OTP_NOT_FOUND':
      return translate(locale, 'captainApp.errors.invalidOtp');
    case 'OTP_EXPIRED':
      return translate(locale, 'captainApp.errors.otpExpired');
    case 'OTP_ALREADY_USED':
      return translate(locale, 'captainApp.errors.otpAlreadyUsed');
    case 'OTP_MAX_ATTEMPTS_EXCEEDED':
      return translate(locale, 'captainApp.errors.otpMaxAttempts');
    case 'ROLE_MISMATCH':
      return translate(locale, 'captainApp.errors.roleMismatch');
    case 'ACCOUNT_SUSPENDED':
      return translate(locale, 'captainApp.errors.accountSuspended');
    case 'OTP_RESEND_COOLDOWN':
      return translate(locale, 'captainApp.errors.resendCooldown');
    case 'OTP_RESEND_LIMIT_EXCEEDED':
      return translate(locale, 'captainApp.errors.resendLimit');
    default:
      return translate(locale, 'common.errorGeneric');
  }
}

export const OtpVerificationScreen: React.FC<Props> = ({ route, navigation }) => {
  const { phone, cooldownSeconds: initialCooldown } = route.params;
  const { locale, setAuthenticatedSession } = useCaptainStore();

  const [otp, setOtp] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [cooldown, setCooldown] = useState(initialCooldown);
  const inFlightRef = useRef(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const handleVerify = async () => {
    if (inFlightRef.current || isVerifying) return;
    if (!/^\d{4}$/.test(otp)) {
      setFieldError(translate(locale, 'captainApp.auth.invalidOtp'));
      return;
    }

    setFieldError(null);
    setSubmitError(null);
    inFlightRef.current = true;
    setIsVerifying(true);

    try {
      const res = await verifyCaptainOtp(phone, otp);
      if (!res?.accessToken || !res?.user?.id) {
        setSubmitError(translate(locale, 'common.errorGeneric'));
        return;
      }
      setAuthenticatedSession({
        captainId: res.user.id,
        accessToken: res.accessToken,
        refreshToken: res.refreshToken ?? null,
      });
    } catch (err) {
      setSubmitError(mapVerifyError(err, locale));
    } finally {
      inFlightRef.current = false;
      setIsVerifying(false);
    }
  };

  const handleResend = async () => {
    if (cooldown > 0 || isResending || inFlightRef.current) return;
    setSubmitError(null);
    setIsResending(true);
    try {
      const res = await requestCaptainOtp(phone);
      setCooldown(res?.cooldownSeconds ?? 60);
    } catch (err) {
      setSubmitError(mapVerifyError(err, locale));
    } finally {
      setIsResending(false);
    }
  };

  const resendLabel =
    cooldown > 0
      ? `${translate(locale, 'captainApp.auth.resendIn')} ${cooldown}${translate(locale, 'captainApp.auth.seconds')}`
      : translate(locale, 'captainApp.auth.resendOtp');

  return (
    <ScreenContainer
      header={
        <BasytaHeader
          title={translate(locale, 'captainApp.auth.verifyTitle')}
          showLanguageToggle
        />
      }
    >
      <View style={styles.card}>
        <Text style={styles.subtitle}>
          {translate(locale, 'captainApp.auth.verifySubtitle')}{' '}
          <Text style={styles.phone}>{phone}</Text>
        </Text>

        {submitError ? <ErrorBanner message={submitError} /> : null}

        <OtpInput
          testID="captain-otp-input"
          label={translate(locale, 'captainApp.auth.otpLabel')}
          value={otp}
          onChangeText={(val) => {
            setOtp(val);
            if (fieldError) setFieldError(null);
          }}
          errorText={fieldError}
          editable={!isVerifying}
        />

        <PrimaryButton
          testID="captain-verify-otp-btn"
          label={translate(locale, 'captainApp.auth.verifyButton')}
          tone="green"
          loading={isVerifying}
          disabled={isVerifying}
          onPress={() => void handleVerify()}
        />

        <SecondaryButton
          testID="captain-resend-otp-btn"
          label={resendLabel}
          loading={isResending}
          disabled={cooldown > 0 || isResending}
          onPress={() => void handleResend()}
        />

        <SecondaryButton
          label={translate(locale, 'captainApp.auth.changePhone')}
          disabled={isVerifying}
          onPress={() => navigation.goBack()}
        />
      </View>
    </ScreenContainer>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: captainTheme.colors.surface,
    borderWidth: 1,
    borderColor: captainTheme.colors.border,
    borderRadius: captainTheme.radius.lg,
    padding: captainTheme.spacing.lg,
    gap: captainTheme.spacing.md,
  },
  subtitle: {
    color: captainTheme.colors.textMuted,
    fontSize: 15,
    fontFamily: 'Cairo',
  },
  phone: {
    color: captainTheme.colors.navy,
    fontWeight: '800',
  },
});
