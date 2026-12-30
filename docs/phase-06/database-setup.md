# إعداد قاعدة البيانات (Database Setup)

- **المحرك:** PostgreSQL `16` مع امتداد **PostGIS `3.4`** (`previewFeatures = ["postgresqlExtensions"]`).
- **ORM:** Prisma (`apps/api/prisma/schema.prisma`)، مع تهيئة `PrismaService` وفحص الجاهزية `/api/v1/health/ready` الذي يتحقق من `SELECT 1` و`SELECT PostGIS_Version()`.
- **نطاق Phase 06:** لا توجد جداول Business Domain أو بيانات تشغيلية وهمية في `prisma/seed.ts`.
- **تسمية الجداول والحقول (Naming Conventions):** استخدام `PascalCase` لأسماء النماذج في Prisma و`snake_case` في قاعدة البيانات عند الحاجة عبر `@map` في المراحل القادمة.
- **النسخ الاحتياطي والاستعادة (Backup & Restore):** نسخ يومية + WAL Archiving في Production، مع اختبار استعادة شهري في بيئة معزولة.
