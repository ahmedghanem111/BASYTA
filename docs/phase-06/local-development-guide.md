# دليل التطوير المحلي (Local Development Guide)

## المتطلبات الأساسية
- Node.js `>= 22.0.0`
- pnpm `>= 9.0.0`
- Docker & Docker Compose (لتشغيل PostgreSQL + PostGIS وRedis المعزولين)
- Android Studio / Android SDK (لتشغيل تطبيقات Android على المحاكي أو الجهاز الفعلي)

## خطوات التشغيل المحلي
1. نسخ ملف البيئة: `copy .env.example .env` وتعبئة القيم المحلية.
2. تثبيت الاعتماديات: `pnpm install`
3. توليد Prisma Client: `pnpm --filter @basyta/api prisma:generate`
4. تشغيل قاعدة البيانات وRedis عبر Docker: `docker compose up -d postgres redis`
5. تشغيل الـ API: `pnpm dev:api` (يعمل على `http://localhost:4100/api/v1`)
6. تشغيل لوحة الإدارة: `pnpm dev:admin` (يعمل على `http://localhost:5180`)
7. فحص الجودة الشامل: `pnpm typecheck; pnpm lint; pnpm test; pnpm build`
