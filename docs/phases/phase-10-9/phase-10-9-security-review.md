# Phase 10.9 — Security Review

- **تقييد المعدل (`RateLimitGuard`)**: يعتمد على `u:${userId}:ip:${ip}` للمستخدمين المصادق عليهم، ويعيد `429 RATE_LIMIT_EXCEEDED` مع `Retry-After`.
- **القيود الموزعة (`In-Memory Limitation`)**: يعتمد `RateLimitGuard.buckets` على ذاكرة العملية الواحدة (`Map`)؛ وهو مناسب للمعمارية الحالية أحادية العملية، لكنه لا يوفر تزامنًا عبر نسخ متعددة عند التوسع الأفقي (يتطلب Redis حينها).
- **RBAC و`AuditLog` والعزل الأفقي**: جميع صلاحيات `financial:*` وعزل الكابتن (`principal.userId`) وسجلات `AuditLog` الذرية بقيت فعالة دون أي إضعاف.
