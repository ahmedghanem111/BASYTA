# BASYTA — Phase 11.3: Proposed Tracking API Contracts (`/api/v1`)

**Status:** Proposed Contracts Only (NO Endpoints Implemented)

---

## 1. `POST /api/v1/tracking/locations/batch`
- **Auth / Role**: JWT (`UserRole.CAPTAIN`)
- **Rate Limit**: `30 req / 60s` per `captainId` (`RateLimitGuard`)
- **Payload Caps (`APPROVED — Decision C`)**: Max `50` points per request, max `64 KB` HTTP body (`413 PAYLOAD_TOO_LARGE` / `400 BATCH_LIMIT_EXCEEDED`).
- **Idempotency**: `(captainId, orderType, orderId, trackingSessionId, locationSequence)` unique constraint + `batchId`.

**Request Body:**
```json
{
  "orderType": "RIDE",
  "orderId": "uuid",
  "trackingSessionId": "uuid",
  "batchId": "uuid",
  "points": [
    {
      "locationSequence": 10,
      "latitude": 30.6512345,
      "longitude": 31.1512345,
      "accuracyMeters": 14.2,
      "speedMps": 7.5,
      "headingDeg": 90.0,
      "isBuffered": false,
      "capturedAt": "2026-12-23T10:00:00.000Z"
    }
  ]
}
```

**Response (`200 OK` — Partial Batch Acceptance):**
```json
{
  "acceptedCount": 1,
  "duplicateCount": 0,
  "rejectedCount": 0,
  "rejectedReasons": [
    { "locationSequence": 9, "code": "ACCURACY_EXCEEDED | POINT_TOO_OLD | FUTURE_TIMESTAMP | INVALID_COORDINATES" }
  ],
  "latestAcceptedSequence": 10,
  "broadcastedLive": true
}
```
**Error Codes:** `400 INVALID_LOCATION_PAYLOAD`, `400 BATCH_LIMIT_EXCEEDED`, `403 NO_ACTIVE_ASSIGNMENT`, `409 ORDER_NOT_ACTIVE`, `413 PAYLOAD_TOO_LARGE`, `429 RATE_LIMITED`.

---

## 2. `GET /api/v1/tracking/orders/:orderType/:orderId/location`
- **Auth / Role**: JWT (`UserRole.CUSTOMER` owner of active order, OR `UserRole.ADMIN` with `monitoring:locations:read`)
- **Rate Limit**: `60 req / 60s` per user

**Response (`200 OK`):**
```json
{
  "orderType": "RIDE",
  "orderId": "uuid",
  "freshness": "FRESH | STALE | UNAVAILABLE",
  "staleSince": null,
  "location": {
    "latitude": 30.6512345,
    "longitude": 31.1512345,
    "accuracyMeters": 14.2,
    "headingDeg": 90.0,
    "speedMps": 7.5,
    "trackingSessionId": "uuid",
    "locationSequence": 10,
    "capturedAt": "2026-12-23T10:00:00.000Z",
    "receivedAt": "2026-12-23T10:00:00.800Z"
  }
}
```
**Error Codes:** `403 NOT_ORDER_OWNER` / `403 FORBIDDEN_LOCATION_PERMISSION`, `404 ORDER_NOT_FOUND`, `409 ORDER_NOT_IN_TRACKABLE_STATE`.

---

## 3. `GET /api/v1/admin/tracking/active-locations`
- **Auth / Role / Permission**: JWT (`UserRole.ADMIN`), **`monitoring:locations:read`** (`monitoring:orders:read` alone returns `403`)
- **AuditLog**: Logs admin snapshot access.
- **Response (`200 OK`)**: Paginated list of active-order `CaptainCurrentLocation` snapshots (`orderType`, `orderId`, `captainId`, `freshness`, `latitude`, `longitude`, `accuracyMeters`, `capturedAt`, `receivedAt`).

---

## 4. `GET /api/v1/admin/tracking/orders/:orderType/:orderId/history` *(Conditional — Decision D)*
- **Auth / Role / Permission**: JWT (`UserRole.ADMIN`), **`monitoring:locations:read`**
- **AuditLog**: Mandatory `AuditLog` (`ADMIN_LOCATION_HISTORY_ACCESSED`) with reason/correlationId.
- **Constraints**: Strictly scoped to a single `orderType` + `orderId`, paginated, max 90-day window. No unrestricted cross-captain or date-range dump endpoint is exposed.
