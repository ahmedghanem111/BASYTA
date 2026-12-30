# BASYTA — Phase 11.3: Location Security & Privacy

**Status:** Documentation & Planning Only (Implementation NOT Started)

---

## 1. Access Control & Least Privilege
- **Customer**: Can subscribe to `location:order:{orderType}:{orderId}` and call `GET /api/v1/tracking/orders/:orderType/:orderId/location` **only** when `order.customerId === principal.userId` AND the order is in an active state (not `REQUESTED`/`SEARCHING_FOR_CAPTAIN` before captain assignment, and not after terminal state).
- **Captain**: Can upload locations **only** for the active order in `CaptainActiveAssignment` (`captainId === principal.userId`). Cannot query or subscribe to other captains' locations.
- **Admin**:
  - **`monitoring:locations:read`** is strictly required for `admin:locations`, `location:order:*`, and all admin location REST endpoints.
  - **`monitoring:orders:read`** alone **MUST NOT** grant GPS access (verified by negative tests).
  - Every admin location snapshot or historical query is recorded in `AuditLog` (`actorUserId`, `action`, `targetId`, `requestId`).
- **Session Revocation**: Reuses Phase 11.1 `WsAuthService` + `ConnectionRegistryService` (`disconnectSession` / `disconnectUser`) and JWT `exp` revalidation on every incoming socket event.

---

## 2. Input Validation & Anti-Abuse
- **Rate Limiting**: `RateLimitGuard` on `POST /api/v1/tracking/locations/batch` (`30 req/60s` per `captainId`, max `50` points / `64 KB` payload) and REST snapshot endpoints.
- **Coordinate Bounds**: `latitude ∈ [-90, 90]`, `longitude ∈ [-180, 180]`, rejecting `(0, 0)` and `NaN`/`Infinity`.
- **Accuracy Gate**: Reject `accuracyMeters <= 0` or `accuracyMeters > 75`.
- **Timestamp Sanity**: Reject future `capturedAt > receivedAt + 30s` (`FUTURE_TIMESTAMP` clock skew tolerance) and points older than configurable `maxBufferedAgeSeconds` (`1800s`, **`APPROVED — Decision A`**, `POINT_TOO_OLD`).
- **Monotonicity & Replay**: `UNIQUE (captain_id, order_type, order_id, tracking_session_id, location_sequence)` prevents replay/duplicate insertion.

---

## 3. Spoofing & Impossible Movement Detection
- **Detection Signal vs. Proof**: Computed speed between consecutive valid points (`distance(p1, p2) / Δt > maxPlausibleSpeedMps`, e.g., > 45 m/s ≈ 162 km/h for motorcycle/tricycle) or impossible jumps (`> 1 km` in `< 5s`) are **detection signals only**, logged as structured security/anomaly events — **never** definitive proof of GPS spoofing (urban canyon/multipath or tunnel exit can cause transient jumps).
- **Safe Handling**: Anomalous jumps can be flagged (`is_anomalous = true`) and excluded from live broadcast if extreme, without automatically suspending a captain without human review.

---

## 4. Data Retention & Privacy
- **90-Day Retention**: All rows in `location_updates` older than 90 days (`received_at < NOW() - interval '90 days'`) are purged by a scheduled retention job.
- **Minimization**: No device identifiers, IMEI, MAC, or customer GPS history is persisted in `location_updates`.
- **Historical Access**: Restricted strictly to authorized admins (`monitoring:locations:read`) for dispute/safety investigation (`AuditLog` mandatory). No public or customer historical-route playback endpoint in v1 (see **Decision D**).
