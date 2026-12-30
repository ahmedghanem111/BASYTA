# BASYTA — Phase 11.3: Testing & Acceptance Criteria

**Status:** Documentation & Planning Only (Implementation NOT Started)

---

| ID | Criterion / Area | Test Scenario | Expected Result & Pass/Fail Condition | Required Evidence |
|---|---|---|---|---|
| **T-11.3-01** | Accuracy Filtering | Upload points with `accuracyMeters = 75.0` and `75.1` | `75.0` accepted; `75.1` rejected (`rejectedCount: 1`), never updates `captain_current_locations` or broadcasts | Unit + E2E (`basyta_dev`) |
| **T-11.3-02** | Moving & Stopped Intervals + Hysteresis | Android service transitions through `1.5–2.0 m/s` dead-band and `20s`/`10s` dwell windows | No rapid oscillation; switches 10s ↔ 30s only on hysteresis criteria (**`APPROVED — Decision B`**) | Android instrumentation / unit test |
| **T-11.3-03** | `LOCATION_STALE` (45s) | No valid point received for 46s on active order | `captain_current_locations.freshness_status = STALE`; `captain.location_stale` emitted; captain NOT marked offline | Backend integration + timer test |
| **T-11.3-04** | Active-Order Restriction & Final Flush | Captain without `CaptainActiveAssignment` or after terminal state uploads GPS / final flush | `403 NO_ACTIVE_ASSIGNMENT` / `409 ORDER_NOT_ACTIVE`; 0 rows inserted; order never revived | E2E test |
| **T-11.3-05** | Old Buffered Points & Order Switching | Upload `isBuffered: true` point with old `trackingSessionId` or lower `locationSequence` / older `capturedAt` | Never overwrites `captain_current_locations` of current active order; `broadcastedLive: false` | PostgreSQL E2E test |
| **T-11.3-06** | Duplicate Batch & Partial Acceptance | Batch with valid, duplicate, `> 75m` accuracy, and `+60s` future timestamp points | Valid accepted, duplicate counted (`duplicateCount`), invalid returned in `rejectedReasons` | PostgreSQL E2E test |
| **T-11.3-07** | 500-Point SQLite Buffer | Queue 505 points offline on Android | Buffer holds 500 newest points; 5 oldest evicted (FIFO); batch syncs in `locationSequence ASC` order | Android unit/instrumented test |
| **T-11.3-08** | Customer Ownership | Customer B attempts `join_order` on `location:order:RIDE:{orderA}` or `GET .../location` | Rejected (`FORBIDDEN_ORDER_ROOM` / `403 NOT_ORDER_OWNER`) | Socket + HTTP E2E test |
| **T-11.3-09** | Admin Permission Separation | Admin with `monitoring:orders:read` (WITHOUT `monitoring:locations:read`) joins `admin:locations` or `location:order:*` or calls admin location REST | Rejected (`FORBIDDEN_LOCATION_PERMISSION` / `403`) | Socket + HTTP E2E test |
| **T-11.3-10** | Authorized Admin Monitoring | Admin WITH `monitoring:locations:read` joins `admin:locations` & calls `GET /api/v1/admin/tracking/active-locations` | Allowed (`200 OK`), receives active-order locations, `AuditLog` recorded | Socket + HTTP E2E test |
| **T-11.3-11** | Terminal Shutdown | Order transitions to `COMPLETED` / `CANCELLED` | Android Foreground Service stops, removes persistent notification, stops GPS | Android lifecycle test |
| **T-11.3-12** | PostGIS & 90-Day Retention | Insert `91-day-old` and `10-day-old` rows in `location_updates`, run retention purge | `91-day-old` row deleted; `10-day-old` row preserved; `GIST(geom)` intact | PostgreSQL/PostGIS integration test |
| **T-11.3-13** | Multi-Instance Broadcast | Instance A ingests location; Customer connected to Instance B (via Redis adapter) | Customer receives `captain.location_updated` *(if Decision H Redis adapter approved)* | Multi-instance integration test |
