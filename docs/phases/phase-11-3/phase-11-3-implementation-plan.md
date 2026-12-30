# BASYTA — Phase 11.3: Final Implementation Plan & Capacity Model

**Status:** Approved Plan — **Implementation NOT Started** (Requires explicit authorization per subphase)

---

## 1. Execution Dependency Graph

```mermaid
flowchart TD
  P112["Phase 11.2 Approved\n(Outbox, RealtimeGateway, Phase 11.1 Auth)"] --> S1["11.3.1: DB Model & Retention"]
  S1 --> S2["11.3.2: GPS Ingestion, Validation & Staleness"]
  S2 --> S3["11.3.3: Realtime Location Rooms & RBAC"]
  S2 --> S4["11.3.4: Android Foreground Service & SQLite Buffer"]
  S3 --> S4
  S3 --> S5["11.3.5: Customer & Admin Map Integration"]
  S4 --> S5
  GATE_H["Decision H: Redis Adapter +\nDistributed ConnectionRegistry"] -.->|Mandatory Gate for Multi-Instance Prod| PROD["Multi-Instance Production"]
  GATE_GM["Google Maps Billing, Keys,\nQuotas & Budget Alerts"] -.->|Mandatory Prod Gate| PROD
```

**Non-Negotiable Execution Rules:**
- Do not begin a subphase before its prerequisites and acceptance gate are satisfied.
- Single-instance development/testing is permitted; **multi-instance production is BLOCKED until Decision H (Redis Adapter + distributed `ConnectionRegistryService`) is implemented and tested**.
- Phase 11.2 Outbox & durable business events must not be replaced or weakened; existing 12 orphaned `FAILED` rows remain untouched; SMS remains deferred.

---

## 2. Detailed Subphases (`11.3.1` – `11.3.5`)

### Subphase 11.3.1 — Database Model & Retention
- **Scope**: `location_updates` (Option A non-partitioned, PostGIS `GEOGRAPHY(Point, 4326)`, `UNIQUE (captain_id, order_type, order_id, tracking_session_id, location_sequence)`), `captain_current_locations`, `LocationFreshnessStatus`, `platform_settings` defaults (`location_stale_threshold_seconds=45`, `location_max_accuracy_meters=75`, `location_max_buffered_age_seconds=1800`), daily `10,000`-row batched retention worker (`"received_at" < CURRENT_TIMESTAMP - INTERVAL '90 days'`, `lock_timeout='2s'`).
- **Files**: `apps/api/prisma/schema.prisma`, new Prisma migration on `basyta_dev@5435`, `apps/api/src/modules/tracking/`.
- **Dependencies**: User approval of Decisions A–K (complete).
- **Tests**: Unit tests for cutoff SQL/batch loop; PostgreSQL/PostGIS integration tests verifying `GIST(geom)`, `UNIQUE` constraint, and 90-day purge (91d deleted, 10d kept).
- **Acceptance & Rollback**: Migration applies cleanly after `pg_dump` backup; rollback via down-migration/backup restore.

### Subphase 11.3.2 — GPS Ingestion, Validation & Staleness
- **Scope**: `POST /api/v1/tracking/locations/batch` (max `50` pts, `64 KB`, `RateLimitGuard` `30 req/60s`), `GET /api/v1/tracking/orders/:orderType/:orderId/location`, `GET /api/v1/admin/tracking/active-locations`, `GET /api/v1/admin/tracking/orders/:orderType/:orderId/history` (audited). Enforces parent order `FOR SHARE` lock → active status + `CaptainActiveAssignment` check, `accuracyMeters <= 75`, `maxBufferedAgeSeconds = 1800s` (`POINT_TOO_OLD`), `+30s` future skew (`FUTURE_TIMESTAMP`), conditional `captain_current_locations` upsert, and `TrackingStalenessService` (`45s` → `STALE`, `captain.location_recovered`).
- **Dependencies**: `11.3.1`.
- **Tests**: Unit (validation, hysteresis/bounds, staleness), PostgreSQL concurrency tests (GPS `FOR SHARE` vs termination `FOR UPDATE` race, old buffered point non-overwrite, duplicate idempotency, partial batch acceptance), E2E (`basyta_dev@5435`), perf benchmark (`50`-pt batch latency).
- **Rollback**: Disable tracking routes/module; no impact on Phase 11.2 Outbox or Orders.

### Subphase 11.3.3 — Realtime Location Rooms & RBAC
- **Scope**: Extend `RoomAuthorizerService`, `RealtimeGateway`, and `@basyta/shared-types` with `monitoring:locations:read` (separate from `monitoring:orders:read`), `location:order:{type}:{id}` (max `50`/socket), `admin:locations` (max `1`/socket), ephemeral events (`captain.location_updated`, `captain.location_stale`, `captain.location_unavailable`, `captain.location_recovered`), immediate disconnect on revocation/suspension, REST reconciliation fallback. *(Note: Redis adapter + distributed `ConnectionRegistryService` must be completed here or prior to multi-instance rollout.)*
- **Dependencies**: `11.3.2`.
- **Tests**: Unit + Socket/HTTP E2E proving `monitoring:orders:read` gets `403`/rejected on GPS rooms, cross-customer/cross-order rejection, subscription limits (`1` / `50`), session revocation disconnect.

### Subphase 11.3.4 — Android Foreground Service & Local Buffer
- **Scope**: Native Kotlin `BasytaLocationService` (`foregroundServiceType="location"`), localized persistent notification (`@basyta/localization` RTL/LTR), `10s`/`30s` adaptive capture with Decision B hysteresis (`1.5–2.0 m/s` dead-band, `20s`/`10s` dwell), `<= 75m` filter, `500`-pt SQLite buffer (FIFO eviction), `1800s` max age, `trackingSessionId` + `locationSequence`, batch retry, process-restart recovery via `active-assignment`, terminal shutdown with `3s` best-effort final flush & buffer purge.
- **Dependencies**: `11.3.2`, `11.3.3`.
- **Tests**: Kotlin/Jest unit tests (hysteresis, FIFO eviction, sequence persistence), Android instrumentation/device lifecycle tests (permission denial/revocation, GPS off, backgrounding, terminal stop).

### Subphase 11.3.5 — Customer & Admin Map Integration
- **Scope**: `apps/customer-mobile` live captain marker interpolation, `LOCATION_STALE` banner (not offline), REST snapshot fallback; `apps/admin-web` active-order monitoring map (`monitoring:locations:read`), render throttling, degraded map state on Google Maps failure, full Arabic RTL / English LTR states (loading, stale, reconnecting, offline, error).
- **Dependencies**: `11.3.3`, `11.3.4`.
- **Tests**: Component unit tests + Playwright/E2E tests verifying RBAC separation, stale/degraded states, and zero hardcoded strings.

---

## 3. Capacity & Storage Planning Model (Unmeasured Assumptions)
*(Planning assumptions only — must be measured on PostgreSQL 16 + PostGIS during `11.3.1`.)*
- 4h active/day/captain; 70% moving (`10s`) + 30% stopped (`30s`) = `4.8 pts/min`.
- Assumed live row footprint: `~420 B/row` (`~160B` heap tuple, `~110B` `GIST(geom)`, `~150B` 3 B-tree indexes). Separated: WAL `~500–700 B/row`, backups, streaming replication.

| Active Captains | Blended Pts/Min | Peak Pts/Min | Daily Pts (4h) | Assumed Daily Table+Index | Assumed 90-Day Table+Index | Realtime Broadcasts/Min |
|---|---|---|---|---|---|---|
| **30** | ~144 | 180 | ~34,560 | ~14.5 MB | ~1.31 GB | ~288 msgs/min |
| **100** | ~480 | 600 | ~115,200 | ~48.4 MB | ~4.35 GB | ~960 msgs/min |
| **500** | ~2,400 | 3,000 | ~576,000 | ~242 MB | ~21.8 GB | ~4,800 msgs/min |
| **1,000** | ~4,800 | 6,000 | ~1,152,000 | ~484 MB | ~43.5 GB | ~9,600 msgs/min |
