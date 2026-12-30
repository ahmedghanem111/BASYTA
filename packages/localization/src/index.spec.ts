import { describe, expect, it } from 'vitest';
import { getDirection, isRtl, translate } from './index';

describe('BASYTA Localization', () => {
  it('returns rtl for Arabic and ltr for English', () => {
    expect(getDirection('ar')).toBe('rtl');
    expect(isRtl('ar')).toBe(true);
    expect(getDirection('en')).toBe('ltr');
    expect(isRtl('en')).toBe(false);
  });

  it('resolves nested translation keys in both languages', () => {
    expect(translate('ar', 'brand.name')).toBe('بسيطة');
    expect(translate('en', 'brand.name')).toBe('BASYTA');
    expect(translate('ar', 'services.ride')).toBe('مشاوير');
    expect(translate('en', 'services.delivery')).toBe('Delivery');
  });

  it('falls back to key string when key is missing', () => {
    expect(translate('en', 'missing.key')).toBe('missing.key');
  });
});
