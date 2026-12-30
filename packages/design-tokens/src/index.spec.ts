import { describe, expect, it } from 'vitest';
import { basytaColors, basytaSemanticColors, basytaSpacing } from './index';

describe('BASYTA Design Tokens', () => {
  it('defines exact approved BASYTA hex palette', () => {
    expect(basytaColors.navy).toBe('#123653');
    expect(basytaColors.turquoise).toBe('#08B9B5');
    expect(basytaColors.orange).toBe('#FFA91F');
    expect(basytaColors.green).toBe('#22B66B');
    expect(basytaColors.golden).toBe('#F4A340');
    expect(basytaColors.coral).toBe('#EF5949');
    expect(basytaColors.coralDark).toBe('#B8352A');
    expect(basytaColors.purple).toBe('#7955C7');
    expect(basytaColors.background).toBe('#F7F9FC');
    expect(basytaColors.surface).toBe('#FFFFFF');
    expect(basytaColors.border).toBe('#DCE3EC');
    expect(basytaColors.navyLight).toBe('#1D4668');
    expect(basytaColors.onNavy).toBe('#C5D3E0');
    expect(basytaColors.textPrimary).toBe('#263746');
    expect(basytaColors.textSecondary).toBe('#8493A2');
    expect(basytaColors.textMuted).toBe('#5D6C7B');
  });

  it('enforces Navy text on Turquoise, Orange, and Green buttons', () => {
    expect(basytaSemanticColors.primaryButtonText).toBe(basytaColors.navy);
    expect(basytaSemanticColors.rideTextOnAccent).toBe(basytaColors.navy);
    expect(basytaSemanticColors.deliveryTextOnAccent).toBe(basytaColors.navy);
    expect(basytaSemanticColors.acceptText).toBe(basytaColors.navy);
  });

  it('meets minimum 48dp touch target', () => {
    expect(basytaSpacing.minTouchTarget).toBeGreaterThanOrEqual(48);
  });
});
