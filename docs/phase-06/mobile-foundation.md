# تأسيس تطبيقات الموبايل (Mobile Foundation)

تم إنشاء تطبيقين مستقلين بـ **React Native + TypeScript** لنظام Android (الحد الأدنى `API 26`):
- `apps/customer-mobile` (`com.basyta.customer` — Metro `8081`)
- `apps/captain-mobile` (`com.basyta.captain` — Metro `8082`)

## المكونات المجهزة في كل تطبيق
- Application Entry (`src/App.tsx`) مع `ErrorBoundary` و`SafeAreaProvider`.
- Navigation Foundation (`@react-navigation/native-stack`).
- Theme Foundation من `@basyta/design-tokens` مع هوية مستقلة لكل تطبيق.
- Localization + `I18nManager` (`RTL` للعربية / `LTR` للإنجليزية) من `@basyta/localization`.
- TanStack Query + Zustand + API Client Foundation + Environment Configuration.
