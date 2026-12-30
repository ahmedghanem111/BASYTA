# BASYTA — Phase 11.3: Android Location Lifecycle

**Status:** Documentation & Planning Only (Implementation NOT Started)

---

## 1. Android Foreground Service Specification
- **Service Declaration** (`AndroidManifest.xml`):
  - `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_LOCATION`, `POST_NOTIFICATIONS` (Android 13+).
  - `<service android:name=".location.BasytaLocationService" android:foregroundServiceType="location" android:exported="false" />`.
- **Persistent Notification**:
  - Displayed immediately via `startForeground(...)` on active order start.
  - Localized via `@basyta/localization` (Arabic RTL / English LTR): e.g., *"جاري تتبع الموقع للطلب النشط"* / *"Tracking location for active order"*.
  - Non-dismissible while tracking is active; removed immediately on `stopSelf()` when order reaches a terminal state.

---

## 2. Location Lifecycle State Machine

```mermaid
stateDiagram-v2
  [*] --> IDLE: No active order
  IDLE --> STARTING: Captain accepts order (CaptainActiveAssignment)
  STARTING --> TRACKING_MOVING: Permission & GPS OK (10s interval)
  STARTING --> UNAVAILABLE: Permission denied / GPS disabled
  TRACKING_MOVING --> TRACKING_STOPPED: Speed < threshold (30s interval)
  TRACKING_STOPPED --> TRACKING_MOVING: Movement detected (10s interval)
  TRACKING_MOVING --> UNAVAILABLE: Permission revoked / GPS turned off
  TRACKING_STOPPED --> UNAVAILABLE: Permission revoked / GPS turned off
  UNAVAILABLE --> TRACKING_MOVING: Permission & GPS restored
  TRACKING_MOVING --> STOPPING: Terminal order state
  TRACKING_STOPPED --> STOPPING: Terminal order state
  UNAVAILABLE --> STOPPING: Terminal order state
  STOPPING --> IDLE: Flush final buffer, stopForeground, stopSelf
```

---

## 3. Permissions, Accuracy & Platform Failure Handling
- **Precise vs. Approximate Location**: Android 12+ allows users to grant `ACCESS_COARSE_LOCATION` only. If only approximate location is granted (points consistently have `accuracyMeters > 75`), the app shows a localized non-blocking prompt requesting Precise Location and reports `captain.location_unavailable` if no point meets `<= 75m`.
- **Permission Revocation While Tracking**: `FusedLocationProviderClient` stops delivering locations; `LocationAvailability` callback detects unavailability, emits `captain.location_unavailable` (`PERMISSION_REVOKED`) if network is available, and surfaces a persistent in-app banner.
- **GPS Disabled / Provider Unavailable**: Detected via `onLocationAvailability(false)` and `LocationManager.isLocationEnabled`; triggers `captain.location_unavailable` (`GPS_DISABLED` / `PROVIDER_UNAVAILABLE`).
- **App Backgrounding**: Native Foreground Service continues running independently of React Native UI lifecycle.
- **Process Death & Device Reboot**:
  - **Honest Platform Limitation**: Android OEM aggressive battery savers (Xiaomi/MIUI, Huawei/EMUI, Samsung sleeping apps) can still kill a Foreground Service if the user restricts background battery usage, and `START_STICKY` is **not guaranteed** to restart immediately after force-stop or device reboot without explicit user reopening or `BOOT_COMPLETED` handling.
  - On app/service restart, the app checks `GET /api/v1/captain/orders/active-assignment`; if an active order exists, it restarts the Foreground Service and flushes any persisted SQLite buffer points.
  - **Battery Optimization**: Request `ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` during captain onboarding (optional user consent, never forced).

---

## 4. Local SQLite Buffer (Max 500 Points)
- **Capacity**: Hard cap of **500 points** per active order.
- **Ordering & Deduplication**: Each captured point with `accuracyMeters <= 75` receives a monotonic `locationSequence` (`1, 2, 3, ...`) scoped to `(captainId, orderType, orderId, trackingSessionId)` and persisted in SQLite. On process recreation for the same active order, the service resumes with the persisted `trackingSessionId` and `MAX(locationSequence) + 1`. Switching to a new order generates a new `trackingSessionId` and resets `locationSequence` to `1`.
- **Eviction Policy (`> 500` points)**: If buffer reaches 500 points during prolonged outage, evict the **oldest** buffered points first (FIFO ring eviction) while preserving `locationSequence` monotonicity and recording an eviction counter for diagnostics.
- **Max Buffered Age**: Configurable via `platform_settings['location_max_buffered_age_seconds']` (**`APPROVED — Decision A`**, default **`1800` seconds / 30 minutes**). Points older than `maxBufferedAgeSeconds` are dropped before upload or rejected by the backend (`POINT_TOO_OLD`).
- **Batch Resend & Duplicate/Out-of-Order Protection**:
  - Points are uploaded in ordered chunks (`locationSequence ASC`) via `POST /api/v1/tracking/locations/batch`.
  - Duplicate points are safely ignored via DB `UNIQUE (captain_id, order_type, order_id, location_sequence)`.
  - Out-of-order or stale buffered points (`capturedAt < current.capturedAt` or `locationSequence <= current.lastLocationSequence`) are stored in history (if within max age) but **never** overwrite `captain_current_locations` and **never** broadcast as `captain.location_updated`.
- **Terminal Shutdown & Final Flush (`APPROVED — Decision J`)**:
  - When an order transitions to `COMPLETED`, `DELIVERED`, `CANCELLED`, or `EXPIRED`:
    1. Immediately stop capturing new GPS fixes.
    2. Attempt **one** best-effort final flush (`3s` timeout) of pre-terminal buffered points (`capturedAt <= terminalAt`).
    3. **Server-Side Authority**: Because `CaptainActiveAssignment` is deleted atomically on terminal transition, the server rejects any post-terminal points (`409 ORDER_NOT_ACTIVE`) and **never** reopens tracking, revives the order, or broadcasts live after terminal state.
    4. If network is unavailable during the 3s flush window, delete/purge the terminal order's local buffer rather than keeping zombie points, call `stopForeground(STOP_FOREGROUND_REMOVE)`, and `stopSelf()`.
