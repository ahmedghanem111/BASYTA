# Phase 10 — Decision Traceability Matrix

| المرجع / القرار | القاعدة المعتمدة | التنفيذ في Phase 10 |
|---|---|---|
| **§5.1 Ride Commission** | `10%` من أجرة المشوار المكتمل فقط + Snapshot | `ride_commission_rate` (`10%`) + `CommissionSnapshot` في نفس معاملة `RIDE_COMPLETED` |
| **§5.1 / OD-017 Delivery Commission** | يبدأ بـ `10%` قابل للتعديل، على أجرة التوصيل فقط دون قيمة البضائع | `delivery_commission_rate` + `CommissionSnapshot` على `DeliveryOrder.fareAmount` فقط |
| **§5.2 / OD-018 Cash Model** | الكابتن يحصّل الكاش مباشرة؛ المنصة تسجل العمولات كمستحق على الكابتن | فصل حساب `1200 Captain Receivables` عن `2100 Captain Payables Held` و`Captain Economic Entitlements` |
| **§5.3 / OD-002 Cancellation** | مجاني قبل التحرك؛ `70/30` بعد تحرك الكابتن، `50/50` عام | `CancellationFeeRecord` + قيد مزدوج على `CustomerReceivables` وتوزيع الاستحقاقات |
| **§5.4 Customer Debt** | قفل `CustomerProfile` / `CustomerFinancialProjection` ومنع الطلب عند `>= maxLimit` | `CustomerDueLimitService` + قفل `FOR UPDATE` في المعاملة |
| **§5.5 Captain Wallet** | عرض 5 مكونات منفصلة + سجل المدفوعات والتسويات | `CaptainWalletProjection` + `GET /api/v1/captain/wallet` |
| **§5.6 Captain Financial Suspension** | حظر قبول طلبات جديدة عند تجاوز `captain_debt_threshold` دون إلغاء النشط | فحص ذري داخل `acceptOfferAtomically` + إعادة التفعيل عند تأكيد الدفع |
| **§6 Double-Entry Ledger** | قيد مزدوج متوازن (`Debits = Credits`) بـ `DECIMAL(12,2)` و`EGP` غير قابل للتعديل | `ChartOfAccount`, `JournalEntry`, `JournalLine`, `FinancialTransaction` + عكس القيود فقط (`Reversal`) |
| **§8 Captain Payments** | `CASH_HANDOVER`, `BANK_TRANSFER`, `E_WALLET_TRANSFER` جزئي وكلي بعد تأكيد الإدارة | `CaptainPayment` + `PaymentAllocation` (FIFO) + `AuditLog` ذري |
| **§9–10 / OD-015 Settlements** | خميس `23:59 Africa/Cairo` + نافذة 24 ساعة + اعتراضات + اعتماد إداري صريح | `SettlementPeriod`, `SettlementItem`, `SettlementObjection` + منع التلقائية ومنع الإغلاق مع اعتراض مفتوح |
| **§15 Open Threshold** | `captain_debt_threshold` بدون قيمة ابتدائية معتمدة في الوثائق | إعداد قابل للتهيئة (`null` مبدئيًا حتى يحدده المسؤول الإداري المخوّل) |
