# Phase 09 — Final Technical Audit Report

**المشروع:** بسيطة / BASYTA  
**نطاق المراجعة:** مراجعة فنية دقيقة للكود الفعلي وSchema وMigrations والاختبارات والوثائق الخاصة بـ Phase 09 (دون تعديل أي كود).

---

## ملخص تنفيذي للنتائج

| المحور | التقييم |
|---|---|
| 1. `CaptainActiveAssignment` | **PASS** (تمت إضافة قفل `FOR UPDATE OF cp` وإعادة فحص أهلية الكابتن داخل معاملة القبول في Phase 09.1) |
| 2. Order Events | **PASS** (تم تطبيق `Transactional Outbox` عبر `outbox_events` و`OutboxWorkerService` بدلالة `At-least-once` في Phase 09.1) |
| 3. Cancellation | **PASS** |
| 4. Financial Due Limit | **PASS** (مع توصية لقفل التزامن عند ربط Phase 10) |
| 5. Delivery OTP | **PASS** (تمت إضافة `RateLimitGuard` و`@RateLimit` على `pod-otp/resend` و`complete` في Phase 09.1) |
| 6. Captain Dispatch | **PASS** |
| 7. Tests & Regression | **PASS** |

---

## 1. `CaptainActiveAssignment` — **PASS (مُحدّث في Phase 09.1)**

- **وجود `UNIQUE` يمنع تكرار `(order_type, order_id)` (`PASS`)**:
  - **الملفات والأسطر**: `apps/api/prisma/schema.prisma` (L245–L253) و`apps/api/prisma/migrations/20261222010000_phase07_backend_core/migration.sql` (L117, L155).
  - **الأدلة**: `PRIMARY KEY ("captain_id")` يمنع أكثر من طلب نشط للكابتن، و`CREATE UNIQUE INDEX "captain_active_assignments_order_type_order_id_key" ON "captain_active_assignments"("order_type", "order_id")` يمنع تعيين أكثر من كابتن للطلب نفسه.
- **أمان تحرير التعيين (`PASS`)**:
  - **الملف**: `apps/api/src/modules/orders/orders.repository.ts` (`transitionRideStatusAtomically`, `transitionDeliveryStatusAtomically`, `cancelOrderAtomically`).
  - **الأدلة**: جميع عمليات التحرير تنفذ `deleteMany({ where: { captainId, orderType, orderId } })` داخل نفس `$transaction`، ما يمنع تحرير تعيين طلب آخر بالخطأ.
- **الحماية من Assignment غير متوافق مع حالة الطلب/الكابتن (`PASS`)**:
  - **الدليل**: في `acceptOfferAtomically` (`apps/api/src/modules/orders/orders.repository.ts`) يتم قفل صف `captain_profiles` (`FOR UPDATE OF cp`) بالتوازي مع قفل صف الطلب والتحقق من `user_status === 'ACTIVE'` و`approval_status === 'APPROVED'` (`403 CAPTAIN_NOT_APPROVED`) و`availability === 'AVAILABLE'` (`409 CAPTAIN_UNAVAILABLE`) داخل نفس `$transaction`، وتم إثبات ذلك باختبار تزامن حقيقي في `phase09-1-hardening.e2e-spec.ts`.

---

## 2. Order Events — **PASS (مُحدّث في Phase 09.1)**

- **هل تستخدم Transactional Outbox؟ (`نعم`)**:
  - **الملفات**: `apps/api/prisma/schema.prisma` (`OutboxEvent`), `apps/api/prisma/migrations/20261222040000_phase09_1_outbox_hardening/migration.sql`, `apps/api/src/modules/orders/orders.repository.ts`, `apps/api/src/modules/orders/events/outbox-worker.service.ts`.
  - **الأدلة**: تُحفظ الأحداث السبعة في `outbox_events` داخل نفس `$transaction` الخاصة بتغييرات الطلبات، ويعالجها `OutboxWorkerService` باستخدام `FOR UPDATE SKIP LOCKED` واستعادة `PROCESSING` منتهي الـ Lease و`Exponential Backoff` بدلالة **At-least-once Delivery** مع `eventId` لتمكين المستهلكين من `Idempotency`.

---

## 3. Cancellation — **PASS**

- **ذرية تغيير الحالة و`Fee Intent`**:
  - **الملف**: `apps/api/src/modules/orders/orders.repository.ts` (`cancelOrderAtomically`).
  - **الأدلة**: تقفل صف الطلب بـ `SELECT ... FOR UPDATE` وتُنشئ `Cancellation` (`feeIntentStatus`) وتُحدث الحالة إلى `CANCELLED` وتحرر `CaptainActiveAssignment` وتُسجل `OrderStatusHistory` في معاملة واحدة.
- **الحماية من تسجيل `Fee Intent` مرتين**:
  - **الملف**: `apps/api/prisma/schema.prisma` (`Cancellation` `@unique` على `rideOrderId` و`deliveryOrderId` و`idempotencyKey`) + فحص الإعادة المتماثلة (`idempotent: true`) في `cancelOrderAtomically`.
- **تطابق قواعد المعاينة والتأكيد**:
  - **الملف**: `apps/api/src/modules/orders/domain/order-state-machine.ts` (`canCustomerCancel`, `doesCancelIncurFee`).
  - **الأدلة**: كل من `getCancellationPreview` و`cancelOrderAtomically` يستخدمان الدالتين نفسيهما وإعداد `cancellation_fee` من `platform_settings`.

---

## 4. Financial Due Limit — **PASS**

- **فحص `CustomerDueLimitChecker`**:
  - **الملف**: `apps/api/src/modules/financial/financial-due-limit.contract.ts` (`CustomerDueLimitService`).
  - **الأدلة**: يفشل بأمان (`422 CUSTOMER_PROFILE_NOT_FOUND`) عند غياب ملف العميل، ويستخدم حدًا احتياطيًا (`100 EGP`) عند غياب الإعداد، ويرفض الطلب (`422 CUSTOMER_DUE_LIMIT_EXCEEDED`) عند بلوغ الحد، ولا يكتب أي قيود مالية.
- **مخاطرة التزامن في Phase 10**:
  - في `Phase 09` لا يتغير `customerDueBalance` أثناء إنشاء الطلب. عند تفعيل `Phase 10`، يُوصى بقفل صف `CustomerProfile` (`FOR UPDATE`) عند احتساب/تحصيل المديونية لمنع تجاوز الحد في الطلبات المتزامنة.

---

## 5. Delivery OTP — **PASS (مُحدّث في Phase 09.1)**

- **TTL, Max Attempts, Resend Cooldown, Rate Limiting**:
  - **الملفات**: `apps/api/src/modules/orders/services/delivery-proof-otp.service.ts`, `apps/api/src/modules/orders/orders.controller.ts`, `apps/api/src/common/guards/rate-limit.guard.ts`.
  - **الأدلة**: تم تطبيق `TTL` (15 دقيقة)، و`maxAttempts` (5)، و`resendCooldown` (60 ثانية)، و`POD_MAX_RESENDS` (5)، بالإضافة إلى `@UseGuards(RateLimitGuard)` + `@RateLimit` على `pod-otp/resend` (`max: 5 / 60s`, key `pod_otp_resend:${ip}`) و`complete` (`max: 10 / 60s`, key `pod_otp_complete:${ip}`).
  - **ملاحظة تشغيلية**: قيم `POD_OTP_TTL_MS` و`POD_RESEND_COOLDOWN_MS` ثوابت برمجية حاليًا، ومخزن `RateLimitGuard.buckets` ذاكري محلي (مناسب للـ Modular Monolith أحادي العملية، ويُنقل إلى Redis عند التوسع الأفقي).
- **Single-use, Atomic Consumption, Replay Protection, Constant-time, Rotation, No Logs**:
  - **PASS**: `verifyAndConsumePodOtp` (L134–L145) تستخدم `updateMany` الذري بشرط `consumedAt: null` و`expiresAt > NOW()`، و`crypto.util.ts` يستخدم `timingSafeEqual` ويدعم `OTP_HMAC_SECRET_CURRENT` و`PREVIOUS` دون أي طباعة للرمز في السجلات أو تخزينه كنص صريح.

---

## 6. Captain Dispatch — **PASS**

- **انتهاء العرض بعد 90 ثانية بتوقيت Backend**: `orders.repository.ts` (`OFFER_TIMEOUT_SECONDS = 90`, `expiresAt <= Date.now()`).
- **رفض العرض المنتهي ومنع التعارض**: `acceptOfferAtomically` يحدّث العرض إلى `EXPIRED` ويرجع `409 OFFER_EXPIRED`، وقيد `CaptainActiveAssignment` يمنع العروض المتعارضة.
- **تحرير Assignment عند كل Terminal State**: يتم في `COMPLETED`, `DELIVERED`, و`CANCELLED`؛ أما `EXPIRED` فلا يكون لها كابتن معين أصلًا (وقرار `Order Search Expiry` موثق في `OD-027`).

---

## 7. Tests & Regression — **PASS**

- **الأعداد الفعلية لـ Test Cases (تم تشغيلها فعليًا)**:
  - **Unit Tests (`apps/api`, `6` suites, `12` test cases)**: `crypto.util.spec.ts` (`3`), `captains.service.spec.ts` (`2`), `pricing.service.spec.ts` (`2`), `order-state-machine.spec.ts` (`3`), `outbox-worker.service.spec.ts` (`1`), `health.controller.spec.ts` (`1`).
  - **Unit Tests (بقية الـ Monorepo, `7` suites, `14` test cases)**: `config` (`3`), `design-tokens` (`3`), `localization` (`3`), `shared-types` (`2`), `customer-mobile` (`1`), `captain-mobile` (`1`), `admin-web` (`1`).
  - **E2E Tests (`apps/api`, `5` suites, `16` test cases)**: `app.e2e-spec.ts` (`2`, mock Prisma), `phase07-core.e2e-spec.ts` (`4`, real DB), `phase08-maps-pricing.e2e-spec.ts` (`4`, real PostGIS), `phase09-orders-dispatch.e2e-spec.ts` (`3` حالات مركبة على `basyta_dev` `127.0.0.1:5435`), `phase09-1-hardening.e2e-spec.ts` (`3` حالات مركبة على `basyta_dev` `127.0.0.1:5435`).
- **التزامن الحقيقي والانحدار**: اختبارات `Promise.all` نُفذت على PostgreSQL الحقيقي (`[200, 409]` و`[200, 401]`)، ونجحت جميع اختبارات المراحل `06–08` دون أي تراجع.
