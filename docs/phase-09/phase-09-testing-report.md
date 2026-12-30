# Phase 09: Testing Report

**المشروع:** بسيطة / BASYTA  
**المرحلة:** Phase 09 – Orders & Dispatch Engine

## 1. ملخص النتائج الفعلية المرصودة

| الاختبار / الفحص | الأمر | العدد الفعلي / النتيجة |
|---|---|---|
| TypeScript Check | `pnpm typecheck` | **ناجح (`12/12` مهام)** |
| ESLint | `pnpm lint` | **ناجح** |
| Monorepo Build | `pnpm build` | **ناجح (خروج `0`)** |
| Unit Tests | `pnpm test` | **ناجح (`12/12` مهام؛ `12/12` اختبار وحدة في `apps/api` عبر `6` ملفات، و`14` اختبارًا في بقية الـ Monorepo)** |
| API & Concurrency E2E | `pnpm --filter @basyta/api test:e2e` | **ناجح (`5/5` ملفات، `16/16` اختبار على `basyta_dev` `5435`)** |

## 2. تفاصيل اختبارات Phase 09 وPhase 09.1
- **`order-state-machine.spec.ts` (`3/3` اختبارات وحدة)**: انتقالات المشاوير والتوصيل، حظر إعادة فتح الحالات النهائية، وحساب استحقاق رسوم الإلغاء.
- **`outbox-worker.service.spec.ts` (`1/1` اختبار وحدة)**: التحقق من `Exponential Backoff` وإعادة المحاولة ثم التحول إلى `FAILED` عند استنفاد `maxAttempts`.
- **`phase09-orders-dispatch.e2e-spec.ts` (`3/3` اختبارات تكامل وتزامن شاملة على PostgreSQL/PostGIS الحقيقي)**:
  - إنشاء المشاوير بـ `Idempotency-Key`، ثبات `Price Snapshot` بعد تعديل سعر المسار، رفض التلاعب بالسعر (`400`)، رفض خارج النطاق (`422`)، منع تجاوز حد المديونية (`422`)، IDOR (`403`)، واستبعاد الكباتن غير المعتمدين.
  - **تزامن حقيقي (`Promise.all`)**: قبول كابتنين لنفس الطلب (`[200, 409]`)، قبول كابتن واحد لمشوار وتوصيل في آنٍ واحد (`[200, 409]`)، وإعادة المحاولة الآمنة (`200`).
  - رفض العرض المنتهي (`409 OFFER_EXPIRED`)، دورة التوصيل الكاملة مع `DeliveryProofOtp` (بدون نص صريح في DB، رفض الرمز الخاطئ `401`، وتزامن استهلاك الرمز `[200, 401]`)، ومعاينة الإلغاء + الإلغاء المتزامن بـ `Idempotency-Key` مع إبقاء `customerDueBalance = 0` في Phase 09.
- **`phase09-1-hardening.e2e-spec.ts` (`3/3` اختبارات تكامل وتزامن حقيقية على `basyta_dev`)**:
  - حفظ `OutboxEvent` ذريًا مع الطلب (`PENDING`)، التراجع المزدوج (`Rollback`) عند فشل المعاملة، منع المعالجة المزدوجة بين عاملين متزامنين (`SKIP LOCKED`)، استعادة `PROCESSING` منتهي الـ Lease، و`Idempotent Consumer` عبر `eventId`.
  - إعادة فحص أهلية الكابتن بالتزامن مع تغيير `availability` إلى `UNAVAILABLE` (`[200, 409]`).
  - فرض `RateLimitGuard` على `pod-otp/resend` (`5/min -> 429`) و`complete` (`10/min -> 429`).
