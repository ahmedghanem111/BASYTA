# Phase 09.1 — Final Hardening Report (Post-Audit Improvements)

**المشروع:** بسيطة / BASYTA  
**المرحلة:** Phase 09.1 – Post-Audit Improvements  
**قاعدة البيانات المستهدفة:** `basyta_dev` على `127.0.0.1:5435` (حاوية Docker المعزولة `basyta-postgres`)

---

## 1. ملخص التحسينات المنفذة

1. **إعادة فحص أهلية الكابتن ذريًا (`Atomic Captain Eligibility Revalidation`)**:
   - في `OrdersRepository.acceptOfferAtomically` (`apps/api/src/modules/orders/orders.repository.ts`): يتم قفل صف `captain_profiles` (`FOR UPDATE OF cp` مع `JOIN users`) داخل نفس `$transaction` الخاصة بقبول العرض.
   - تتم إعادة التحقق من `user_status === 'ACTIVE'` و`approval_status === 'APPROVED'` (يرجع `403 CAPTAIN_NOT_APPROVED`) و`availability === 'AVAILABLE'` (يرجع `409 CAPTAIN_UNAVAILABLE`) مع فحص مهلة الـ **90 ثانية** وقيد `CaptainActiveAssignment`.
2. **تقييد معدل الطلبات لإثبات التسليم (`Delivery OTP Rate Limiting`)**:
   - تفعيل `@UseGuards(RateLimitGuard)` و`@RateLimit` على المسارين في `CaptainOrdersController` (`apps/api/src/modules/orders/orders.controller.ts`):
     - `POST /api/v1/captain/orders/deliveries/:id/pod-otp/resend`: حد `5` طلبات كل `60` ثانية، بمفتاح `pod_otp_resend:${ip}`.
     - `POST /api/v1/captain/orders/deliveries/:id/complete`: حد `10` طلبات كل `60` ثانية، بمفتاح `pod_otp_complete:${ip}`.
   - تصدير `RateLimitGuard` من `AuthModule` واستخدام مخزن مشترك `RateLimitGuard.buckets` لمنع انقسام العدادات بين الوحدات.
3. **نظام Transactional Outbox للأحداث**:
   - **قاعدة البيانات**: Migration جديدة `20261222040000_phase09_1_outbox_hardening` لإنشاء جدول `outbox_events` وحالة `OutboxStatus` (`PENDING`, `PROCESSING`, `PUBLISHED`, `FAILED`) مع فهارس `(status, next_attempt_at)` و`(status, locked_until)` و`(aggregate_type, aggregate_id)`.
   - **الكتابة الذرية**: جميع عمليات تغيير الطلب (`createRideOrderWithOffers`, `createDeliveryOrderWithOffers`, `acceptOfferAtomically`, `declineOffer`, `transitionRideStatusAtomically`, `transitionDeliveryStatusAtomically`, `cancelOrderAtomically`) تكتب الأحداث السبعة داخل نفس `$transaction`.
   - **المعالج (`OutboxWorkerService`)**: يسحب الدفعات عبر `FOR UPDATE SKIP LOCKED`، يدعم استعادة الأحداث العالقة في `PROCESSING` بعد انتهاء `locked_until` (Lease Recovery)، ويعيد المحاولة بـ **Exponential Backoff** (`1000 * 2^(attempts - 1)` مللي ثانية) حتى `maxAttempts` ثم ينقل الحدث إلى `FAILED`.
   - **دلالة التسليم والقيود**: يعتمد النظام **At-least-once Delivery**؛ يضيف العامل معرف `eventId` لكل حدث قبل تمريره إلى `ORDER_EVENTS_PUBLISHER` لتمكين المستهلكين المستقبليين (Phase 10 / Phase 11) من تطبيق `Idempotency`.

---

## 2. نتائج الاختبارات وبوابات الجودة (مرصودة فعليًا)

| الفحص | الأمر | النتيجة الفعلية |
|---|---|---|
| TypeScript | `pnpm typecheck` | **ناجح (`12/12` مهام)** |
| ESLint | `pnpm lint` | **ناجح (`12/12` مهام)** |
| Build | `pnpm build` | **ناجح** |
| Unit Tests | `pnpm test` | **ناجح (`12/12` مهام: `12/12` في `apps/api` عبر `6` ملفات + `14/14` في بقية الـ Monorepo عبر `7` ملفات)** |
| E2E & Concurrency | `pnpm --filter @basyta/api test:e2e` | **ناجح (`5/5` ملفات، `16/16` اختبار على `basyta_dev` `127.0.0.1:5435`)** |

---

## 3. حالة بنود Final Technical Audit بعد Phase 09.1

| المحور | الحالة قبل 09.1 | الحالة بعد 09.1 |
|---|---|---|
| 1. `CaptainActiveAssignment` | NEEDS IMPROVEMENT | **PASS** |
| 2. Order Events (`Transactional Outbox`) | NEEDS IMPROVEMENT | **PASS** |
| 3. Cancellation | PASS | **PASS** |
| 4. Financial Due Limit | PASS | **PASS** |
| 5. Delivery OTP (+ Rate Limiting) | NEEDS IMPROVEMENT | **PASS** |
| 6. Captain Dispatch | PASS | **PASS** |
| 7. Tests & Regression | PASS | **PASS** |
