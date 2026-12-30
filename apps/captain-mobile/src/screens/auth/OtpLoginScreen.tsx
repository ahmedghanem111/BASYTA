import { translate } from '@basyta/localization';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
  BasytaHeader,
  ErrorBanner,
  OfflineBanner,
  PrimaryButton,
  ScreenContainer,
  TextField,
} from '../../components/ui';
import { CaptainApiError, requestCaptainOtp } from '../../lib/apiClient';
import type { CaptainAuthStackParamList } from '../../navigation/RootNavigator';
import { useCaptainStore } from '../../store/useAppStore';
import { captainTheme } from '../../theme/theme';

type Props = NativeStackScreenProps<CaptainAuthStackParamList, 'OtpLogin'>;

export function normalizeEgyptianPhoneToE164(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  let localTen = digits;
  if (digits.startsWith('20') && digits.length === 12) {
    localTen = digits.slice(2);
  } else if (digits.startsWith('0') && digits.length === 11) {
    localTen = digits.slice(1);
  }
  if (!/^1[0125]\d{8}$/.test(localTen)) {
    return null;
  }
  return `+20${localTen}`;
}

function mapOtpRequestError(err: unknown, locale: 'ar' | 'en'): string {
  const apiErr = err as CaptainApiError | undefined;
  if (apiErr?.code === 'OTP_RESEND_COOLDOWN') {
    return translate(locale, 'captainApp.errors.resendCooldown');
  }
  if (apiErr?.code === 'OTP_RESEND_LIMIT_EXCEEDED' || apiErr?.status === 429) {
    return translate(locale, 'captainApp.errors.resendLimit');
  }
  return translate(locale, 'common.errorGeneric');
}

export const OtpLoginScreen: React.FC<Props> = ({ navigation }) => {
  const { locale, sessionNotice, setSessionNotice } = useCaptainStore();
  const [phoneInput, setPhoneInput] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const inFlightRef = useRef(false);

  const handleSubmit = async () => {
    if (inFlightRef.current || isSubmitting) return;
    const normalized = normalizeEgyptianPhoneToE164(phoneInput);
    if (!normalized) {
      setFieldError(translate(locale, 'captainApp.auth.invalidPhone'));
      return;
    }

    setFieldError(null);
    setSubmitError(null);
    inFlightRef.current = true;
    setIsSubmitting(true);

    try {
      const res = await requestCaptainOtp(normalized);
      navigation.navigate('OtpVerification', {
        phone: normalized,
        cooldownSeconds: res?.cooldownSeconds ?? 60,
      });
    } catch (err) {
      setSubmitError(mapOtpRequestError(err, locale));
    } finally {
      inFlightRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <ScreenContainer
      header={
        <BasytaHeader
          title={translate(locale, 'captainApp.auth.loginTitle')}
          showLanguageToggle
        />
      }
    >
      <View style={styles.card}>
        <Text style={styles.subtitle}>{translate(locale, 'captainApp.auth.loginSubtitle')}</Text>

        {sessionNotice === 'SERVER_LOGOUT_UNCONFIRMED' ? (
          <OfflineBanner
            message={translate(locale, 'captainApp.profile.logoutUnconfirmed')}
            actionLabel={translate(locale, 'adminWeb.ui.close')}
            onAction={() => setSessionNotice(null)}
          />
        ) : null}

        {sessionNotice === 'UNKNOWN_REFRESH_RESULT' ? (
          <ErrorBanner
            message={translate(locale, 'captainApp.auth.sessionNoticeUnknownRefresh')}
          />
        ) : null}

        {submitError ? <ErrorBanner message={submitError} /> : null}

        <TextField
          testID="captain-phone-input"
          label={translate(locale, 'captainApp.auth.phoneLabel')}
          prefix="+20"
          value={phoneInput}
          onChangeText={(text) => {
            setPhoneInput(text);
            if (fieldError) setFieldError(null);
          }}
          keyboardType="phone-pad"
          placeholder={translate(locale, 'captainApp.auth.phonePlaceholder')}
          errorText={fieldError}
          editable={!isSubmitting}
        />

        <PrimaryButton
          testID="captain-send-otp-btn"
          label={translate(locale, 'captainApp.auth.sendOtp')}
          loading={isSubmitting}
          disabled={isSubmitting}
          onPress={() => void handleSubmit()}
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
});
