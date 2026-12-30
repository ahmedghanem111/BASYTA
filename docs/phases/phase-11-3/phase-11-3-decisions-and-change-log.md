# BASYTA — Phase 11.3: Decisions & Change Log

**Status:** **APPROVED — USER AUTHORIZED (2026-12-23)** *(Documentation & Planning Complete; Implementation Pending Separate Subphase Authorization)*

---

## 1. Previously Approved Baseline Decisions (Phases 02–11.2)
- **Moving interval**: 10 seconds | **Stopped interval**: 30 seconds | **Max accuracy**: 75 meters.
- **Freshness (`LOCATION_STALE`)**: 45 seconds (freshness indicator only, NOT offline proof).
- **Retention**: 90 days | **Local buffer**: 500 points max (old buffered points never broadcast live or overwrite newer valid points).
- **Tracking scope**: Active orders only; Android Foreground Service (`foregroundServiceType="location"`) with persistent notification.
- **Admin RBAC**: Separate `monitoring:locations:read` permission and separate GPS rooms (`location:order:*`, `admin:locations`).
- **Map provider**: Google Maps Platform behind `MapProviderInterface` (no GPS-distance pricing; billing/API key restrictions/quotas/budget alerts required).
- **SMS**: Deferred. Existing Phase 11.2 Outbox & 12 orphaned `FAILED` rows remain untouched.

---

## 2. Phase 11.3 Decisions A–K (`APPROVED — USER AUTHORIZED` on `2026-12-23`)

### Decision A: Maximum Buffered GPS Point Age — **`APPROVED — USER AUTHORIZED`** (`2026-12-23`)
- **Approved Value**: **30 minutes (`1800` seconds)** configurable via `platform_settings['location_max_buffered_age_seconds']`.
- **Enforcement**: Enforced independently **before** idempotency lookup and database insertion. Older points are rejected with `POINT_TOO_OLD`.

### Decision B: Movement Classification & 10s ↔ 30s Transition — **`APPROVED — USER AUTHORIZED`** (`2026-12-23`)
- **Approved Policy**:
  - Initial state on tracking start: `MOVING` (**10s** interval).
  - Dead-band (`1.5–2.0 m/s`): Retains current state.
  - `MOVING → STATIONARY`: `speedMps < 1.5` (or missing speed with displacement `<= 5m`) for **2 consecutive valid fixes** (`accuracyMeters <= 75`), with minimum **20-second** dwell.
  - `STATIONARY → MOVING`: `speedMps >= 2.0` OR plausible displacement `> 15m` (maximum plausible speed `<= 45 m/s`), with minimum **10-second** dwell.
  - Invalid accuracy (`> 75m`) and noisy/impossible jumps (`> 45 m/s`) never trigger state transitions.
  - Approved target intervals preserved: **10s moving / 30s stationary**.

### Decision C: Location Batch Limits — **`APPROVED — USER AUTHORIZED`** (`2026-12-23`)
- **Approved Value**: Maximum **50 points** per batch request; maximum **64 KB** HTTP payload (`413 PAYLOAD_TOO_LARGE` / `400 BATCH_LIMIT_EXCEEDED`).
- **Behavior**: Partial batch acceptance with per-point `rejectedReasons` and `(captainId, orderType, orderId, trackingSessionId, locationSequence)` + `batchId` idempotency.

### Decision D: Location History Access Policy — **`APPROVED — USER AUTHORIZED`** (`2026-12-23`)
- **Approved Value**: Restricted to `UserRole.ADMIN` with **`monitoring:locations:read`**, single-order scoped, paginated, and audited (`AuditLog`). No unrestricted location history endpoint and no customer route playback in v1. `monitoring:orders:read` remains separate.

### Decision E: Customer Live Map Refresh — **`APPROVED — USER AUTHORIZED`** (`2026-12-23`)
- **Approved Value**: Socket.IO `location:order:*` live push + client-side marker interpolation + REST snapshot/reconciliation fallback. Stale points (`> 45s`) are never treated as live updates.

### Decision F: Admin Location Monitoring Scope — **`APPROVED — USER AUTHORIZED`** (`2026-12-23`)
- **Approved Value**: Dedicated `admin:locations` room (max **1** subscription per socket) and order-specific `location:order:*` rooms (max **50** subscriptions per socket). Server-side RBAC (`monitoring:locations:read`), order-scope validation, and immediate disconnect/revalidation on revocation/suspension. UI filtering is presentation-only.

### Decision G: Map Provider Failure Fallback — **`APPROVED — USER AUTHORIZED`** (`2026-12-23`)
- **Approved Value**: GPS collection and ingestion remain independent of map rendering. Map provider failure must not silently stop GPS tracking; UI displays a clear degraded map state.

### Decision H: Distributed Realtime Infrastructure — **`APPROVED — USER AUTHORIZED`** (`2026-12-23`)
- **Approved Value**: `@socket.io/redis-adapter` + Redis-backed distributed `ConnectionRegistryService` (atomic Lua max **5** concurrent connections per user, TTL/heartbeat, Pub/Sub cross-instance revocation).
- **Deployment Gate**: **Multi-instance production deployment is BLOCKED** until this distributed infrastructure is implemented and tested. Single-instance development/testing mode remains permitted.

### Decision I: Location Retention & Storage — **`APPROVED — USER AUTHORIZED`** (`2026-12-23`)
- **Approved Value**: **90 days** from server-side `received_at` (`"received_at" < CURRENT_TIMESTAMP - INTERVAL '90 days'`, exact `TIMESTAMPTZ` UTC instant). Retention does not depend on client timestamps.
- **MVP & Scale-Up**: MVP uses **Option A** (non-partitioned `location_updates` with native `UNIQUE` idempotency and daily `10,000`-row batched `DELETE`). **Option B** (weekly `RANGE (received_at)` partitions + `location_idempotency_keys`) remains the documented future scale-up path triggered by measurable thresholds (`> 20 GB` / `> 50M` rows, `> 500 pts/s`, cleanup `> 15 min`, or P95 history query `> 200 ms`).

### Decision J: Terminal Tracking Shutdown — **`APPROVED — USER AUTHORIZED`** (`2026-12-23`)
- **Approved Value**: Stop tracking immediately when the order reaches a terminal state (`COMPLETED`, `DELIVERED`, `CANCELLED`, `EXPIRED`). Best-effort final flush must not exceed **3 seconds**. Only pre-terminal points may be accepted; no post-terminal point may revive tracking or update `captain_current_locations`. Clear local buffer and stop Android Foreground Service, including when offline.

### Decision K: Central Configuration — **`APPROVED — USER AUTHORIZED`** (`2026-12-23`)
- **Approved Value**: `LOCATION_STALE = 45 seconds` and `MAX_LOCATION_ACCURACY = 75 meters`, centrally configurable via `platform_settings`. Preserve the distinction between `LOCATION_STALE` and captain offline/disconnected status.

---

## 3. Change Log
- `2026-12-23`: Initial Phase 11.3 documentation suite created (12 files).
- `2026-12-23 (Phase 11.3.1)`: Cross-document consistency & architecture hardening pass.
- `2026-12-23 (Phase 11.3.2)`: Final architecture consistency audit (canonical lock order, PG partitioning vs `UNIQUE`, measurable thresholds, capacity assumptions).
- `2026-12-23 (Phase 11.3.3)`: Retention SQL (`CURRENT_TIMESTAMP - INTERVAL '90 days'`), Option B idempotency retention, verified terminal lock order.
- `2026-12-23 (Phase 11.3.4)`: Offer vs order expiration separation, Option A→B migration cutover/rollback, `maxBufferedAgeSeconds` independence.
- `2026-12-23 (Approval)`: Formal user approval recorded for Decisions A–K (`APPROVED — USER AUTHORIZED`), `phase-11-3-formal-approval.md` created, and Subphases `11.3.1–11.3.5` execution plan finalized.
