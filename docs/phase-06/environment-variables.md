# متغيرات البيئة وإدارة الأسرار (Environment Variables)

يتم التحقق من جميع المتغيرات عند إقلاع الـ API عبر `validateApiEnv` في `@basyta/config`.

## القوالب المتوفرة

- `.env.example` (القالب العام)
- `.env.development.example` (بيئة التطوير)
- `.env.test.example` (بيئة الاختبارات)
- `.env.staging.example` (بيئة Staging)

## المتغيرات الرئيسية

- `NODE_ENV`, `API_PORT`, `DATABASE_URL`, `REDIS_URL`, `CORS_ORIGINS`
- `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_ACCESS_TTL`, `JWT_REFRESH_TTL`
- `OTP_HMAC_SECRET_CURRENT`, `OTP_HMAC_SECRET_PREVIOUS` (لتأمين OTP ذي الـ 4 أرقام خارج قاعدة البيانات)
- `STORAGE_PROVIDER`, `STORAGE_ENDPOINT`, `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY`
- `GOOGLE_MAPS_SERVER_KEY`, `SMS_PROVIDER`, `SMS_PROVIDER_API_KEY`, `PUSH_PROVIDER`, `FCM_PROJECT_ID`

## تخزين مستندات طلبات الكباتن

- التخزين المحلي الخاص متاح للتطوير والاختبارات فقط.
- لا تنشر Staging أو Production مع طلبات انضمام الكباتن حتى يتوفر موصل S3-compatible للصور الخاصة؛ سيوقف الـ API الإقلاع بدل حفظ المستندات محليًا على نحو غير دائم.
- إعداد `STORAGE_PROVIDER=s3-compatible` حاليًا مرفوض صراحةً لمستندات طلبات الكباتن إلى أن يكتمل هذا الموصل.

## بيانات التطوير التجريبية

- شغّل `pnpm --filter @basyta/api seed:dev` بعد ضبط `DATABASE_URL` و`NODE_ENV=development` أو `test`.
- يجب تمرير `BASYTA_ALLOW_DEVELOPMENT_SEED=true` صراحةً في نفس جلسة الأمر. يقبل السكربت قاعدة محلية فقط ويشترط أن يوضح اسمها أنها `dev` أو `test`.
- لا يحذف السكربت سجلات ولا يحدّث بيانات موجودة؛ تعارضات المعرّفات أو الهواتف أو الرقم القومي تُتخطى وتظهر في الملخص.

## إنشاء الأسرار وتدويرها

- يتم توليد الأسرار بأمر: `openssl rand -hex 32` وحقنها عبر Secret Manager في Staging/Production.
- لتدوير `OTP_HMAC_SECRET`: يتم نقل المفتاح الحالي إلى `OTP_HMAC_SECRET_PREVIOUS` ووضع المفتاح الجديد في `OTP_HMAC_SECRET_CURRENT` دون إبطال الرموز النشطة لحظة التدوير.
