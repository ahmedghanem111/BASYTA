# Phase 10 — Captain Payment Workflow

1. **طرق الدفع المدعومة**: `CASH_HANDOVER`, `BANK_TRANSFER`, `E_WALLET_TRANSFER` (دفع كلي أو جزئي في أي وقت).
2. **تقديم الدفعة (`PENDING`)**:
   - إرسال التحويل البنكي أو المحفظة الإلكترونية يتطلب `reference` ويُحفظ بحالة `PENDING` **دون تخفيض المديونية**.
3. **التأكيد الإداري (`CONFIRMED`)**:
   - يقفل صف الدفعة (`FOR UPDATE`) لمنع التأكيد المزدوج (`409 PAYMENT_ALREADY_CONFIRMED`).
   - يوزع المبلغ المؤكد بآلية **FIFO** حتمية على معاملات العمولات المفتوحة عبر `payment_allocations`.
   - ينشئ قيدًا مزدوجًا (`DR 1010/1020/1030`, `CR 1200`, والفائض `CR 2100`).
   - يخفض `platformDebt` ويعيد تفعيل الكابتن تلقائيًا (`financialRestricted = false`) إذا انخفضت المديونية عن `captain_debt_threshold`.
   - يكتب `AuditLog` في نفس المعاملة.
4. **الرفض (`REJECTED`)**: يتطلب سببًا إلزاميًا ويكتب `AuditLog`.
