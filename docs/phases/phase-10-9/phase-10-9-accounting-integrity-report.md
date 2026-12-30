# Phase 10.9 — Accounting Integrity Report

- **توازن القيود (`Double-Entry`)**: محفوظ (`Total Debits = Total Credits`) في كل العمليات والاختبارات، مع بقاء القيود والأسطر الأصلية غير قابلة للتعديل أو الحذف (`ON DELETE RESTRICT`).
- **محفظة الكابتن**: الأرصدة الخمسة منفصلة بدقة (`netBalance = heldByPlatform - platformDebt`) ولا يتم خلط `directCashCollected` مع `heldByPlatform`.
- **FIFO وعكس المدفوعات**: استعادة المديونية وعكس فعالية `payment_allocations` تضمنان عدم تخطي الالتزامات المستعادة في المدفوعات اللاحقة.
- **بوابة الإطلاق (`captain_debt_threshold`)**: الإعداد ما زال `configured: false` دون اختراع قيمة رقمية غير معتمدة، ويُعد ضبطه إداريًا **بوابة إطلاق إلزامية قبل الإنتاج**.
