import { getDirection, translate } from '@basyta/localization';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  I18nManager: {
    allowRTL: vi.fn(),
    forceRTL: vi.fn(),
  },
  NativeModules: {},
  NativeEventEmitter: class {
    addListener() {
      return { remove: () => undefined };
    }
  },
}));

import { useCaptainStore } from './store/useAppStore';
import { getBasytaLocationNativeModule } from './tracking/nativeBridge';
import { assertNativeTrackingAvailable } from './tracking/trackingRuntime';

describe('Captain Mobile Foundation', () => {
  it('supports independent RTL/LTR localization', () => {
    const store = useCaptainStore.getState();
    expect(store.locale).toBe('ar');
    expect(getDirection(store.locale)).toBe('rtl');
    expect(translate(store.locale, 'captainApp.title')).toBe('تطبيق الكابتن');

    store.toggleLocale();
    const next = useCaptainStore.getState();
    expect(next.locale).toBe('en');
    expect(getDirection(next.locale)).toBe('ltr');
    expect(translate(next.locale, 'captainApp.title')).toBe('Captain App');
  });

  it('fails clearly without InMemory fallback when BasytaLocationModule is missing', () => {
    expect(() => getBasytaLocationNativeModule()).toThrow('BASYTA_LOCATION_NATIVE_MODULE_UNAVAILABLE');
    expect(() => assertNativeTrackingAvailable()).toThrow('BASYTA_LOCATION_NATIVE_MODULE_UNAVAILABLE');
  });
});
