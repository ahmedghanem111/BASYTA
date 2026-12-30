# استراتيجية الاختبارات (Testing Strategy)

| الطبقة | الأداة | النطاق في Phase 06 |
|---|---|---|
| Shared Packages | **Vitest** | فحص Design Tokens، قواميس RTL/LTR، والتحقق من متغيرات البيئة `validateApiEnv` |
| Backend Unit & API | **Jest + Supertest** | فحص `HealthController` و`/api/v1/health/live` و`/api/v1/health/ready` و`x-correlation-id` |
| Mobile Unit | **Vitest + RNTL** | فحص استقلالية مخازن الحالة ودعم `RTL/LTR` في تطبيقي العميل والكابتن |
| Admin Web Unit & E2E | **Vitest + Playwright** | فحص مخزن الحالة وRTL/LTR واختبار Playwright الأساسي لتحميل الصفحة وتبديل اللغة |
