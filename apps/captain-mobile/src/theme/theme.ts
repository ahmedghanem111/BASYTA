import { basytaTheme } from '@basyta/design-tokens';

export type CaptainFontWeight =
  | 'regular'
  | 'semiBold'
  | 'bold'
  | 'extraBold'
  | '400'
  | '600'
  | '700'
  | '800';

/**
 * Static Cairo font assets bundled under android/app/src/main/assets/fonts/.
 * Using dedicated per-weight fontFamily names without a conflicting Android fontWeight
 * guarantees React Native loads the exact Cairo weight instead of falling back to Roboto.
 */
export const captainFontFamilies = {
  regular: 'Cairo-Regular',
  semiBold: 'Cairo-SemiBold',
  bold: 'Cairo-Bold',
  extraBold: 'Cairo-ExtraBold',
} as const;

export function captainFont(weight: CaptainFontWeight = 'regular'): { fontFamily: string } {
  switch (weight) {
    case 'semiBold':
    case '600':
      return { fontFamily: captainFontFamilies.semiBold };
    case 'bold':
    case '700':
      return { fontFamily: captainFontFamilies.bold };
    case 'extraBold':
    case '800':
      return { fontFamily: captainFontFamilies.extraBold };
    case 'regular':
    case '400':
    default:
      return { fontFamily: captainFontFamilies.regular };
  }
}

export const captainTheme = {
  ...basytaTheme,
  accent: basytaTheme.colors.navy,
  fonts: captainFontFamilies,
  radius: {
    ...basytaTheme.radii,
    full: basytaTheme.radii.pill,
  },
};
