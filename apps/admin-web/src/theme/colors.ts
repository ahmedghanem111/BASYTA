import { basytaColors, basytaSemanticColors } from '@basyta/design-tokens';

export const adminColors = {
  ...basytaColors,
  navy: 'var(--basyta-heading)',
  sidebarBackground: 'var(--basyta-navy)',
  brandSurface: 'var(--basyta-navy)',
  buttonText: 'var(--basyta-navy)',
  coralDark: 'var(--basyta-error-text)',
  background: 'var(--basyta-background)',
  surface: 'var(--basyta-surface)',
  border: 'var(--basyta-border)',
  textPrimary: 'var(--basyta-text-primary)',
  textSecondary: 'var(--basyta-text-secondary)',
  textMuted: 'var(--basyta-text-muted)',
} as const;

export const adminSemanticColors = {
  ...basytaSemanticColors,
  pageBackground: 'var(--basyta-background)',
  cardSurface: 'var(--basyta-surface)',
} as const;
