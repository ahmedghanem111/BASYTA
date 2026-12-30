# Phase 09: API Documentation (`/api/v1`)

## 1. Customer Endpoints (`JWT + Role: CUSTOMER`)
- `POST /api/v1/orders/rides` (`Idempotency-Key` اختياري)
- `POST /api/v1/orders/deliveries` (`Idempotency-Key` اختياري)
- `GET /api/v1/orders/my`
- `GET /api/v1/orders/:type/:id` (`RIDE` | `DELIVERY`)
- `GET /api/v1/orders/:type/:id/cancellation-preview`
- `POST /api/v1/orders/:type/:id/cancel` (`Idempotency-Key` اختياري)

## 2. Captain Endpoints (`JWT + Role: CAPTAIN`)
- `GET /api/v1/captain/orders/offers`
- `GET /api/v1/captain/orders/active-assignment`
- `POST /api/v1/captain/orders/offers/:type/:id/accept`
- `POST /api/v1/captain/orders/offers/:type/:id/decline`
- `PATCH /api/v1/captain/orders/rides/:id/status`
- `PATCH /api/v1/captain/orders/deliveries/:id/status`
- `POST /api/v1/captain/orders/deliveries/:id/pod-otp/resend`
- `POST /api/v1/captain/orders/deliveries/:id/pod-photo/upload-url`
- `POST /api/v1/captain/orders/deliveries/:id/complete`

## 3. Admin Endpoints (`JWT + Role: ADMIN + Permissions`)
- `GET /api/v1/admin/orders` (`orders:read`)
- `GET /api/v1/admin/orders/:type/:id` (`orders:read`)
- `POST /api/v1/admin/orders/:type/:id/cancel` (`orders:manage`, يسجل `AuditLog`)
