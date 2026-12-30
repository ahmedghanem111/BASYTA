# Phase 04: Maps & Location Specification

**Project:** بسيطة / BASYTA – Local Mobility & Delivery Platform  
**SRS Version:** v1.4 (Controlled)  
**Phase:** Phase 04 – Maps & Location Specification  
**Status:** Amended & Updated (Conditional on OD-009 Operational Setup)

---

## 1. Architecture Overview

The BASYTA Maps & Location subsystem follows a **Hybrid Map + Backend-Authoritative Geofencing** architecture:
- **Map Rendering Layer (Client-Side):** Displays interactive maps, pickup pins, approved `ServicePoint` markers, directional route polylines, and live Captain markers on Android (Customer & Captain apps) and Web (Admin Dashboard).
- **Provider Abstraction (`MapProviderInterface`):** All map rendering, geocoding/place search, and route-polyline display are isolated behind an abstract interface so the underlying vendor can be swapped without rewriting business logic (`OD-009`).
- **Backend Location & Pricing Authority:** The Backend is the single source of truth for:
  1. Validating whether a customer's pickup coordinates fall inside an active `ServiceZone`.
  2. Resolving valid destinations and directional fixed fares (`A → B` independent of `B → A`).
  3. Authenticating and authorizing Captain GPS updates for active orders only.
  4. Starting, broadcasting, and terminating live tracking based on order state transitions.

> **Immutable Rules Enforced:** Prices are strictly fixed per approved directional route (`BR-002`, `BR-003`) and are NEVER calculated from GPS distance (`FR-MAP-009`). Tracking starts only after `ACCEPTED` and stops immediately on terminal states (`COMPLETED`, `DELIVERED`, `CANCELLED`, `EXPIRED`).

---

## 2. Map Provider Comparison & Recommendation (`OD-009`)

### 2.1 Evaluation Matrix

| Criterion | Google Maps Platform | Mapbox | OpenStreetMap (OSM + MapTiler/Protomaps + OSRM) |
|---|---|---|---|
| **Egyptian Village Coverage & Accuracy** | **Best** — most complete rural roads, village landmarks, and Arabic POI names in Egypt. | **Moderate** — relies on OSM data; many Egyptian villages have incomplete street names/POIs. | **Moderate** — identical base data to Mapbox; rural Egyptian coverage varies by village. |
| **Place Search Quality (Arabic/Rural)** | **High** — strong Arabic fuzzy search and local landmark recognition. | **Low–Moderate** — weaker Arabic rural POI search. | **Low–Moderate** (Nominatim/Photon) — requires custom tuning for Arabic rural queries. |
| **Map & Route Rendering** | Native `Maps SDK for Android` + Directions API / static polylines. | Mapbox Maps SDK for Android + Directions API. | MapLibre Native SDK + self-hosted/MapTiler tiles + OSRM/Valhalla. |
| **Usage Cost & Free Tier** | Uses **per-SKU Free Usage Caps** (monthly free call thresholds vary by individual SKU—e.g. Maps SDK, Routes API, Places API—rather than a flat credit). Native Android Map SDK views have generous free caps; Routes & Places are billed per SKU beyond their respective free caps. | Free up to `25,000`–`50,000` monthly active users / map loads depending on SDK tier; pay-as-you-go thereafter. | MapLibre SDK is free/open-source; MapTiler free tier (`100,000` tile requests/month) or self-hosted tile server (`~$20–$50/mo` VPS). |
| **Billing Requirements** | **Requires credit/debit card** billing account enabled on Google Cloud, plus strict API Key restrictions, Quotas, and Budget Alerts. | **Requires credit card** for tiers beyond free quota / commercial SLA. | Flexible; self-hosted avoids per-request vendor billing, requires DevOps maintenance. |
| **Android Suitability** | Excellent stability, low crash rate, native Play Services integration. | Good, though larger SDK footprint and occasional Play Services independence benefits. | Good via MapLibre Native, requires more manual styling/RTL label tuning. |
| **Ease of Future Switching** | High if wrapped behind `MapProviderInterface` and if route fares remain Backend-fixed (zero pricing dependency on map vendor). | High behind `MapProviderInterface`. | High behind `MapProviderInterface`. |

### 2.2 Estimated Pilot Cost (100–300 Orders/Day ≈ 3,000–9,000 Orders/Month)
- **Google Maps Platform (Per-SKU Assessment Required):** Cost depends on individual SKU usage (Maps SDK loads, Routes API requests, Places/Geocoding requests) against each SKU's monthly free usage cap. Using Admin-authored route geometry (`§3.1`, `OD-023`) minimizes or eliminates per-trip Routes API calls; a formal **per-SKU cost estimate** must be prepared alongside billing setup before production launch.
- **Mapbox / MapTiler:** Generally within free tier at pilot scale, but with noticeably lower rural Egyptian village detail.

### 2.3 Approved Decision (`OD-009` — Conditionally Approved)
- **Approved Primary Provider:** **Google Maps Platform** (Android Maps SDK + Web JS SDK for Admin) wrapped behind `MapProviderInterface`.
- **Remaining Conditions Before Production/Activation:**
  1. Enable Google Cloud billing account.
  2. Configure restricted API Keys (Android package + SHA-1; Web HTTP referrer/IP).
  3. Configure per-SKU Quotas and Budget Alerts.
  4. Complete formal per-SKU cost estimate for pilot & target traffic.

---

## 3. Hybrid Map Functional Specification

1. **Pickup Selection (`FR-MAP-001`..`003`):**
   - Customer opens Ride or Delivery flow; map centers on current GPS (if permitted) or default `ServiceArea` center.
   - Customer moves the map crosshair pin to set exact pickup coordinates `(lat, lng)`.
2. **Zone Validation (`OD-020`, `FR-MAP-005`):**
   - App sends `(lat, lng, serviceType)` to Backend.
   - Backend checks active `ServiceZone`s. If outside all active zones → returns `OUT_OF_SERVICE_AREA`.
3. **Approved Destinations & Fixed Pricing (`FR-MAP-004`, `FR-MAP-008`..`011`):**
   - Backend returns approved `ServicePoint` destinations reachable via active `Route`s from the resolved `ServiceZone` (or origin `ServicePoint`), along with each route's **exact fixed directional fare**.
   - Inactive or undefined routes are excluded/blocked (`BR-001`).
4. **Route Line Visualization & Geometry Separation (`FR-MAP-007`, `OD-023`):**
   - Once destination is selected, app displays a visual route line alongside the fixed price.
   - **Strict Separation of Map & Route Content (Google ToS Compliance):**
     1. **Admin-Authored Route Geometry:** Stored permanently in BASYTA DB (Admin-drawn corridor/waypoints or straight/custom-authored geometry created by Admin—never derived by scraping or permanently caching prohibited Google content).
     2. **Google Maps Basemap:** Rendered dynamically at runtime via Google Maps SDK per Google Terms of Service.
     3. **Google Routes API Results:** If used for live road-snapped visualization, results are transient/ephemeral per Google Maps Platform Terms of Service; the system MUST NOT permanently store Google Routes polylines or build a proprietary route geometry dataset from prohibited Google content.

---

## 4. Service Zones Data Model (Conceptual)

To support multi-village expansion (`BR-017`) without code changes:

- **`ServiceArea`**: Top-level geographic unit (e.g., Village / District). Fields: `id`, `name_ar`, `name_en`, `center_lat`, `center_lng`, `default_zoom`, `is_active`, `currency`.
- **`ServiceZone`**: Sub-area inside a `ServiceArea` used for pickup containment. Fields: `id`, `area_id`, `name_ar`, `name_en`, `geometry_type` (`POLYGON` | `CIRCLE`), `polygon_geojson` or `(center_lat, center_lng, radius_meters)`, `priority`, `is_active`.
- **`ServicePoint`**: Admin-managed approved destination/landmark. Fields: `id`, `area_id`, `zone_id`, `name_ar`, `name_en`, `lat`, `lng`, `is_active`.
- **`Route`**: Directional pricing & availability link. Fields: `id`, `area_id`, `origin_zone_id` (or `origin_point_id`), `destination_point_id`, `service_type` (`RIDE` | `DELIVERY`), `fare_amount` (`DECIMAL(12,2)`), `admin_route_geometry` (optional Admin-authored GeoJSON/waypoints — never prohibited Google content), `is_active`, `created_at`, `updated_at`.

---

## 5. Geofencing Rules

1. **Authoritative Backend Containment:** Client-side map bounds are UX hints only; Backend ALWAYS executes Point-in-Polygon (or Haversine radius) validation before returning routes or creating an order.
2. **Overlapping Zones (`OD-021` — Approved):** If a coordinate falls inside multiple overlapping active `ServiceZone`s, the Backend resolves the single winning zone deterministically in this exact order:
   1. **Highest `priority`** value.
   2. **Smallest geographic area** (when `priority` is tied).
   3. **Fixed deterministic `zone_id`** (ascending lexicographical/UUID order, if still tied).
3. **Polygon Boundary Policy (`OD-021`):**
   - Points falling **exactly on a polygon edge or vertex** are treated as **inclusive (inside)** the `ServiceZone`.
   - If a boundary point lies on a shared edge between two adjacent zones, the exact same 3-step tie-breaker rule (`priority` → smallest area → fixed `zone_id`) selects the deterministic winner.
4. **Out-of-Zone Rejection:** Coordinates outside all active `ServiceZone`s cannot initiate a Ride or Delivery.
5. **Arrival Proximity Hint (Optional):** System may use a configurable proximity radius (e.g., `100m`) around pickup/dropoff to prompt Captain UI transitions, without blocking manual Captain confirmation if GPS drifts in rural areas.

---

## 6. Location Selection UX

- **Center-Pin Crosshair:** Smooth map pan with floating pin + "Locate Me" FAB (`48x48dp`).
- **Live Zone Feedback Pill:** Shows resolved zone name (e.g., "نطاق وسط القرية") in Navy/Turquoise when valid, or Coral warning banner when outside service area.
- **RTL/LTR Support:** Map attribution and controls respect layout direction; Arabic/English labels come from `name_ar` / `name_en` fields.

---

## 7. GPS Tracking Architecture (`FR-GPS-001`..`011`)

1. **Lifecycle Rules:**
   - **Inactive (`NO_TRACKING`):** Captain is `AVAILABLE` or `UNAVAILABLE` with no active order → **zero continuous GPS tracking** (`FR-GPS-009`). (Captain's last known area/zone may be updated only on explicit status toggle or low-frequency heartbeat if needed for dispatch, without storing movement tracks).
   - **Active Tracking:** Starts upon transition to `ACCEPTED` (`FR-GPS-002`). Continues through:
     - **Ride:** `ACCEPTED` → `CAPTAIN_ARRIVING` → `IN_PROGRESS`.
     - **Delivery:** `ACCEPTED` → `CAPTAIN_GOING_TO_PICKUP` → `PACKAGE_PICKED_UP` → `IN_DELIVERY`.
   - **Termination:** Stops immediately upon `COMPLETED`, `DELIVERED`, `CANCELLED`, or `EXPIRED` (`FR-GPS-008`, `BR-013`).
2. **Transport Pipeline:**
   - Captain App Location Service → Local Persistent Buffer → **Socket.IO** (`captain:location_update`) when connected, or **HTTPS REST Batch** (`POST /api/v1/tracking/locations/batch`) on reconnect.
   - Backend validates `captain_id`, `order_id`, and active state → updates `last_known_location` + `last_location_at` → emits `order:location_broadcast` to Customer & Admin rooms → appends to `LocationUpdate` track log.

---

## 8. Android Background Location Strategy (`CHG-002`, `FR-GPS-010`)

Because Socket.IO alone is suspended by Android when the app is backgrounded or screen-locked:
1. **Foreground Service:** Captain App MUST run an Android **Foreground Service** (`foregroundServiceType="location"`) whenever an order is in an active tracking state, displaying a persistent localized notification (e.g., *"بسيطة: رحلة نشطة — مشاركة الموقع مفعّلة"*).
2. **Minimum Target:** Android `8.0` (API Level `26`) per `OD-012`.
3. **Permissions Flow:**
   - `ACCESS_FINE_LOCATION` + `ACCESS_COARSE_LOCATION` (mandatory).
   - `FOREGROUND_SERVICE` & `FOREGROUND_SERVICE_LOCATION` (Android 14+ / API 34+).
   - `POST_NOTIFICATIONS` (Android 13+ / API 33+ for foreground notification).
   - `ACCESS_BACKGROUND_LOCATION` requested with clear in-app rationale dialog (`§7.7`) if required by OEM/OS background restrictions.
4. **Battery & OEM Optimization:** Guide Captain to exempt the app from aggressive battery/Doze restrictions during onboarding; stop Foreground Service immediately when the order reaches a terminal state.

---

## 9. Location Update Frequency, Adaptive Updates & Accuracy Rules (`NFR-PER-004`, `OD-022`)

1. **Approved Configurable Initial Defaults (`OD-022`):**
   - **Moving:** `10 seconds`
   - **Stationary:** `30 seconds`
   - **Maximum Accepted Accuracy Threshold:** `75 meters`
   *(All three values are stored in Admin Settings and configurable without app redeployment.)*
2. **Adaptive Location Updates:**
   - The Captain Android Foreground Service monitors device speed/displacement: when moving (`speed >= 1 m/s` or displacement `>= 15m`), it samples and emits every `10 seconds`; when stationary (`speed < 1 m/s`), it throttles automatically to `30 seconds` to conserve battery and mobile data.
3. **Handling Inaccurate Locations (`accuracy > 75m`):**
   - Client and Backend both enforce the `75m` accuracy threshold: coordinates with horizontal accuracy `> 75m` are **rejected from live Customer broadcast** and flagged/discarded rather than moving the Customer's Captain pin erratically.
   - If inaccurate readings persist beyond the staleness window, the system transitions the display state to `GPS_SIGNAL_UNAVAILABLE` / `LOCATION_STALE` while retaining the last valid coordinate.
   - Backend also rejects physically impossible speed jumps (e.g., `> 160 km/h` for rural motorcycle/tricycle) and enforces monotonic `recorded_at` timestamps.
4. **`LOCATION_STALE` Behavior:**
   - If no valid (`accuracy <= 75m`) location update is received within the configurable staleness window (e.g., `> 45s` during active trip), the Customer & Admin UIs display a `LOCATION_STALE` badge alongside the exact `last_location_at` timestamp (`FR-MAP-015`, `FR-MAP-016`).

---

## 10. Network Failure & Recovery Scenarios (`FR-MAP-016`, `FR-GPS-006`, `FR-GPS-007`)

| Scenario | Captain App Behavior | Backend Behavior | Customer App Behavior |
|---|---|---|---|
| **Captain Internet Drops** | Buffers timestamped GPS points locally (FIFO cap e.g. 500 points); displays Offline banner. | Keeps `last_known_location` & `last_location_at`. | Shows last known Captain pin + warning badge with exact `last_location_at` timestamp. |
| **Captain Reconnects** | Reconnects Socket.IO; flushes buffered points chronologically via batch REST endpoint. | Validates & stores track points; updates `last_known_location` to latest point and broadcasts. | Automatically removes stale warning and animates Captain marker to current position. |
| **Captain GPS Signal Lost** | Emits `gps_signal_lost` status; prompts Captain to check GPS toggle/open sky. | Flags active tracking as `GPS_UNAVAILABLE` without clearing last known point. | Displays "Waiting for Captain GPS signal — Last updated at HH:MM". |
| **Customer Internet Drops** | Unaffected. | Continues recording & broadcasting. | Displays Offline banner + last cached marker; fetches `GET /orders/:id/tracking` on reconnect. |

---

## 11. Conceptual API Contracts

### 11.1 REST Endpoints (Contracts Only)
- `POST /api/v1/maps/resolve-pickup`
  - **Request:** `{ lat, lng, serviceType: "RIDE" | "DELIVERY" }`
  - **Response (200):** `{ area: {...}, zone: {...}, destinations: [{ pointId, nameAr, nameEn, lat, lng, routeId, fareAmount, currency }] }`
  - **Error (422):** `{ code: "OUT_OF_SERVICE_AREA", messageKey: "errors.out_of_service_area" }`
- `GET /api/v1/maps/routes/preview?routeId=...`
  - **Response (200):** `{ routeId, originZoneId, destinationPointId, serviceType, fareAmount, currency, polyline }`
- `POST /api/v1/tracking/locations/batch`
  - **Request:** `{ orderId, points: [{ lat, lng, accuracy, speed, heading, recordedAt }] }`
  - **Response (200):** `{ acceptedCount, rejectedCount, lastAcceptedAt }`
- `GET /api/v1/orders/:orderId/tracking`
  - **Response (200):** `{ orderId, trackingActive, lastLocation: { lat, lng, heading, recordedAt }, routePolyline }`

### 11.2 WebSocket (Socket.IO) Events
- `captain:location_update` (Captain → Server): `{ orderId, lat, lng, accuracy, speed, heading, recordedAt }`
- `order:location_broadcast` (Server → Customer & Admin Room): `{ orderId, lat, lng, heading, recordedAt, isStale }`
- `order:tracking_stopped` (Server → Captain & Customer): `{ orderId, reason: "COMPLETED" | "DELIVERED" | "CANCELLED" | "EXPIRED" }`

---

## 12. Security & Privacy Requirements (`§7.2`, `§7.7`, `OD-013`)

1. **Strict Ownership & State Guard (`FR-GPS-004`):** Backend rejects location updates if `user.id !== order.assigned_captain_id` or if `order.status` is not an active tracking state.
2. **Pre-Acceptance & Post-Completion Privacy (`FR-MAP-012`, `FR-MAP-014`):** Customer cannot query or subscribe to Captain coordinates before `ACCEPTED` or after terminal state.
3. **90-Day Data Retention (`OD-013`, `FR-GPS-011`):** Exact `LocationUpdate` breadcrumbs are retained for **90 days** for dispute/complaint resolution, then automatically purged or anonymized by a scheduled retention job while preserving aggregate trip records.
4. **Transport & Key Security (`NFR-SEC-001`, `NFR-SEC-009`):** All traffic over HTTPS/WSS; Map API keys restricted by Android Package + SHA-1 fingerprint (mobile) and HTTP referrer/server IP (web/backend), stored in environment secrets.

---

## 13. Error Codes & Localized User Messages

| Error Code | Trigger | User-Facing Intent (AR / EN via i18n) |
|---|---|---|
| `OUT_OF_SERVICE_AREA` | Pickup coordinates outside all active `ServiceZone`s | الموقع المحدد خارج نطاق الخدمة حاليًا / Selected location is outside active service area |
| `NO_ACTIVE_ROUTE` | No active route between resolved zone and destination | هذا المسار غير متاح حاليًا / This route is currently unavailable |
| `GPS_PERMISSION_DENIED` | User denies foreground/background location permission | يرجى تفعيل صلاحية الموقع للمتابعة / Please enable location permission to continue |
| `GPS_SIGNAL_UNAVAILABLE` | Device GPS disabled or no fix | تعذر تحديد الموقع عبر GPS / Unable to acquire GPS signal |
| `LOCATION_STALE` | No Captain update received within staleness window | آخر موقع معروف تم تحديثه منذ X / Last known location updated X ago |
| `TRACKING_NOT_ACTIVE` | Tracking query/update on non-active order | التتبع غير مفعل لهذا الطلب / Tracking is not active for this order |
| `UNAUTHORIZED_TRACKING_UPDATE` | Captain sends location for unassigned order | غير مصرح بتحديث موقع هذا الطلب / Unauthorized location update |
| `MAP_PROVIDER_UNAVAILABLE` | External map tile/API failure | تعذر تحميل الخريطة مؤقتًا / Map service temporarily unavailable |

---

## 14. Acceptance Criteria (Phase 04 Alignment with SRS `§13`)

1. Customer can select pickup on map, Backend resolves `ServiceZone` and returns only valid destinations with fixed directional fares (`A → B` != `B → A`).
2. Orders outside active `ServiceZone`s or on inactive routes are rejected by Backend.
3. Captain location tracking starts on `ACCEPTED`, continues reliably when Captain Android app is backgrounded or screen-locked (via Foreground Service), and stops immediately on terminal state.
4. Disconnected Captain buffers points and syncs on reconnect; Customer sees last known location with `last_location_at` timestamp during outage.
5. Zero continuous tracking occurs when Captain has no active order.
6. Multi-area/multi-village configuration works purely via Admin data without code changes.

---

## 15. Test Scenarios

1. **Geofencing & Pricing:** Pickup inside Zone A → lists approved destinations with fixed prices; Pickup outside all zones → `422 OUT_OF_SERVICE_AREA`; `A → B` vs `B → A` return independent prices; inactive route blocked.
2. **Android Background Tracking:** Accept order → lock Captain phone screen for 5 minutes while moving → verify continuous updates reach Backend & Customer app via Foreground Service; complete/cancel order → verify Foreground Service stops and updates are rejected (`TRACKING_NOT_ACTIVE`).
3. **Offline & Recovery:** Disable Captain mobile data for 2 minutes while moving → verify Customer sees stale indicator + last timestamp → re-enable data → verify batch flush restores chronological track.
4. **Security & Privacy:** Attempt `captain:location_update` from another Captain ID or on a `COMPLETED` order → verify `403`/`409` rejection; verify Customer cannot fetch Captain location before `ACCEPTED`.
5. **Retention Policy:** Verify 90-day retention job purges/anonymizes `LocationUpdate` rows older than 90 days while keeping `Trip` records intact.

---

## 16. Open Decisions Register (Phase 04)

| ID | Topic | Status | Details / Remaining Conditions |
|---|---|---|---|
| `OD-009` | Google Maps Platform as Primary Map Provider | **Conditionally Approved** | Approved behind `MapProviderInterface` subject to: (1) Billing account activation, (2) API Keys & Quotas setup, (3) Budget Alerts, (4) Per-SKU cost estimate. |
| `OD-021` | Overlapping `ServiceZone` & Boundary Policy | **Closed (Approved)** | Tie-breaker: (1) Highest `priority`, (2) Smallest area, (3) Fixed `zone_id`. Boundary points are inclusive. |
| `OD-022` | GPS Update Frequency & Accuracy Threshold | **Closed (Approved)** | Configurable defaults: Moving `10s`, Stationary `30s`, Max accuracy `75m`. |
| `OD-023` | Route Geometry Separation & Google ToS | **Closed (Approved)** | Strict separation of Admin-authored geometry, Google basemap, and transient Google Routes API results; no permanent storage of prohibited Google polylines. |
| `OD-013` | 90-Day GPS Retention | **Closed (Approved)** | 90-day exact track retention, then purge/anonymize. |
