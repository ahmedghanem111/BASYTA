# Phase 10.9 — Discovery Report

**التاريخ:** 2026-12-23  
**قاعدة البيانات المستهدفة:** `basyta_dev` على `127.0.0.1:5435` (تم التحقق من `DATABASE_URL`، وتم أخذ نسخة احتياطية كاملة `basyta_dev_pre_phase10_9.sql` بحجم `438,231` بايت).

## 1. الخلل A — حد مديونية العميل (`Workstream A`)
- **الدليل**: في `apps/api/src/modules/orders/orders.service.ts` (السطر `52` للمشاوير والسطر `99` للتوصيل)، يتم استدعاء `dueLimitChecker.assertCustomerWithinDueLimit(customerId)` **قبل** بدء معاملة `$transaction` في `OrdersRepository.createRideOrderWithOffers` / `createDeliveryOrderWithOffers` ودون تمرير `tx`.
- **الإصلاح المطلوب**: نقل فحص `assertCustomerWithinDueLimit(customerId, tx)` إلى **داخل** نفس `$transaction` التي تنشئ الطلب في `OrdersRepository` بحيث يتفعل قفل `SELECT ... FOR UPDATE` على `customer_profiles` وتهيئة `customer_financial_projections` بأمان تحت التزامن.

## 2. الخلل B — عكس المدفوعات وتوزيع FIFO (`Workstream B`)
- **الدليل**: في `apps/api/src/modules/financial/posting/financial-posting.service.ts` (`reverseTransactionWithProjections`)، عكس `CAPTAIN_PAYMENT_CONFIRMED` يعيد `platformDebt` في المحفظة، لكنه لا يوسم `captain_payments.status` كـ `REVERSED` ولا يبطل فعالية سجلات `payment_allocations`، كما أن استعلام FIFO في `captain-payments.service.ts` يجمع كل `payment_allocations` دون استثناء المعكوسة.
- **الإصلاح المطلوب**: إضافة حالة `REVERSED` إلى `CaptainPaymentStatus` وحقلي `reversedAt` و`reversalTransactionId` إلى `PaymentAllocation` عبر Migration جديدة (`20261223010000_phase10_9_integrity_hardening`) دون حذف أو تعديل الأسطر المحاسبية الأصلية، وتصفية FIFO بـ `pa."reversed_at" IS NULL` مع tie-breaker حتمي `ft."id" ASC`.

## 3. الفجوة C — تزامن التسويات الأسبوعية (`Workstream C`)
- **الدليل**: في `SettlementsService.generateForCaptain`، يتم تنفيذ `findUnique` ثم `create` داخل `$transaction`. عند تشغيل مهمتين متزامنتين لنفس الكابتن والفترة، قد تنجح `findUnique` في كلتيهما ثم تفشل الثانية بـ `P2002`.
- **الإصلاح المطلوب**: استخدام `pg_advisory_xact_lock` + معالجة `P2002` الحتمية وإرجاع السجل الموجود بشكل Idempotent.

## 4. الفجوة D — أمان الـ APIs وتقييد المعدل (`Workstream D`)
- **الدليل**: `CaptainFinancialController` و`AdminFinancialController` و`SettlementsModule` لا تطبق `RateLimitGuard`؛ و`RateLimitGuard` يعتمد على `req.ip` فقط دون تمييز `principal.userId`.
- **الإصلاح المطلوب**: دعم مفتاح المستخدم المصادق عليه (`u:${userId}:ip:${ip}`) مع ترويسة `Retry-After`، وتطبيق `@UseGuards(RateLimitGuard)` + `@RateLimit` على المسارات المالية الحساسة مع توثيق حدود المخزن الذاكري.
