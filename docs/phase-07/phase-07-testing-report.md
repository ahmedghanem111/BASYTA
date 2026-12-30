# Phase 07: Testing Report

**المشروع:** بسيطة / BASYTA  
**المرحلة:** Phase 07 – Backend Core Development

## 1. ملخص النتائج الفعلية المرصودة

| الاختبار / الفحص | الأمر | النتيجة |
|---|---|---|
| TypeScript Check | `pnpm typecheck` | **ناجح (`12/12` مهام)** |
| ESLint | `pnpm lint` | **ناجح** |
| Monorepo Build | `pnpm build` | **ناجح (`8/8` حزم وتطبيقات)** |
| Unit Tests (`apps/api` + Monorepo) | `pnpm test` | **ناجح (`12/12` مهام؛ `6/6` اختبارات وحدة في `apps/api`)** |
| API & DB Integration E2E | `pnpm --filter @basyta/api test:e2e` | **ناجح (`2/2` ملفات، `6/6` اختبارات على `basyta_dev` `5435`)** |

## 2. تفاصيل سيناريوهات الاختبار المنفذة في `apps/api`

1. **`src/common/crypto/crypto.util.spec.ts` (`3/3`)**:
   - تشفير والتحقق من كلمات المرور بـ `scrypt`.
   - توليد 4-digit OTP، التحقق من HMAC بمفتاحي التدوير (`CURRENT` و`PREVIOUS`)، ورفض التلاعب بالـ `targetId`.
   - توقيع والتحقق من JWT HS256 ورفض التوكن المنتهي أو المعدّل.
2. **`src/modules/captains/captains.service.spec.ts` (`2/2`)**:
   - منع الكابتن غير المعتمد (`PENDING`) من تفعيل `AVAILABLE` (`CAPTAIN_NOT_APPROVED`).
   - منع تسجيل مستند بمسار لا يتبع الكابتن (`INVALID_DOCUMENT_OWNERSHIP`).
3. **`test/phase07-core.e2e-spec.ts` (`4/4` على قاعدة `basyta_dev` الحية)**:
   - إتمام تسجيل دخول العميل بـ 4-digit OTP، التأكد من حفظ `otp_hmac` وليس الرمز الصريح، ومنع إعادة استخدام نفس الرمز (`401`).
   - منع `Mass Assignment` (`PATCH /users/me` مع `{ role: "ADMIN" }` → `400`)، ومنع وصول العميل لمسارات الإدارة والكابتن (`403`)، وتدوير `Refresh Token` واكتشاف إعادة استخدام التوكن المسحوب (`401 REFRESH_TOKEN_REUSED`).
   - فرض اعتماد الكابتن، ومنع `OPERATIONS_MANAGER` من تعديل إعدادات المالية (`403 FORBIDDEN_PERMISSION`)، وتسجيل `AuditLog`، والتحقق من قيد `UNIQUE(captain_id)` في `CaptainActiveAssignment` على مستوى PostgreSQL.
   - فرض `RateLimitGuard` وإرجاع `429 RATE_LIMIT_EXCEEDED` عند تجاوز الحد.

## 3. اختبارات لم تُنفذ بعد
- إرسال SMS فعلي عبر مزود خارجي (`OD-011`) ورفع ملفات فعلي إلى S3 (`OD-025`) — تم اختبارها عبر `MockSmsProvider` و`LocalMockStorageProvider` وفق المعمارية المعتمدة.
