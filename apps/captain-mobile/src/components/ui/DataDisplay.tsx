import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { captainFont, captainTheme } from '../../theme/theme';

export type BadgeTone = 'turquoise' | 'orange' | 'green' | 'golden' | 'coral' | 'neutral';

const TONE_COLORS: Record<BadgeTone, { bg: string; fg: string }> = {
  turquoise: { bg: captainTheme.colors.turquoise, fg: captainTheme.colors.navy },
  orange: { bg: captainTheme.colors.orange, fg: captainTheme.colors.navy },
  green: { bg: captainTheme.colors.green, fg: captainTheme.colors.navy },
  golden: { bg: captainTheme.colors.golden, fg: captainTheme.colors.navy },
  coral: { bg: '#FDECEC', fg: captainTheme.colors.coralDark },
  neutral: { bg: '#E9EEF4', fg: captainTheme.colors.textMuted },
};

export function resolveBadgePalette(tone?: BadgeTone | string): { bg: string; fg: string } {
  if (tone && Object.prototype.hasOwnProperty.call(TONE_COLORS, tone)) {
    return TONE_COLORS[tone as BadgeTone];
  }
  return TONE_COLORS.neutral;
}

export const StatusBadge: React.FC<{ label: string; tone?: BadgeTone }> = ({
  label,
  tone = 'neutral',
}) => {
  const palette = resolveBadgePalette(tone);
  return (
    <View style={[styles.badge, { backgroundColor: palette.bg }]}>
      <Text style={[styles.badgeText, { color: palette.fg }]}>{label}</Text>
    </View>
  );
};

export const StatCard: React.FC<{ label: string; value: string | number; hint?: string }> = ({
  label,
  value,
  hint,
}) => (
  <View style={styles.statCard}>
    <Text style={styles.statLabel}>{label}</Text>
    <Text style={styles.statValue}>{value}</Text>
    {hint ? <Text style={styles.statHint}>{hint}</Text> : null}
  </View>
);

export const SectionHeader: React.FC<{ title: string; subtitle?: string }> = ({
  title,
  subtitle,
}) => (
  <View style={styles.sectionHeader}>
    <Text style={styles.sectionTitle}>{title}</Text>
    {subtitle ? <Text style={styles.sectionSubtitle}>{subtitle}</Text> : null}
  </View>
);

const styles = StyleSheet.create({
  badge: {
    alignSelf: 'flex-start',
    borderRadius: captainTheme.radius.full,
    paddingHorizontal: captainTheme.spacing.sm,
    paddingVertical: 4,
  },
  badgeText: {
    fontSize: 12,
    ...captainFont('bold'),
  },
  statCard: {
    backgroundColor: captainTheme.colors.surface,
    borderWidth: 1,
    borderColor: captainTheme.colors.border,
    borderRadius: captainTheme.radius.lg,
    padding: captainTheme.spacing.md,
    gap: 4,
  },
  statLabel: {
    color: captainTheme.colors.textMuted,
    fontSize: 13,
    ...captainFont('semiBold'),
  },
  statValue: {
    color: captainTheme.colors.navy,
    fontSize: 22,
    ...captainFont('extraBold'),
  },
  statHint: {
    color: captainTheme.colors.textSecondary,
    fontSize: 12,
    ...captainFont('regular'),
  },
  sectionHeader: {
    gap: 2,
  },
  sectionTitle: {
    color: captainTheme.colors.navy,
    fontSize: 17,
    ...captainFont('bold'),
  },
  sectionSubtitle: {
    color: captainTheme.colors.textMuted,
    fontSize: 13,
    ...captainFont('regular'),
  },
});
