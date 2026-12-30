/**
 * BASYTA | بسيطة Official Design Tokens
 * Shared across Customer Android, Captain Android, and Admin Web Dashboard.
 */
export const basytaColors = {
  // Primary Palette
  navy: '#123653',
  turquoise: '#08B9B5',
  orange: '#FFA91F',
  green: '#22B66B',

  // Secondary / Supporting Palette
  golden: '#F4A340',
  coral: '#EF5949',
  coralDark: '#B8352A',
  purple: '#7955C7',

  // Background, Borders & Text Neutrals
  background: '#F7F9FC',
  surface: '#FFFFFF',
  border: '#DCE3EC',
  navyLight: '#1D4668',
  onNavy: '#C5D3E0',
  textPrimary: '#263746',
  textSecondary: '#8493A2',
  textMuted: '#5D6C7B',
} as const;

export const basytaSemanticColors = {
  sidebarBackground: basytaColors.navy,
  primaryButtonBg: basytaColors.turquoise,
  primaryButtonText: basytaColors.navy,
  rideAccent: basytaColors.turquoise,
  rideTextOnAccent: basytaColors.navy,
  deliveryAccent: basytaColors.orange,
  deliveryTextOnAccent: basytaColors.navy,
  acceptBg: basytaColors.green,
  acceptText: basytaColors.navy,
  rejectBg: basytaColors.coral,
  rejectText: basytaColors.surface,
  pageBackground: basytaColors.background,
  cardSurface: basytaColors.surface,
} as const;

export const basytaSpacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  minTouchTarget: 48,
} as const;

export const basytaRadii = {
  sm: 6,
  md: 10,
  lg: 16,
  pill: 9999,
} as const;

export const basytaTypography = {
  fontFamilyArabic: 'Cairo',
  fontFamilyLatin: 'Inter',
  sizes: {
    caption: 12,
    body: 15,
    subtitle: 16,
    sectionTitle: 17,
    title: 20,
    pageTitle: 22,
    heading: 24,
    kpiNumber: 26,
  },
  weights: {
    regular: '400',
    semiBold: '600',
    bold: '700',
    extraBold: '800',
  },
} as const;

export const basytaTheme = {
  colors: basytaColors,
  semantic: basytaSemanticColors,
  spacing: basytaSpacing,
  radii: basytaRadii,
  typography: basytaTypography,
} as const;

export type BasytaTheme = typeof basytaTheme;
