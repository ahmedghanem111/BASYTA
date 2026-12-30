# دليل استكشاف الأخطاء (Troubleshooting)

- **تعارض المنافذ:** تم تجنب المنافذ `3000` و`5000` و`5173..5175` و`5432` المشغولة على الجهاز، وتخصيص `4100` (API)، `5180` (Admin Web)، `5435` (PostgreSQL)، `6380` (Redis)، `8081`/`8082` (Metro).
- **فشل إقلاع الـ API بسبب البيئة:** راجع رسالة `Environment validation failed` للتأكد من وجود `DATABASE_URL` و`OTP_HMAC_SECRET_CURRENT` (>= 32 حرفًا) ومفاتيح JWT.
- **عدم توفر Docker محليًا:** تأكد من تثبيت وتشغيل Docker Desktop قبل تنفيذ `docker compose up -d`.
