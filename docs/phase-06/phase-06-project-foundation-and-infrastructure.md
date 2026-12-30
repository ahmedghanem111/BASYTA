# Phase 06: Project Foundation & Infrastructure

**المشروع:** بسيطة | BASYTA  
**المرحلة:** Phase 06 – Project Foundation & Infrastructure

تم تأسيس البنية التحتية الكاملة للـ Monorepo وفق القرارات المعمارية المعتمدة في Phase 05:
- **Monorepo:** `pnpm` + `Turborepo` مع فصل التطبيقات الأربعة (`api`, `admin-web`, `customer-mobile`, `captain-mobile`) والاعتماد على `6` حزم مشتركة (`design-tokens`, `localization`, `shared-types`, `config`, `tsconfig`, `eslint-config`).
- **Backend:** NestJS + TypeScript + Swagger (`/api/docs`) + Versioning (`/api/v1`) + Global Validation + Correlation ID + Structured Logging + Health Checks + 12 وحدة هيكلية فارغة.
- **Database:** Prisma + PostgreSQL + PostGIS Bootstrap (بدون جداول Business Domain في Phase 06).
- **Docker:** `docker-compose.yml` معزول عن خدمات الجهاز على المنافذ `5435` (PostgreSQL), `6380` (Redis), `4100` (API).
- **Admin & Mobile:** تأسيس `admin-web` (React + Vite + Tailwind) وتطبيقين مستقلين (`customer-mobile`, `captain-mobile`) بدعم العربية `RTL` والإنجليزية `LTR`.
