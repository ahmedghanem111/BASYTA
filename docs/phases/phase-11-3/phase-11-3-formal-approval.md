# BASYTA — Phase 11.3: Formal Architecture Approval

**Approval Date:** `2026-12-23`  
**Status:** **APPROVED ARCHITECTURE — IMPLEMENTATION NOT YET STARTED**

---

## 1. Implementation Boundary (Verified Status)

| Layer / Capability | Current Status | Notes |
|---|---|---|
| Phases 02–10.9 (Business Rules, Maps/Zones, Orders/Dispatch, Financial Engine) | **Implemented & Approved** | Includes `CaptainActiveAssignment`, `PlatformSetting`, `AuditLog`, PostGIS |
| Phase 11.1 (`RealtimeGateway`, `WsAuthService`, `ConnectionRegistryService` [in-memory], `RoomAuthorizerService` [`monitoring:orders:read`]) | **Implemented & Approved** | Single-instance registry only |
| Phase 11.2–11.2.7 (Outbox HoL ordering, per-aggregate advisory locks, versioned events, abandonment reconciliation) | **Implemented & Approved** | Must NOT be replaced or weakened; 12 orphaned `FAILED` dev rows untouched |
| **Phase 11.3 (Live GPS Tracking, Location Rooms, `monitoring:locations:read`, Android Foreground Service, Customer/Admin Maps)** | **APPROVED DESIGN — NOT YET IMPLEMENTED** | Awaits separate per-subphase authorization (`11.3.1`–`11.3.5`) |
| **Option B Partitioned `location_updates` + `location_idempotency_keys`** | **Future Scale-Up Design** | Triggered by measurable thresholds (`> 20 GB`, `> 500 pts/s`, cleanup `> 15 min`, P95 `> 200 ms`) |
| **Distributed Redis `ConnectionRegistryService` + `@socket.io/redis-adapter`** | **Approved Architecture / Mandatory Production Gate** | **Blocks multi-instance production deployment** until implemented & tested |

---

## 2. Scope & Approved Decisions (A–K)
All 11 architectural decisions (**A through K**) are **`APPROVED — USER AUTHORIZED`** as of `2026-12-23`:
- **A**: `30 minutes` (`1800s`) max buffered age, enforced independently before idempotency lookup/insert (`POINT_TOO_OLD`).
- **B**: `MOVING` initial state (`10s`); `1.5–2.0 m/s` dead-band; `MOVING → STATIONARY` (`< 1.5 m/s` or `<= 5m` missing speed for 2 valid fixes, `20s` dwell); `STATIONARY → MOVING` (`>= 2.0 m/s` or `> 15m` plausible `<= 45 m/s`, `10s` dwell).
- **C**: Max `50` points/batch, max `64 KB` payload, partial batch acceptance + `UNIQUE` idempotency.
- **D**: `monitoring:locations:read` single-order scoped, audited history in v1; `monitoring:orders:read` kept strictly separate.
- **E**: Socket.IO push + client interpolation + REST snapshot fallback; stale points never treated as live.
- **F**: `admin:locations` (max `1`/socket) & `location:order:*` (max `50`/socket), server-side RBAC, order-scope checks, immediate revocation disconnect; UI filtering is presentation-only.
- **G**: Map provider failure never stops GPS collection/ingestion; degraded map UI shown.
- **H**: Redis Adapter + distributed `ConnectionRegistryService` (atomic 5-conn limit, cross-instance revocation) mandatory before multi-instance production.
- **I**: 90-day retention from `received_at` (`CURRENT_TIMESTAMP - INTERVAL '90 days'`), Option A MVP, Option B future scale-up.
- **J**: Terminal order stops tracking; `3s` max best-effort final flush of pre-terminal points; post-terminal uploads rejected (`409 ORDER_NOT_ACTIVE`); buffer cleared and Android Foreground Service stopped even offline.
- **K**: `LOCATION_STALE = 45s` and `MAX_LOCATION_ACCURACY = 75m` centrally configurable in `platform_settings`; stale never equals offline.

---

## 3. Core Architectural Guarantees
- **Deadlock-Free Termination vs. GPS Upload**: Existing terminal paths (`transitionRideStatus`, `transitionDeliveryStatus`, `cancelOrderAtomically`) lock parent order `FOR UPDATE` → delete `CaptainActiveAssignment`. `TrackingIngestionService` locks parent order `FOR SHARE` → verifies active status + `CaptainActiveAssignment`. Future order-level expiration jobs must follow the same lock order.
- **3-Tier Eligibility**: Historical persistence (`location_updates`), conditional projection (`captain_current_locations` keyed by `(captainId, orderType, orderId, trackingSessionId, locationSequence)`), and live broadcast (`captain.location_updated` only for newest fresh point).
- **Separate Realtime Transport**: GPS points do NOT pass through `outbox_events`. Ephemeral Socket.IO events use dedicated `location:order:*` and `admin:locations` rooms.

---

## 4. Explicit Production Deployment Gates
1. **Multi-Instance Gate (`Decision H`)**: Production deployment with `>= 2` API instances is **BLOCKED** until `@socket.io/redis-adapter` + Redis-backed `ConnectionRegistryService` are implemented and verified.
2. **Google Maps Gate**: Billing enabled, API keys restricted (Android package/SHA-1 & Admin HTTP referrer), quotas and budget alerts active.
3. **SMS Gate**: SMS remains deferred; Push + In-App only.
4. **Data Safety Gate**: Existing Phase 11.2 Outbox and 12 orphaned `FAILED` dev rows remain untouched.
