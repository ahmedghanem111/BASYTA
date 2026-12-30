# Phase 10 — Implementation Plan

**المرجع:** `docs/phases/phase-10/phase-10-discovery-report.md`

## جدول التنفيذ المرحلي (10.1 – 10.8)

| المرحلة الفرعية | النطاق والمخرجات | معايير القبول |
|---|---|---|
| **10.1 Financial Foundation** | `MoneyDecimal` utility، شجرة الحسابات (`ChartOfAccount`)، `JournalEntry` + `JournalLine` + `FinancialTransaction`، التحقق الصارم `Total Debits = Total Credits`، منع التعديل/الحذف (`Restrict`)، `FinancialSettings`، واختبارات الوحدة. | نجاح `prisma migrate deploy` على `basyta_dev` (5435)؛ اجتياز اختبارات التوازن الحسابي والتقريب. |
| **10.2 Commission & Cancellation** | مستهلك أحداث `Outbox` (`FinancialOutboxConsumer`)، قيد عمولة المشاوير (`10%`)، قيد عمولة التوصيل (`delivery_commission_rate` على أجرة التوصيل فقط)، `CommissionSnapshot`، وقيد رسوم الإلغاء (`70/30` و`50/50`) وتحديث مديونية العميل ذريًا. | عدم تكرار القيد عند تكرار الحدث؛ تطابق الأرصدة المحاسبية. |
| **10.3 Wallet & Debt** | `CaptainWalletProjection` و`CustomerFinancialProjection` (محدثة ذريًا مع القيود)، APIs محفظة الكابتن المفصلة (5 أرصدة منفصلة)، قفل التزامن لفحص مديونية العميل، وفحص حد مديونية الكابتن داخل `acceptOfferAtomically`. | منع قبول طلبات جديدة للكابتن المقيد ماليًا دون إلغاء الطلب النشط؛ نجاح اختبارات التزامن. |
| **10.4 Payments & Collections** | `CaptainPayment` (`CASH_HANDOVER`, `BANK_TRANSFER`, `E_WALLET_TRANSFER`)، `PaymentAllocation` (FIFO)، التأكيد الإداري مع قيد محاسبي وتخفيض المديونية وإعادة تفعيل الكابتن، ومنع التأكيد المزدوج. | عدم خفض المديونية قبل التأكيد الإداري؛ نجاح اختبارات التزامن للدفعات الجزئية. |
| **10.5 Settlements & Objections** | محرك التسويات الأسبوعية (`Thursday 23:59 Africa/Cairo` عبر `Intl.DateTimeFormat` آمن مع DST)، نافذة مراجعة 24 ساعة، `SettlementItem` (منع تكرار الطلب)، `SettlementObjection`، الاعتماد الإداري الصريح، وإغلاق الفترة والترحيل. | عدم الإغلاق مع وجود اعتراض مفتوح؛ عدم تعديل التسوية التاريخية عند دفع لاحق. |
| **10.6 Admin Financial Dashboard** | استكمال شاشات المالية العشر في `apps/admin-web` مع صلاحيات RBAC، بحث وفلترة، RTL/LTR، تأكيد العمليات الحساسة، وعدم وجود أزرار شكلية. | نجاح `typecheck` و`lint` و`build` لـ `admin-web`. |
| **10.7 Captain App Financial Features** | شاشات المحفظة، السجل المالي، إرسال المدفوعات، التسويات الأسبوعية، الاعتراضات، وشاشة التقييد المالي في `apps/captain-mobile` بدعم كامل للغتين. | نجاح `typecheck` و`lint` و`build` لـ `captain-mobile`. |
| **10.8 Final Hardening & Docs** | اختبارات الوحدة، التكامل، E2E، التزامن، الانحدار (06–09.1)، التدقيق الأمني، واستكمال الوثائق الـ 15 في `docs/phases/phase-10/`. | نجاح 100% من بوابات الجودة والاختبارات على `basyta_dev` (5435). |
