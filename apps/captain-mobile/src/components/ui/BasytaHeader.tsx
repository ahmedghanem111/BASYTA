import { translate } from '@basyta/localization';
import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import basytaLogo from '../../assets/basyta-logo.jpg';
import { useCaptainStore } from '../../store/useAppStore';
import { captainTheme } from '../../theme/theme';

interface BasytaHeaderProps {
  title: string;
  subtitle?: string;
  rightSlot?: React.ReactNode;
  showLanguageToggle?: boolean;
}

export const BasytaHeader: React.FC<BasytaHeaderProps> = ({
  title,
  subtitle,
  rightSlot,
  showLanguageToggle = false,
}) => {
  const { locale, toggleLocale } = useCaptainStore();

  return (
    <View style={styles.header}>
      <View style={styles.logoBadge}>
        <Image
          source={basytaLogo}
          style={styles.logoImage}
          resizeMode="contain"
          accessibilityLabel={translate(locale, 'brand.name')}
        />
      </View>
      <View style={styles.titleBlock}>
        <Text style={styles.brand}>{translate(locale, 'brand.name')}</Text>
        <Text style={styles.title} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
      </View>
      <View style={styles.right}>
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
  },
  logoBadge: {
    width: 48,
    height: 48,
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
    fontWeight: '700',
    fontFamily: 'Cairo',
  },
  title: {
    color: captainTheme.colors.surface,
    fontSize: 20,
    fontWeight: '800',
    fontFamily: 'Cairo',
  },
  subtitle: {
    color: captainTheme.colors.onNavy,
    fontSize: 13,
    fontFamily: 'Cairo',
    marginTop: 2,
  },
  right: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: captainTheme.spacing.xs,
  },
  langButton: {
    minHeight: 48,
    minWidth: 64,
    paddingHorizontal: captainTheme.spacing.md,
    borderRadius: captainTheme.radius.md,
    backgroundColor: captainTheme.colors.navyLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  langText: {
    color: captainTheme.colors.surface,
    fontSize: 13,
    fontWeight: '700',
    fontFamily: 'Cairo',
  },
});
