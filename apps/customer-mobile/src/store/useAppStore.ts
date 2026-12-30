import { DEFAULT_LOCALE, isRtl, SupportedLocale } from '@basyta/localization';
import { I18nManager } from 'react-native';
import { create } from 'zustand';

interface CustomerAppState {
  locale: SupportedLocale;
  isBootstrapping: boolean;
  setLocale: (locale: SupportedLocale) => void;
  toggleLocale: () => void;
  setBootstrapping: (value: boolean) => void;
}

export const useCustomerStore = create<CustomerAppState>((set, get) => ({
  locale: DEFAULT_LOCALE,
  isBootstrapping: false,
  setLocale: (locale) => {
    const shouldBeRtl = isRtl(locale);
    if (typeof I18nManager?.allowRTL === 'function') {
      I18nManager.allowRTL(shouldBeRtl);
      I18nManager.forceRTL(shouldBeRtl);
    }
    set({ locale });
  },
  toggleLocale: () => {
    const next: SupportedLocale = get().locale === 'ar' ? 'en' : 'ar';
    get().setLocale(next);
  },
  setBootstrapping: (isBootstrapping) => set({ isBootstrapping }),
}));
