# BASYTA — Phase 11.3: Live GPS Tracking & Location Monitoring Specification

**Status:** Documentation & Planning Only (Implementation NOT Started)  
**Scope:** Live GPS tracking, background Android location collection, customer live order tracking, and RBAC-gated admin location monitoring.

---

## 1. Objectives & Scope Boundaries

### 1.1 Objectives
- Provide accurate, battery-conscious, real-time captain location visibility to customers during their active ride or delivery order.
- Provide RBAC-isolated live location monitoring for authorized administrators across active orders.
- Guarantee continuous Android background GPS collection during active orders via a native Foreground Service (`foregroundServiceType="location"`), with resilient local buffering (up to 500 points) during network outages.
- Enforce strict privacy, active-order-only tracking, 90-day retention, and explicit freshness signaling (`LOCATION_STALE` at 45 seconds).

### 1.2 Strictly Out of Scope
- GPS-distance-based ride or delivery pricing (pricing remains strictly fixed by approved route & direction per Phase 04 & 08).
- Background tracking when a captain has no active order (`CaptainActiveAssignment`).
- SMS notifications (deferred) and FCM push notifications (separate Phase 11.4 scope).
- Phase 12 UI implementation or modifying Phase 11.1/11.2 contracts.

---

## 2. Approved Business & Operational Rules (Final)

| Rule | Approved Value | Source / Notes |
|---|---|---|
| Moving update interval | **10 seconds** | Configurable via `platform_settings` |
| Stopped update interval | **30 seconds** | Configurable via `platform_settings` |
| Maximum accepted accuracy | **75 meters** (`accuracyMeters <= 75`) | Points > 75m rejected for live display & current-location projection |
| Freshness threshold (`LOCATION_STALE`) | **45 seconds** without a fresh valid update | Configurable via `platform_settings`; freshness indicator only, **NOT** offline proof |
| GPS data retention | **90 days** | Automated cleanup policy required |
| Captain local buffer capacity | **500 points** | Maximum buffered age **`30 minutes` (`1800s`)** (`APPROVED — Decision A`) |
| Tracking lifecycle | **Active order only** | Starts after order acceptance; stops immediately on `COMPLETED`, `DELIVERED`, `CANCELLED`, or `EXPIRED` |
| Android background execution | **Foreground Service** | `foregroundServiceType="location"` + persistent notification |
| Admin location permission | **`monitoring:locations:read`** | Separate from `monitoring:orders:read`; order permission alone NEVER grants GPS access |
| Map provider | **Google Maps Platform** | Behind `MapProviderInterface`; billing, quotas, and API key restrictions required |

---

## 3. Functional Requirements

### 3.1 Captain Tracking Lifecycle
1. **Start Trigger**: Tracking activates only when the captain has an active `CaptainActiveAssignment` (active ride states: `ACCEPTED`, `CAPTAIN_ARRIVING`, `IN_PROGRESS`; active delivery states: `ACCEPTED`, `CAPTAIN_GOING_TO_PICKUP`, `PACKAGE_PICKED_UP`, `IN_DELIVERY`). Initial movement state is `MOVING` (10s) for fast initial lock.
2. **Interval Adaptation & Hysteresis (`APPROVED — Decision B`)**:
   - Captures at **10s** when `MOVING` and **30s** when `STATIONARY`.
   - **Dead-band (`1.5–2.0 m/s`)**: Maintain current state (no transition) to prevent oscillation.
   - **`MOVING → STATIONARY`**: `speedMps < 1.5` (or missing speed with displacement `<= 5m`) for **2 consecutive valid fixes** (`accuracyMeters <= 75`) AND minimum **20s** dwell since last transition.
   - **`STATIONARY → MOVING`**: `speedMps >= 2.0` OR displacement `> 15m` from anchor fix (`accuracyMeters <= 75`, plausible speed `<= 45 m/s`) AND minimum **10s** dwell since last transition.
3. **Accuracy Gate**: Points with `accuracyMeters > 75` are discarded on device (or rejected by backend) and **must never** overwrite the last valid `CaptainCurrentLocation`, trigger movement state transitions, or be broadcast as live location.
4. **Offline Buffering**: When network/socket is unavailable, valid points are queued locally (max 500 points) with monotonic `locationSequence` scoped to `(captainId, orderType, orderId, trackingSessionId)` and UTC `capturedAt`.
5. **Batch Sync**: On connectivity recovery, buffered points are uploaded via REST batch ingestion (`max 50 points / 64 KB`); old buffered points **must never** be broadcast as current live location or overwrite a newer valid location (`capturedAt` / `locationSequence` / `trackingSessionId` check).
6. **Terminal Shutdown**: When the active order transitions to `COMPLETED`, `DELIVERED`, `CANCELLED`, or `EXPIRED`, the Android Foreground Service stops capturing, attempts a 3s best-effort final flush of pre-terminal points, clears the order buffer, and removes the persistent notification.

### 3.2 Customer Live Tracking Experience
1. Customers can subscribe only to their own active order's location stream (`location:order:{orderType}:{orderId}`).
2. Customers view the captain's marker on the hybrid map (Google Maps basemap + admin-authored route/zone context), updated with smooth interpolation.
3. If no valid location arrives within 45 seconds (`LOCATION_STALE`), the UI displays a clear freshness indicator ("Last updated X seconds/minutes ago" — Arabic RTL & English LTR) without falsely claiming the captain is offline.
4. On reconnect or sequence gap, the customer app fetches the authorized REST location snapshot (`GET /api/v1/tracking/orders/:orderType/:orderId/location`).

### 3.3 Admin Location Monitoring
1. **Authorization Separation**: Permission to monitor all active orders (`monitoring:orders:read`) is strictly distinct from permission to receive GPS coordinates (`monitoring:locations:read`). Order-monitoring permission alone **never** grants GPS access or pushes captain coordinates to admin clients.
2. **Server-Side Authorization & Subscription Scope (`APPROVED — Decision F`)**: UI filtering is **presentation-only** and **never** an authorization boundary. Every subscription (`admin:locations`, max `1`/socket, or `location:order:{orderType}:{orderId}`, max `50`/socket) and REST call is enforced server-side (`UserRole.ADMIN` + `monitoring:locations:read` + active session + order-scope validation for order rooms), with immediate disconnect on permission revocation or suspension.
3. Every admin historical or snapshot location access is subject to RBAC and `AuditLog` rules.

---

## 4. Non-Functional Requirements
- **Localization (RTL/LTR)**: All permission prompts, persistent notification strings, stale/unavailable banners, and error messages use `@basyta/localization` keys in Arabic (RTL) and English (LTR) with zero hardcoded UI strings.
- **Coordinate Reference System**: WGS84 (`EPSG:4326`). JSON APIs/events use explicit `{ latitude, longitude }` fields; PostGIS `GEOGRAPHY(Point, 4326)` uses `(longitude, latitude)` order.
- **Timestamps**: All timestamps (`capturedAt`, `receivedAt`, `staleSince`) are strictly UTC ISO-8601 (`YYYY-MM-DDTHH:mm:ss.sssZ`).
- **Privacy**: No device IMEI/MAC, no tracking outside active orders, and strict 90-day purge.
