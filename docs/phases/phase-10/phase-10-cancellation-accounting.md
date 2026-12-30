# Phase 10 — Cancellation Accounting

1. **الإلغاء المجاني**: قبل قبول الكابتن، أو بعد القبول وقبل تحركه، أو الإلغاء من الكابتن/الإدارة -> `feeAmount = 0.00` (لا قيود مالية).
2. **الإلغاء المستحق للرسوم (`CAPTAIN_ARRIVING` / `CAPTAIN_GOING_TO_PICKUP`)**:
   - ينشئ `OrdersRepository` سجل `Cancellation` بحالة `PENDING_FINANCIAL_POSTING` وحدث `OrderCancelled` في `outbox_events`.
   - يعالج `FinancialOutboxConsumer` الحدث ذريًا:
     - توزيع `70%` للكابتن / `30%` للمنصة (أو `50/50` للحالات العامة القابلة للتهيئة).
     - قيد `DR 1100 Customer Receivables`, `CR 2200 Captain Economic Entitlements`, `CR 4200 Platform Cancellation Revenue`.
     - تحديث `CustomerProfile.customerDueBalance` و`CustomerFinancialProjection` ذريًا.
     - عدم احتساب حصة الكابتن ضمن `heldByPlatform` قبل التحصيل الفعلي.
3. **التحصيل (`CANCELLATION_FEE_COLLECTED`)**:
   - عند تحصيل الرسوم عبر الإدارة، تُصفّر مديونية العميل وتُرحّل حصة الكابتن من `2200` إلى `2100 Captain Payables Held by Platform`.
