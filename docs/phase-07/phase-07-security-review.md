# Phase 07: Security Review Report

**المشروع:** بسيطة / BASYTA  
**المرحلة:** Phase 07 – Backend Core Development

| فئة الفحص الأمني | الآلية المنفذة | حالة التحقق |
|---|---|---|
| **Authentication Bypass** | `JwtAuthGuard` يتحقق من توقيع HS256 وصلاحية `exp` وحالة المستخدم النشط في DB عند كل طلب. | تم التحقق آليًا (`E2E`) |
| **Broken Access Control (RBAC)** | `RolesGuard` + `PermissionsGuard` يفصلان `CUSTOMER` / `CAPTAIN` / `ADMIN` والصلاحيات الدقيقة (`captains:approve`, `settings:manage`). | تم التحقق آليًا (`403` في `E2E`) |
| **IDOR** | جميع مسارات `/users/me`, `/customers/me`, `/captains/me` تستمد الهوية من `principal.userId` داخل التوكن وليس من `body`/`params`؛ وفحص prefix للمستندات. | تم التحقق آليًا (`Unit` + `E2E`) |
| **Mass Assignment** | `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })` يرفض أي حقول غير مصرح بها مثل `role` أو `status`. | تم التحقق آليًا (`400` في `E2E`) |
| **SQL Injection** | جميع الاستعلامات عبر Prisma Parameterized Queries. | مطبق |
| **Password Security** | كلمات مرور الإدارة مجزأة بـ `scrypt` + 16-byte random salt + `timingSafeEqual`؛ ولا تُرجع في أي استجابة. | تم التحقق آليًا (`Unit`) |
| **4-Digit OTP Security (`ADR-013`)** | تخزين `HMAC-SHA256` بمفتاح خارجي (`OTP_HMAC_SECRET_CURRENT`/`PREVIOUS`) + TTL + حد 5 محاولات + مهلة 60s + استهلاك ذري لمرة واحدة + عدم الطباعة في السجلات. | تم التحقق آليًا (`Unit` + `E2E`) |
| **Token Lifecycle** | تدوير `RefreshSession` + تخزين `sha256` + كشف إعادة الاستخدام (`REFRESH_TOKEN_REUSED`) وإبطال جميع الجلسات عند الإيقاف أو الاختراق. | تم التحقق آليًا (`E2E`) |
| **Rate Limiting** | `RateLimitGuard` على `otp/request`, `otp/verify`, `admin/login`, `refresh`. | تم التحقق آليًا (`429` في `E2E`) |
| **Headers, CORS & Error Leakage** | `helmet()` + `CORS_ORIGINS` + `AllExceptionsFilter` يخفي تفاصيل الأخطاء الداخلية ويعيد `requestId` فقط. | مطبق ومختبر |

## المخاطر المتبقية
- `RateLimitGuard` الحالي يعتمد الذاكرة المحلية (`In-Memory`) لنسخة واحدة؛ يجب ترقيته إلى مخزن مشترك (مثل Redis) قبل تشغيل أكثر من نسخة Backend (`Phase 11`/`13`).
- يجب تهيئة حساب Super Admin أولي عبر آلية آمنة عند النشر دون تضمين كلمات مرور في المستودع.
