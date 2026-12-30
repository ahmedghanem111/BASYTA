# BASYTA — Phase 11.3: Realtime Location Event Contracts

**Status:** Documentation & Planning Only (Implementation NOT Started)

---

## 1. Room Separation & Authorization (Mandatory)

| Room Pattern | Who May Join | Required Authorization |
|---|---|---|
| `order:{orderType}:{orderId}` | Customer owner, Assigned Captain, Admin (`monitoring:orders:read`) | **Existing Phase 11.1** — Order status/business events ONLY (NO GPS) |
| `location:order:{orderType}:{orderId}` | Customer owner (active order), Assigned Captain, Admin (`monitoring:locations:read`) | **Proposed Phase 11.3** — Separate GPS room; `monitoring:orders:read` does **NOT** grant access |
| `admin:locations` | Admin ONLY | **Approved Phase 11.3 (`Decision F`)** — Requires explicit **`monitoring:locations:read`** permission (max `1` subscription per socket; UI-throttled/filtered) |

> **Security Invariant**: An admin holding `monitoring:orders:read` without `monitoring:locations:read` **MUST be rejected** (`WsForbiddenException: FORBIDDEN_LOCATION_PERMISSION`) when attempting to join `location:order:*` or `admin:locations`. Order-monitoring events on `order:*` / `admin:monitoring` must never include GPS coordinates or inferable location metadata. Revalidation occurs on permission revocation, user suspension, or session revocation (`ConnectionRegistryService` immediate disconnect). Max `50` `location:order:*` subscriptions per admin socket.

---

## 2. Ephemeral vs. Durable Classification

| Event Name | Delivery Type | Persistence | Rationale |
|---|---|---|---|
| `captain.location_updated` | **Ephemeral Socket.IO** | Persisted in `location_updates` & `captain_current_locations`, **NOT** in `outbox_events` | High-frequency (10s/30s); stale if delayed; superseded by next point or REST snapshot |
| `captain.location_stale` | **Ephemeral Socket.IO** | Derived state (`freshness_status = STALE`) in `captain_current_locations` | Freshness indicator at 45s; not a financial or order-state transition |
| `captain.location_unavailable` | **Ephemeral Socket.IO** | Derived state (`freshness_status = UNAVAILABLE`) | Signals device GPS/permission loss; recovered via REST snapshot |
| `captain.location_recovered` | **Ephemeral Socket.IO** | Derived state (`freshness_status = FRESH`) | Signals fresh valid GPS resumed after `STALE` / `UNAVAILABLE` |

---

## 3. Event Envelope & Payload Schemas (`version: "1.0"`)

All location events reuse the Phase 11.2 `RealtimeEventEnvelope` structure (`eventId`, `eventName`, `version: "1.0"`, `occurredAt`, `sequence` = `locationSequence`, `payload`).

### 3.1 `captain.location_updated`
```json
{
  "eventId": "uuid-v4",
  "eventName": "captain.location_updated",
  "version": "1.0",
  "occurredAt": "2026-12-23T10:00:05.000Z",
  "sequence": 42,
  "payload": {
    "orderType": "RIDE",
    "orderId": "uuid",
    "captainId": "uuid (admin:locations room only; omitted or masked if customer-restricted)",
    "latitude": 30.6512345,
    "longitude": 31.1512345,
    "accuracyMeters": 12.5,
    "headingDeg": 180.0,
    "speedMps": 8.4,
    "freshness": "FRESH",
    "capturedAt": "2026-12-23T10:00:04.200Z",
    "receivedAt": "2026-12-23T10:00:04.950Z",
    "trackingSessionId": "uuid",
    "locationSequence": 42
  }
}
```
> **Old Buffered Point Rule**: Buffered points (`isBuffered: true`) uploaded during batch sync are validated and persisted to `location_updates`, and **only** the newest point (if fresher than `captain_current_locations` and within `LOCATION_STALE` window) may trigger `captain.location_updated`. Old buffered points are **never** broadcast as live location.

### 3.2 `captain.location_stale`
Emitted when an active order has had no valid fresh location for `> 45` seconds (`platform_settings['location_stale_threshold_seconds']`).
```json
{
  "eventId": "uuid-v4",
  "eventName": "captain.location_stale",
  "version": "1.0",
  "occurredAt": "2026-12-23T10:00:50.000Z",
  "payload": {
    "orderType": "RIDE",
    "orderId": "uuid",
    "freshness": "STALE",
    "staleSince": "2026-12-23T10:00:50.000Z",
    "lastCapturedAt": "2026-12-23T10:00:04.200Z",
    "lastReceivedAt": "2026-12-23T10:00:04.950Z"
  }
}
```

### 3.3 `captain.location_unavailable`
Emitted when the Captain app reports GPS provider disabled or location permission revoked while an active order is in progress.
```json
{
  "eventId": "uuid-v4",
  "eventName": "captain.location_unavailable",
  "version": "1.0",
  "occurredAt": "2026-12-23T10:01:10.000Z",
  "payload": {
    "orderType": "RIDE",
    "orderId": "uuid",
    "freshness": "UNAVAILABLE",
    "reason": "PERMISSION_REVOKED | GPS_DISABLED | PROVIDER_UNAVAILABLE"
  }
}
```

### 3.4 `captain.location_recovered`
Emitted when a valid fresh point (`accuracyMeters <= 75`) arrives after `STALE` or `UNAVAILABLE`, carrying the recovered coordinates and `locationSequence`.
