# Phase 09: Implementation Report (Orders & Dispatch Engine)

**المشروع:** بسيطة / BASYTA  
**المرحلة:** Phase 09 – Orders & Dispatch Engine

---

## 1. ما تم تنفيذه فعليًا

1. **قاعدة البيانات والـ Migration (`20261222030000_phase09_orders_dispatch`)**:
   - فصل جدولي `ride_orders` و`delivery_orders` مع دقة `DECIMAL(12,2)` للأسعار و`pricing_snapshot_at`.
   - إنشاء `order_status_history`, `captain_offers`, `cancellations`, `delivery_proof_otps`, `idempotency_records` بمفاتيح خارجية صريحة (`ride_order_id` / `delivery_order_id`) وقيود `CHECK (num_nonnulls(...) = 1)`.
   - إعادة استخدام `captain_active_assignments` (`UNIQUE(captain_id)`) من `Phase 07` دون تكرار.
   - بذر صلاحيات `orders:read` و`orders:manage` وإعداد `cancellation_fee` الافتراضي.
2. **التكامل المالي والأحداث (`Phase 09.1 Hardening`)**:
   - `CustomerDueLimitService` (`CUSTOMER_DUE_LIMIT_CHECKER`) لفحص `max_customer_due_limit` قبل إنشاء الطلب دون تعديل قيود مالية.
   - استبدال النشر الذاكري المباشر بـ **Transactional Outbox** (`outbox_events` في Migration `20261222040000_phase09_1_outbox_hardening`) لحفظ الأحداث السبعة ذريًا داخل نفس `$transaction` الخاصة بتغييرات الطلبات، مع `OutboxWorkerService` (`FOR UPDATE SKIP LOCKED`، استعادة Lease، وExponential Backoff بدلالة `At-least-once`).
3. **التوزيع والقبول الذري ودورة الحياة**:
   - `DeterministicEligibleCaptainStrategy` (`DISPATCH_STRATEGY`) + مهلة عرض **90 ثانية** منفصلة عن انتهاء الطلب.
   - قبول ذري عبر `SELECT ... FOR UPDATE` على صف الطلب وصف `captain_profiles` (`FOR UPDATE OF cp`) لإعادة التحقق الذري من `user_status = 'ACTIVE'` و`approval_status = 'APPROVED'` و`availability = 'AVAILABLE'` + `CaptainActiveAssignment` + Idempotency.
   - تحرير `CaptainActiveAssignment` ذريًا عند `COMPLETED` / `DELIVERED` / `CANCELLED`.
4. **الإلغاء وإثبات التسليم**:
   - معاينة الرسوم قبل الإلغاء، وتطبيق الرسوم فقط في `CAPTAIN_ARRIVING` / `CAPTAIN_GOING_TO_PICKUP` بتسجيل `feeIntentStatus = PENDING_FINANCIAL_POSTING` دون إنشاء قيود Ledger في Phase 09.
   - `DeliveryProofOtpService` مستقل عن Auth، بـ `HMAC-SHA256` خارجي، مع TTL، ومحاولات محدودة، واستهلاك ذري لمرة واحدة، وحماية HTTP عبر `RateLimitGuard` على `pod-otp/resend` (`5/min`) و`complete` (`10/min`).
