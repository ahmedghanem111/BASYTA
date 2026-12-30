import { getDirection, translate } from '@basyta/localization';
import React from 'react';
import { I18nManager, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import basytaLogo from '../../assets/basyta-logo.jpg';
import { useCaptainStore } from '../../store/useAppStore';
import { captainFont, captainTheme } from '../../theme/theme';

interface BasytaHeaderProps {
  title: string;
  subtitle?: string;
  rightSlot?: React.ReactNode;
  showLanguageToggle?: boolean;
}

export function resolveHeaderFlexDirection(
  locale: 'ar' | 'en',
  nativeIsRtl: boolean = I18nManager.isRTL,
): 'row' | 'row-reverse' {
  const wantRtl = getDirection(locale) === 'rtl';
  return wantRtl !== nativeIsRtl ? 'row-reverse' : 'row';
}

export function resolveHeaderLayout(
  locale: 'ar' | 'en',
  nativeIsRtl: boolean = I18nManager.isRTL,
): {
  flexDirection: 'row' | 'row-reverse';
  textAlign: 'right' | 'left';
  writingDirection: 'rtl' | 'ltr';
  titleNumberOfLines: number;
} {
  const isRtl = getDirection(locale) === 'rtl';
  // On Android React Native, `textAlign: 'left'` means start and `'right'` means end,
  // so native RTL flips them. XOR with nativeIsRtl guarantees visual right for Arabic
  // and visual left for English regardless of OS/I18nManager RTL state.
  const textAlign = isRtl !== nativeIsRtl ? 'right' : 'left';
  return {
    flexDirection: resolveHeaderFlexDirection(locale, nativeIsRtl),
    textAlign,
    writingDirection: isRtl ? 'rtl' : 'ltr',
    titleNumberOfLines: 2,
  };
}

export const BasytaHeader: React.FC<BasytaHeaderProps> = ({
  title,
  subtitle,
  rightSlot,
  showLanguageToggle = false,
}) => {
  const { locale, toggleLocale } = useCaptainStore();
  const layout = resolveHeaderLayout(locale);
  const textDirectionStyle = {
    textAlign: layout.textAlign,
    writingDirection: layout.writingDirection,
  };

  return (
    <View style={[styles.header, { flexDirection: layout.flexDirection }]}>
      <View style={styles.logoBadge}>
        <Image
          source={basytaLogo}
          style={styles.logoImage}
          resizeMode="contain"
          accessibilityLabel={translate(locale, 'brand.name')}
        />
      </View>
      <View style={styles.titleBlock}>
        <Text style={[styles.brand, textDirectionStyle]}>{translate(locale, 'brand.name')}</Text>
        <Text
          style={[styles.title, textDirectionStyle]}
          numberOfLines={layout.titleNumberOfLines}
          ellipsizeMode="tail"
        >
          {title}
        </Text>
        {subtitle ? <Text style={[styles.subtitle, textDirectionStyle]}>{subtitle}</Text> : null}
      </View>
      <View style={[styles.right, { flexDirection: layout.flexDirection }]}>
        {rightSlot}
        {showLanguageToggle ? (
          <Pressable
            accessibilityRole="button"
            onPress={toggleLocale}
            style={styles.langButton}
          >
            <Text style={styles.langText}>{translate(locale, 'common.switchLanguage')}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  header: {
    backgroundColor: captainTheme.colors.navy,
    paddingHorizontal: captainTheme.spacing.lg,
    paddingVertical: captainTheme.spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: captainTheme.spacing.sm,
  },
  titleBlock: {
    flex: 1,
    minWidth: 0,
  },
  logoBadge: {
    width: 48,
    height: 48,
    flexShrink: 0,
    borderRadius: captainTheme.radius.md,
    backgroundColor: captainTheme.colors.surface,
    padding: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoImage: {
    width: '100%',
    height: '100%',
  },
  brand: {
    color: captainTheme.colors.turquoise,
    fontSize: 12,
    ...captainFont('bold'),
  },
  title: {
    color: captainTheme.colors.surface,
    fontSize: 18,
    ...captainFont('extraBold'),
  },
  subtitle: {
    color: captainTheme.colors.onNavy,
    fontSize: 13,
    ...captainFont('regular'),
    marginTop: 2,
  },
  right: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
    gap: captainTheme.spacing.xs,
  },
  langButton: {
    minHeight: 48,
    minWidth: 64,
    paddingHorizontal: 10,
    borderRadius: captainTheme.radius.md,
    backgroundColor: captainTheme.colors.navyLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  langText: {
    color: captainTheme.colors.surface,
    fontSize: 13,
    ...captainFont('bold'),
  },
});
