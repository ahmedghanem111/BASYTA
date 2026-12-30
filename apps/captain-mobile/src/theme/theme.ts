import { basytaTheme } from '@basyta/design-tokens';

export const captainTheme = {
  ...basytaTheme,
  accent: basytaTheme.colors.navy,
  radius: {
    ...basytaTheme.radii,
    full: basytaTheme.radii.pill,
  },
};
