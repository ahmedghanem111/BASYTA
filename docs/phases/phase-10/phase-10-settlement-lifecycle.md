# Phase 10 — Weekly Settlement Lifecycle

1. **الجدولة الأسبوعية**: كل خميس الساعة `23:59` بتوقيت `Africa/Cairo` (آمن مع التوقيت الصيفي عبر `Intl.DateTimeFormat` في `cairo-schedule.util.ts`).
2. **توليد الكشوف (`GENERATED`)**:
   - يجمع `CommissionSnapshot` (مشاوير + توصيل بأجرة التوصيل فقط دون قيمة المشتريات)، و`CancellationFeeRecord`، و`CaptainPayment` المؤكدة خلال الفترة.
   - قيد `@@unique([sourceType, sourceId])` في `settlement_items` يمنع إدراج أي طلب في أكثر من تسوية (`BR-015`).
3. **نافذة المراجعة (24 ساعة)**:
   - يمكن للكابتن تقديم اعتراضات (`SUBMITTED`) مع سبب إلزامي، ما ينقل الكشف إلى `UNDER_REVIEW`.
   - **لا يتم الاعتماد تلقائيًا** بعد انتهاء 24 ساعة.
4. **حل الاعتراضات (`ACCEPTED` / `REJECTED`)**:
   - لا يتم تعديل القيود الأصلية؛ التسوية المقبولة تنشئ قيد `SETTLEMENT_ADJUSTMENT` جديدًا مع `AuditLog`.
5. **الاعتماد والإغلاق (`APPROVED` -> `CLOSED`)**:
   - يُرفض الاعتماد أو الإغلاق (`409 SETTLEMENT_OBJECTION_OPEN`) طالما يوجد اعتراض مفتوح.
   - يتم ترحيل الرصيد (`carryForwardBalance`) للفترة التالية.
