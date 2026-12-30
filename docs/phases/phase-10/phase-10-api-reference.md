# Phase 10 — API Reference (`/api/v1`)

## Captain Endpoints (`UserRole.CAPTAIN`)
- `GET /api/v1/captain/wallet` — عرض مكونات محفظة الكابتن المنفصلة وحالة التقييد المالي.
- `GET /api/v1/captain/wallet/transactions` — سجل الحركات المحاسبية للكابتن (Paginated).
- `GET /api/v1/captain/payments` — سجل مدفوعات الكابتن وتوزيعاتها.
- `POST /api/v1/captain/payments` — إرسال طلب سداد (`BANK_TRANSFER`, `E_WALLET_TRANSFER`, `CASH_HANDOVER`).
- `GET /api/v1/captain/settlements` — قائمة كشوف التسويات الأسبوعية للكابتن.
- `GET /api/v1/captain/settlements/:id` — تفاصيل كشف تسوية معين وبنوده واعتراضاته.
- `POST /api/v1/captain/settlements/:id/objections` — تقديم اعتراض على التسوية أو بند محدد.
- `GET /api/v1/captain/settlement-objections` — قائمة اعتراضات الكابتن وحالتها.

## Admin Endpoints (`UserRole.ADMIN` + RBAC)
- `GET /api/v1/admin/financial/overview` (`financial:overview:read`)
- `GET /api/v1/admin/financial/accounts` (`financial:accounts:read`)
- `GET /api/v1/admin/financial/ledger` (`financial:ledger:read`)
- `GET /api/v1/admin/financial/captain-accounts` (`financial:captain_accounts:read`)
- `GET /api/v1/admin/financial/customer-debts` (`financial:customer_debts:read`)
- `GET /api/v1/admin/financial/cancellation-fees` (`financial:overview:read`)
- `POST /api/v1/admin/financial/cancellation-fees/:id/collect` (`financial:payments:confirm`)
- `GET /api/v1/admin/financial/reports` (`financial:reports:read`)
- `GET /api/v1/admin/financial/settings` (`financial:settings:read`)
- `PATCH /api/v1/admin/financial/settings/:key` (`financial:settings:update`)
- `GET /api/v1/admin/financial/audit-logs` (`financial:ledger:read`)
- `POST /api/v1/admin/financial/reversals` (`financial:reversals:create`)
- `GET /api/v1/admin/payments` (`financial:payments:read`)
- `POST /api/v1/admin/payments/cash-handover` (`financial:payments:confirm`)
- `POST /api/v1/admin/payments/:id/confirm` (`financial:payments:confirm`)
- `POST /api/v1/admin/payments/:id/reject` (`financial:payments:confirm`)
- `GET /api/v1/admin/settlements` (`financial:settlements:read`)
- `POST /api/v1/admin/settlements/generate` (`financial:settlements:review`)
- `POST /api/v1/admin/settlements/:id/approve` (`financial:settlements:approve`)
- `POST /api/v1/admin/settlements/:id/close` (`financial:settlements:approve`)
- `GET /api/v1/admin/settlements/objections` (`financial:objections:read`)
- `POST /api/v1/admin/settlements/objections/:id/resolve` (`financial:objections:resolve`)
