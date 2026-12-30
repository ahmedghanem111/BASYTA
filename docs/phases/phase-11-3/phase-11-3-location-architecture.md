# BASYTA — Phase 11.3: Location Architecture

**Status:** Documentation & Planning Only (Implementation NOT Started)

---

## 1. Existing Verified Infrastructure vs. Proposed Phase 11.3 Components

| Component | Classification | Current State |
|---|---|---|
| `RealtimeGateway` (`/realtime`), `WsAuthService`, `ConnectionRegistryService` | **Verified Existing** | Phase 11.1 (`apps/api/src/modules/realtime/`) |
| `RoomAuthorizerService` (`monitoring:orders:read`) | **Verified Existing** | Phase 11.1 — needs extension for `monitoring:locations:read` & location rooms |
| `OutboxWorkerService` & `RealtimeOutboxPublisher` | **Verified Existing** | Phase 11.2–11.2.7 (`apps/api/src/modules/orders/events/`) |
| `TrackingModule` | **Verified Existing (Empty Shell)** | `apps/api/src/modules/tracking/tracking.module.ts` |
| `CaptainActiveAssignment` | **Verified Existing** | `captain_active_assignments` table in `schema.prisma` |
| `PlatformSetting` | **Verified Existing** | `platform_settings` table in `schema.prisma` |
| Android Native Location Foreground Service & Buffer | **Proposed** | Native Kotlin module + JS bridge in `apps/captain-mobile` |
| `TrackingIngestionService`, `TrackingStalenessService`, `LocationProjection` | **Proposed** | Inside `TrackingModule` |
| Redis Socket.IO Adapter (`@socket.io/redis-adapter`) + Redis Registry | **Approved Architecture (`Decision H`, Mandatory Prod Gate)** | Required before multi-instance production deployment |

---

## 2. Data Category Separation (Critical Design Rule)

Phase 11.3 **must NOT** push every 10-second GPS point through the transactional Outbox (`outbox_events`). Instead, data is classified into four distinct paths:

| Category | Examples | Transport & Persistence | Delivery Guarantee |
|---|---|---|---|
| **1. Durable Business Events** | `order.status_changed`, `order.cancelled`, `order.completed`, `order.reconciliation_required` | Transactional Outbox (`outbox_events`) + Socket.IO | At-least-once, HoL ordered, consumer idempotency |
| **2. Ephemeral Live Location Updates** | `captain.location_updated`, `captain.location_stale`, `captain.location_recovered` | Direct Socket.IO emission after ingestion validation | Best-effort low-latency (superseded by next point or REST snapshot) |
| **3. Persisted Location History** | `location_updates` (PostGIS) | Direct PostgreSQL batch insert (`TrackingModule`) | Durable 90-day append-only history (deduplicated by `(captainId, orderType, orderId, locationSequence)`) |
| **4. Derived Current-Location State** | `captain_current_locations` + REST snapshot | Atomic conditional upsert (`WHERE incoming > current`) | Single source of truth for REST snapshots & reconnect recovery |

---

## 3. End-to-End Architecture Flow

```mermaid
flowchart LR
  subgraph CaptainAndroid["Captain Android App"]
    FGS["Native Foreground Service\n(foregroundServiceType=location)"]
    BUF["SQLite Local Buffer\n(Max 500 pts, locationSequence)"]
    JS["RN JS Bridge"]
    FGS --> BUF --> JS
  end

  subgraph Backend["NestJS Modular Monolith (TrackingModule)"]
    API["POST /api/v1/tracking/locations/batch\n(or WS location_ping)"]
    VAL["Validation Pipeline\n(Active Assignment, Accuracy<=75m,\nTimestamp, Monotonic Seq)"]
    HIST["PostgreSQL History\n(location_updates, 90d)"]
    PROJ["Current Location Projection\n(captain_current_locations)"]
    STALE["Staleness Monitor\n(45s -> LOCATION_STALE)"]
    API --> VAL
    VAL --> HIST
    VAL --> PROJ
    PROJ --> STALE
  end

  subgraph Realtime["RealtimeGateway (/realtime)"]
    CUST_ROOM["location:order:{type}:{id}\n(Customer Owner + Assigned Captain)"]
    ADM_ROOM["admin:locations\n(monitoring:locations:read)"]
  end

  JS -->|HTTPS Batch / WS| API
  VAL -->|Latest Valid Live Point Only| CUST_ROOM
  VAL -->|Latest Valid Live Point Only| ADM_ROOM
  STALE -->|Ephemeral Stale/Recovered| CUST_ROOM
  STALE -->|Ephemeral Stale/Recovered| ADM_ROOM
```

---

## 3.1 GPS Upload vs. Terminal Order Race & Canonical Lock Order
To prevent a race where GPS ingestion accepts or broadcasts a point while an order is transitioning to a terminal state (`COMPLETED`, `DELIVERED`, `CANCELLED`, `EXPIRED`):
1. **Verified Terminal Lock Order in Existing Code (`apps/api/src/modules/orders/orders.repository.ts`)**:
   - **Ride completion** (`transitionRideStatus` L587–L612), **Delivery completion** (`transitionDeliveryStatus` L651–L679), and **Cancellation** (`cancelOrderAtomically` L738–L818 — covering customer, captain, and admin termination) **all** acquire `FOR UPDATE` on the parent order row (`ride_orders` / `delivery_orders`) **first**, update the order status, and then delete `captain_active_assignments`.
   - **Offer Expiration vs. Order Expiration**:
     - `acceptOfferAtomically` (`orders.repository.ts` L448–L486) expires a **`CaptainOffer`** (`CaptainOfferStatus.EXPIRED`) prior to `CaptainActiveAssignment` creation; it does **not** implement `RideOrder`/`DeliveryOrder` expiration.
     - `RideStatus.EXPIRED` and `DeliveryStatus.EXPIRED` are defined in `order-state-machine.ts`, with no automated order-expiration worker implemented yet. Any future order-level expiration path **must** follow the identical canonical lock order (`ride_orders`/`delivery_orders FOR UPDATE` → status `EXPIRED` → delete `captain_active_assignments`).
2. **GPS Ingestion Lock Order (`TrackingIngestionService`)**:
   - Acquires `FOR SHARE` on the parent order row (`ride_orders` / `delivery_orders` `WHERE id = $orderId`) **first** (allows concurrent reads, blocks concurrent `FOR UPDATE`), then verifies the order status is active (non-terminal) AND `CaptainActiveAssignment` matches `(captainId, orderType, orderId)`.
3. **In-Flight Upload Treatment**:
   - If GPS Ingestion acquires `FOR SHARE` first: Order Termination waits briefly (~1–5ms) until ingestion commits, then marks the order terminal and deletes `CaptainActiveAssignment`.
   - If Order Termination acquires `FOR UPDATE` first: GPS Ingestion blocks on `FOR SHARE`, then observes the terminal status / missing `CaptainActiveAssignment`, rolls back cleanly, and returns `409 ORDER_NOT_ACTIVE` — **zero** post-terminal points are accepted or broadcast.

---

## 4. Android Collection & Native-to-JS Bridge
- **Why Native Kotlin Foreground Service**: React Native JS timers/headless tasks are throttled or killed by Android Doze and OEM battery managers when backgrounded. A native Kotlin `LocationTrackingService` (`foregroundServiceType="location"`) using `FusedLocationProviderClient` guarantees OS-level foreground priority with a persistent notification.
- **SQLite Buffer in Native Layer**: Storing points in native SQLite ensures points are captured and persisted even if the React Native JS runtime is suspended or killed, and survives process recreation.
- **JS Bridge**: Emits live points to JS when JS is active, and flushes buffered batches via `POST /api/v1/tracking/locations/batch` on reconnect or periodic batch window.

---

## 5. Multi-Instance & Distributed Connection Registry Architecture
- **Verified Limitation**: `ConnectionRegistryService` (`apps/api/src/modules/realtime/connection-registry.service.ts`) currently stores socket-to-user/session mappings in an **in-memory `Map`**, which only enforces the 5-connection limit and session-revocation disconnects on a **single API instance**.
- **Why Redis Adapter Alone Is Insufficient**: `@socket.io/redis-adapter` only relays Socket.IO room broadcasts across instances; it does **not** synchronize application-level `Map` state, so the 5-connection limit, `sessionId` revocation, and user suspension disconnects would remain broken across instances. Sticky sessions alone also fail when an admin revokes a session via REST on Instance B while the socket lives on Instance A.
- **Proposed Distributed Registry Strategy**:
  1. **Connection Identity**: Store `{ socketId, userId, sessionId, instanceId, connectedAt, lastHeartbeatAt }` in Redis (`user_sockets:{userId}`, `session_sockets:{sessionId}`) with TTL + periodic socket heartbeat cleanup after instance crashes.
  2. **Atomic 5-Connection Limit**: Enforce `SCARD` / `ZCARD < 5` atomically via Redis Lua script before registering a new socket.
  3. **Cross-Instance Revocation**: On logout, refresh reuse, or user suspension, publish `realtime:control:disconnect` over Redis Pub/Sub so the owning `instanceId` immediately disconnects matching `socketId`s and removes them from Redis.
  4. **Modes**:
     - **Single-Instance Development Mode**: Uses existing in-memory `ConnectionRegistryService` (zero external Redis dependency in local dev).
     - **Multi-Instance Production Mode (`APPROVED — Decision H`, Mandatory Prod Gate)**: Mandates `@socket.io/redis-adapter` + Redis-backed `ConnectionRegistryService`.
