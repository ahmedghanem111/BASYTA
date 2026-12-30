import { translate } from '@basyta/localization';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Dimensions, Keyboard, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  BasytaHeader,
  ErrorBanner,
  OtpInput,
  PrimaryButton,
  ScreenContainer,
  SecondaryButton,
} from '../../components/ui';
import { resolveHeaderLayout } from '../../components/ui/BasytaHeader';
import { CaptainApiError, requestCaptainOtp, verifyCaptainOtp } from '../../lib/apiClient';
import type { CaptainAuthStackParamList } from '../../navigation/RootNavigator';
import { useCaptainStore } from '../../store/useAppStore';
import { captainFont, captainTheme } from '../../theme/theme';

type Props = NativeStackScreenProps<CaptainAuthStackParamList, 'OtpVerification'>;

const UNICODE_LRI = '\u2066';
const UNICODE_PDI = '\u2069';

/**
 * Display-only bidi isolate wrapper so E.164 phone strings (+201...) always render
 * left-to-right inside Arabic RTL UI without altering the underlying phone value.
 */
export function formatPhoneForBidiDisplay(phone: string): string {
  return `${UNICODE_LRI}${phone}${UNICODE_PDI}`;
}

/**
 * Computes whether OtpVerificationScreen should scroll when the Android keyboard opens.
 * Returns null when the OTP input already fits cleanly above the keyboard (e.g. font_scale 1.0),
 * avoiding unnecessary layout jumps, and returns a positive y offset when obscured (e.g. font_scale 2.0).
 */
export function computeOtpKeyboardScrollOffset(params: {
  otpSectionY: number;
  otpSectionHeight: number;
  windowHeight: number;
  keyboardHeight: number;
  topOffsetEstimate?: number;
}): number | null {
  const {
    otpSectionY,
    otpSectionHeight,
    windowHeight,
    keyboardHeight,
    topOffsetEstimate = 240,
  } = params;
  if (keyboardHeight <= 0 || windowHeight <= 0 || otpSectionHeight <= 0) {
    return null;
  }
  const availableScrollViewport = windowHeight - topOffsetEstimate - keyboardHeight;
  const otpBottomWithPadding = otpSectionY + otpSectionHeight + 24;
  if (otpBottomWithPadding <= availableScrollViewport) {
    return null;
  }
  return Math.max(0, otpSectionY - 16);
}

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
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const inFlightRef = useRef(false);
  const scrollViewRef = useRef<ScrollView>(null);
  const isOtpFocusedRef = useRef(false);
  const cardYRef = useRef(0);
  const otpSectionYRef = useRef(0);
  const otpSectionHeightRef = useRef(0);

  const scrollOtpIntoViewIfNeeded = useCallback((activeKeyboardHeight: number) => {
    const windowHeight =
      typeof Dimensions?.get === 'function' ? Dimensions.get('window').height : 0;
    const absoluteOtpY = cardYRef.current + otpSectionYRef.current;
    const targetY = computeOtpKeyboardScrollOffset({
      otpSectionY: absoluteOtpY,
      otpSectionHeight: otpSectionHeightRef.current,
      windowHeight,
      keyboardHeight: activeKeyboardHeight,
    });
    if (targetY !== null) {
      scrollViewRef.current?.scrollTo({ y: targetY, animated: true });
    }
  }, []);

  useEffect(() => {
    if (typeof Keyboard?.addListener !== 'function') return;
    const showSub = Keyboard.addListener('keyboardDidShow', (event) => {
      const height = event?.endCoordinates?.height ?? 0;
      setKeyboardHeight(height);
    });
    const hideSub = Keyboard.addListener('keyboardDidHide', () => {
      isOtpFocusedRef.current = false;
      setKeyboardHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  // Scroll only AFTER keyboardHeight state commits and mounts the bottom ScrollView spacer,
  // otherwise ScrollView clamps scrollTo() to the pre-spacer content height.
  useEffect(() => {
    if (keyboardHeight <= 0 || !isOtpFocusedRef.current) return;
    const timer = setTimeout(() => {
      scrollOtpIntoViewIfNeeded(keyboardHeight);
    }, 60);
    return () => clearTimeout(timer);
  }, [keyboardHeight, scrollOtpIntoViewIfNeeded]);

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

  const headerLayout = resolveHeaderLayout(locale);
  const phoneAlignStyle = { textAlign: headerLayout.textAlign };

  return (
    <ScreenContainer
      scrollViewRef={scrollViewRef}
      header={
        <BasytaHeader
          title={translate(locale, 'captainApp.auth.verifyTitle')}
          showLanguageToggle
        />
      }
    >
      <View
        style={styles.card}
        onLayout={(event) => {
          cardYRef.current = event.nativeEvent.layout.y;
        }}
      >
        <Text style={[styles.subtitle, phoneAlignStyle]}>
          {translate(locale, 'captainApp.auth.verifySubtitle')}
        </Text>
        <Text testID="captain-otp-phone-display" style={[styles.phone, phoneAlignStyle]}>
          {formatPhoneForBidiDisplay(phone)}
        </Text>

        {submitError ? <ErrorBanner message={submitError} /> : null}

        <View
          onLayout={(event) => {
            otpSectionYRef.current = event.nativeEvent.layout.y;
            otpSectionHeightRef.current = event.nativeEvent.layout.height;
          }}
        >
          <OtpInput
            testID="captain-otp-input"
            label={translate(locale, 'captainApp.auth.otpLabel')}
            value={otp}
            onChangeText={(val) => {
              setOtp(val);
              if (fieldError) setFieldError(null);
            }}
            onFocus={() => {
              isOtpFocusedRef.current = true;
              if (keyboardHeight > 0) {
                scrollOtpIntoViewIfNeeded(keyboardHeight);
              }
            }}
            onSubmitEditing={() => void handleVerify()}
            errorText={fieldError}
            editable={!isVerifying}
          />
        </View>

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
      {keyboardHeight > 0 ? (
        <View style={{ height: keyboardHeight + captainTheme.spacing.lg }} />
      ) : null}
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
    ...captainFont('regular'),
  },
  phone: {
    color: captainTheme.colors.navy,
    fontSize: 16,
    writingDirection: 'ltr',
    ...captainFont('extraBold'),
  },
});
