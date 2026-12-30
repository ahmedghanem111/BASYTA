import { getDirection, translate } from '@basyta/localization';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  I18nManager: {
    allowRTL: vi.fn(),
    forceRTL: vi.fn(),
  },
}));

import { useCustomerStore } from './store/useAppStore';

describe('Customer Mobile Foundation', () => {
  it('supports independent RTL/LTR localization', () => {
    const store = useCustomerStore.getState();
    expect(store.locale).toBe('ar');
    expect(getDirection(store.locale)).toBe('rtl');
    expect(translate(store.locale, 'customerApp.title')).toBe('تطبيق العميل');

    store.toggleLocale();
    const next = useCustomerStore.getState();
    expect(next.locale).toBe('en');
    expect(getDirection(next.locale)).toBe('ltr');
    expect(translate(next.locale, 'customerApp.title')).toBe('Customer App');
  });
});
