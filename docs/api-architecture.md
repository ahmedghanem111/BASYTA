# API Architecture (REST & Socket.IO)

**Project:** بسيطة / BASYTA  
**Phase:** Phase 05 – System Architecture & Technology Selection

---

## 1. REST API Conventions

- **Base Path:** `/api/v1` (HTTPS required in staging/production).
- **Content-Type:** `application/json; charset=utf-8` (multipart/form-data or pre-signed URLs for Captain documents, POD photos, and settlement proofs).
- **Authentication:** `Authorization: Bearer <access_token>` (JWT). Separate role claims (`CUSTOMER`, `CAPTAIN`, `ADMIN`).
- **Localization Header:** `Accept-Language: ar | en` (determines localized labels where applicable; errors always include machine-readable `code` + `messageKey`).
- **Idempotency:** Critical mutations (`POST /orders/rides`, `POST /orders/deliveries`, `POST /orders/:type/:id/accept`, `POST .../cancel`, `POST /settlements/.../pay`, `POST /ledger/reversals`) require `Idempotency-Key` header (accept also enforces atomic `CaptainActiveAssignment` idempotency for same-Captain retries).
- **Standard Error Envelope:**
  ```json
  {
    "statusCode": 422,
    "code": "OUT_OF_SERVICE_AREA",
    "messageKey": "errors.out_of_service_area",
    "details": {},
    "timestamp": "2026-12-22T20:00:00.000Z",
    "requestId": "req_..."
  }
  ```

---

## 2. Endpoint Catalog by Module

### 2.1 Auth & Users (`AuthModule`, `UsersModule`)
- `POST /auth/otp/request` — Request login/signup OTP (rate-limited).
- `POST /auth/otp/verify` — Verify OTP, issue access + refresh tokens (`UC-001`).
- `POST /auth/refresh` & `POST /auth/logout` — Rotate/revoke session tokens.
- `POST /auth/admin/login` — Email/password login for Admin Web Dashboard.
- `GET /customers/me`, `PATCH /customers/me` — Profile & due balance summary (`FR-CUS-001`, `FR-CUS-002`).

### 2.2 Captains (`CaptainsModule`)
- `POST /captains/apply` — Submit Captain profile & vehicle type (`FR-CAP-001`, `FR-CAP-002`).
- `POST /captains/documents/upload-url` & `POST /captains/documents` — Signed upload & register document metadata (`FR-CAP-003`).
- `GET /captains/me/status` — Check approval state & rejection reason (`FR-CAP-004`).
- `PATCH /captains/me/availability` — Toggle `AVAILABLE` / `UNAVAILABLE` (blocked if not `APPROVED`).

### 2.3 Maps, Zones & Pricing (`MapsZonesModule`, `PricingModule`)
- `POST /maps/resolve-pickup` — Resolve `(lat, lng, serviceType)` → `ServiceZone` + valid `ServicePoint` destinations & fixed directional prices (`OD-020`, `OD-021`).
- `GET /maps/routes/preview` — Return fixed fare & Admin-authored route geometry (`OD-023`).

### 2.4 Orders: Rides & Deliveries (`OrdersModule`)
- `POST /orders/rides` — Create Ride order (checks `max_customer_due_limit`, snapshots fare & 10% commission).
- `POST /orders/deliveries` — Create Delivery order (sender/receiver, free-text description, payer `SENDER`|`RECEIVER`, snapshots fare & configurable delivery commission).
- `GET /orders/rides/:id`, `GET /orders/deliveries/:id`, `GET /orders/history` — Order details & history.
- `POST /orders/:type/:id/accept` & `POST /orders/:type/:id/reject` — Captain acceptance (atomic `CaptainActiveAssignment` lock + idempotent same-Captain retry, `UC-004`; returns `409 ORDER_ALREADY_TAKEN` or `409 CAPTAIN_BUSY` on conflict) / rejection.
- `PATCH /orders/rides/:id/status` — Captain transitions (`CAPTAIN_ARRIVING` → `IN_PROGRESS` → `COMPLETED`).
- `PATCH /orders/deliveries/:id/status` — Captain transitions (`CAPTAIN_GOING_TO_PICKUP` → `PACKAGE_PICKED_UP` → `IN_DELIVERY`).
- `POST /orders/deliveries/:id/pod-otp/resend` — Controlled resend of 4-digit Receiver POD OTP (`OD-005`).
- `POST /orders/deliveries/:id/complete` — Verify 4-digit Receiver OTP (+ optional photo key) on Backend → `DELIVERED`.
- `GET /orders/:type/:id/cancel-preview` — Show exact fee (or free) *before* confirmation (`OD-002`).
- `POST /orders/:type/:id/cancel` — Cancel order (idempotent fee & `customer_due_balance` update).
- `POST /orders/:type/:id/review` & `POST /orders/:type/:id/complaints` — Post-completion rating & complaint (`FR-REV-*`).

### 2.5 Tracking (`TrackingModule`)
- `POST /tracking/locations/batch` — Captain offline buffer flush (`FR-GPS-007`).
- `GET /tracking/orders/:type/:id` — Last known location + `last_location_at` (`FR-MAP-016`).

### 2.6 Financial, Settlements & Admin (`FinancialModule`, `SettlementsModule`, `AdminModule`)
- `GET /captains/me/ledger` & `GET /captains/me/settlements` — Captain earnings & weekly statements (`FR-CAP-010`).
- `GET/POST/PATCH /admin/areas`, `/admin/zones`, `/admin/points`, `/admin/routes` — Geographic & pricing management (`UC-006`).
- `GET/PATCH /admin/captains`, `/admin/captains/:id/decision`, `/admin/captains/:id/documents/:docId/url` — Review & approve/reject/suspend.
- `GET/PATCH /admin/customers`, `POST /admin/customers/:id/clear-due` — Manage users & separate due-balance clearance.
- `POST /admin/settlements/generate`, `PATCH /admin/settlements/:id/approve`, `POST /admin/settlements/:id/payout` — Weekly settlement workflow (`UC-005`).
- `POST /admin/ledger/reversals` — Documented reversal entries (`FR-FIN-008`).
- `GET/PATCH /admin/complaints`, `/admin/reports/*`, `/admin/settings`, `/admin/audit-logs`.

---

## 3. Real-time Socket.IO Architecture

- **Authentication:** JWT verified during Socket.IO handshake (`auth.token`); connection rejected if invalid or user suspended.
- **Rooms:**
  - `captain:{captainId}` — Receives new dispatch offers (`order:new_offer`, `order:offer_cancelled`).
  - `order:{orderType}:{orderId}` — Joined by assigned Captain, owning Customer, and monitoring Admins (`order:status_changed`, `order:location_broadcast`, `order:tracking_stopped`).
  - `user:{userId}` — Personal notifications (`notification:new`).
- **Events:**
  - `captain:location_update` (Captain → Server): validated for ownership, active state, and `<= 75m` accuracy (`OD-022`).
  - `order:location_broadcast` (Server → Order Room): includes `lat, lng, heading, recordedAt, isStale`.
