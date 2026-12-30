# Phase 09: Orders & Dispatch Engine — Execution Plan

**المشروع:** بسيطة / BASYTA  
**المرحلة:** Phase 09 – Orders & Dispatch Engine  
**المرجع:** `phase-02`, `phase-05`, `phase-07`, `phase-08`, `ADR-012`, `ADR-013`, `OD-002`, `OD-004`, `OD-005`, `OD-014`, `OD-018`

---

## 1. نطاق المرحلة (Scope)

بناء محرك الطلبات والتوزيع في `apps/api` (`OrdersModule`) مع الحفاظ الصارم على فصل `RideOrder` و`DeliveryOrder`:
1. **إنشاء طلبات المشاوير (`RideOrder`) والتوصيل (`DeliveryOrder`)**:
   - التحقق من صلاحية العميل وعدم تجاوز حد المديونية عبر `CustomerDueLimitContract`.
   - التحقق من إحداثيات الالتقاط والوجهة والمسار والسعر الثابت عبر `MapsZonesService` و`PricingService` (`Phase 08`).
   - حفظ `Price Snapshot` غير قابل للتغيير وقت إنشاء الطلب.
2. **التوزيع والقبول الذري (`Dispatch & Acceptance`)**:
   - واجهة `DispatchStrategyInterface` مع استراتيجية حتمية مبدئية للكباتن المؤهلين (دون ادعاء القرب الجغرافي).
   - عروض `CaptainOffer` بمهلة قبول **90 ثانية** (منفصلة عن انتهاء صلاحية الطلب).
   - القبول الذري عبر `SELECT ... FOR UPDATE` + `CaptainActiveAssignment` (`UNIQUE(captain_id)`) + Idempotency.
3. **إدارة دورة الحياة (`State Machines`)**:
   - المشاوير: `REQUESTED → SEARCHING_FOR_CAPTAIN → ACCEPTED → CAPTAIN_ARRIVING → IN_PROGRESS → COMPLETED` (`CANCELLED` / `EXPIRED`).
   - التوصيل: `REQUESTED → SEARCHING_FOR_CAPTAIN → ACCEPTED → CAPTAIN_GOING_TO_PICKUP → PACKAGE_PICKED_UP → IN_DELIVERY → DELIVERED` (`CANCELLED` / `EXPIRED`).
   - تسجيل كل انتقال في `OrderStatusHistory` داخل نفس المعاملة.
4. **الإلغاء ورسوم الإلغاء**:
   - معاينة الرسوم قبل التأكيد، وتنفيذ الإلغاء بـ `Idempotency` وتسجيل `feeIntentStatus` للمحرك المالي لاحقًا دون تعديل `LedgerEntry` أو `customerDueBalance` في Phase 09.
5. **إثبات التسليم (`DeliveryProofOtp`)**:
   - OTP مستقل من 4 أرقام بـ `HMAC-SHA256` خارجي، مع `TTL`، ومحاولات محدودة، واستهلاك ذري لمرة واحدة، وصورة اختيارية عبر `StorageProvider`.
6. **أحداث التكامل (`OrderEventsPublisher`)**:
   - إطلاق الأحداث السبعة بأمان دون Socket.IO أو GPS Tracking.

---

## 2. قاعدة البيانات والـ Migrations

- إضافة نماذج: `RideOrder`, `DeliveryOrder`, `OrderStatusHistory`, `CaptainOffer`, `Cancellation`, `DeliveryProofOtp`, `IdempotencyRecord` مع مفاتيح خارجية صريحة (`ride_order_id` / `delivery_order_id` + `CHECK (num_nonnulls(...) = 1)`) لضمان السلامة المرجعية الكاملة.
- التطبيق حصرًا على `127.0.0.1:5435/basyta_dev`.
