# هيكل الـ Monorepo (Monorepo Structure)

يعتمد المشروع على `pnpm` Workspaces و`Turborepo`:

## التطبيقات (`apps/`)
- `apps/api`: الـ Backend المركزي (NestJS + Prisma + Swagger) على المنفذ `4100`.
- `apps/admin-web`: لوحة الإدارة (React + Vite + Tailwind) على المنفذ `5180`.
- `apps/customer-mobile`: تطبيق العميل المستقل (React Native Android `com.basyta.customer`) على Metro `8081`.
- `apps/captain-mobile`: تطبيق الكابتن المستقل (React Native Android `com.basyta.captain`) على Metro `8082`.

## الحزم المشتركة (`packages/`)
- `packages/design-tokens`: ألوان `BASYTA` والمسافات والخطوط.
- `packages/localization`: قواميس العربية (`RTL`) والإنجليزية (`LTR`) ودالة `translate`.
- `packages/shared-types`: الـ Enums والواجهات المشتركة (`RideStatus`, `DeliveryStatus`, `ApiErrorEnvelope`).
- `packages/config`: التحقق من متغيرات البيئة عبر `Zod` (`validateApiEnv`).
- `packages/tsconfig`: إعدادات TypeScript الموحدة.
- `packages/eslint-config`: قواعد ESLint ومنع الاستيراد المتقاطع بين التطبيقات (`no-restricted-imports`).
