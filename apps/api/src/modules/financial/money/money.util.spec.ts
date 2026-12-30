import { Money } from './money.util';

describe('Money (Exact Piastre Arithmetic)', () => {
  it('avoids IEEE-754 floating point drift (0.1 + 0.2 === 0.30)', () => {
    const total = Money.fromDecimal('0.10').add(Money.fromDecimal('0.20'));
    expect(total.toFixed2()).toBe('0.30');
  });

  it('computes percentages with HALF_UP rounding', () => {
    expect(Money.fromDecimal('100.00').percent('10').toFixed2()).toBe('10.00');
    expect(Money.fromDecimal('33.33').percent('10').toFixed2()).toBe('3.33');
    expect(Money.fromDecimal('33.35').percent('10').toFixed2()).toBe('3.34');
    expect(Money.fromDecimal('10.00').percent('70').toFixed2()).toBe('7.00');
    expect(Money.fromDecimal('10.00').percent('30').toFixed2()).toBe('3.00');
  });

  it('enforces exact split invariance (captain + platform === fee)', () => {
    const fee = Money.fromDecimal('15.00');
    const captain = fee.percent('70');
    const platform = fee.sub(captain);
    expect(captain.add(platform).equals(fee)).toBe(true);
    expect(captain.toFixed2()).toBe('10.50');
    expect(platform.toFixed2()).toBe('4.50');
  });
});
