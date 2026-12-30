# Phase 10.9 — Implementation Report (Financial Integrity Hardening)

1. **Workstream A — Customer Debt Limit Integrity**:
   - نقل فحص `assertCustomerWithinDueLimit(customerId, tx)` إلى داخل `$transaction` في `OrdersRepository.createRideOrderWithOffers` و`createDeliveryOrderWithOffers`، مع إزالة الفحص السابق المنفصل من `OrdersService`، وتأمين تهيئة `customer_financial_projections` بـ `INSERT ... ON CONFLICT DO NOTHING` وقفل `customer_profiles` بـ `FOR UPDATE`.
2. **Workstream B — Captain Payment Reversal & FIFO**:
   - إضافة `CaptainPaymentStatus.REVERSED` وحقلي `reversedAt` و`reversalTransactionId` على `PaymentAllocation`.
   - تحديث `FinancialPostingService.reverseTransactionWithProjections` لقفل `captain_payments` (`FOR UPDATE`) وتحديث حالتها إلى `REVERSED` ووسم `payment_allocations` دون حذف أي سجل تاريخي أو قيد يومية.
   - تصفية استعلام FIFO في `CaptainPaymentsService.confirmPayment` بـ `pa."reversed_at" IS NULL` وإضافة tie-breaker حتمي `ft."id" ASC`.
3. **Workstream C — Weekly Settlement Concurrency**:
   - إضافة `pg_advisory_xact_lock(hashtext(captainId || ':' || periodKey))` داخل `SettlementsService.generateForCaptain` مع معالجة حتمية لتعارض `P2002`.
4. **Workstream D — Financial API Security**:
   - ترقية `RateLimitGuard` لاستخدام مفتاح المستخدم المصادق عليه + IP (`${keyPrefix}:u:${userId}:ip:${ip}`) وإرجاع ترويسة `Retry-After`، وتطبيقه على جميع مسارات التعديل المالي الحساسة في `CaptainFinancialController`, `AdminFinancialController`, و`SettlementsController`.
