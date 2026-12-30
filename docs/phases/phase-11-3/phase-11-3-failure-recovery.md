# BASYTA — Phase 11.3: Failure & Recovery Scenarios

**Status:** Documentation & Planning Only (Implementation NOT Started)

---

| Scenario | Detection | Recovery Behavior |
|---|---|---|
| **Socket Disconnect** | Socket.IO `disconnect` event | Captain continues native Foreground Service + SQLite buffer; Customer/Admin reconnect, rejoin `location:order:*` / `admin:locations`, and fetch REST location snapshot. |
| **API Unavailable** | HTTP 5xx / network timeout | Captain retains points in SQLite buffer (up to 500) and retries with exponential backoff; Customer shows `LOCATION_STALE` after 45s. |
| **GPS Unavailable / Disabled** | Android `onLocationAvailability(false)` | Emit `captain.location_unavailable`; UI prompts captain to enable GPS; customer sees unavailability notice (NOT "captain offline"). |
| **Low Accuracy (`> 75m`)** | Client & server accuracy filter | Discard point for live broadcast & `captain_current_locations`; if no `<= 75m` point arrives for 45s, `LOCATION_STALE` triggers. |
| **Stale Location (`> 45s`)** | `TrackingStalenessService` sweep | Update `freshness_status = STALE`, emit `captain.location_stale` to authorized rooms; recovers automatically via `captain.location_recovered` when fresh point arrives. |
| **Buffer Overflow (`> 500` pts)** | SQLite count check | FIFO eviction of oldest buffered points; newest points preserved; eviction count logged. |
| **Duplicate Batch / Point** | `UNIQUE (captain_id, order_type, order_id, tracking_session_id, location_sequence)` | `ON CONFLICT DO NOTHING`; returns `duplicateCount` cleanly (`200 OK`). |
| **Out-of-Order Points** | `locationSequence <= last_location_sequence` or `capturedAt < current.capturedAt` or old `trackingSessionId` | Persist valid historical point (if within max age & active order) without overwriting `captain_current_locations` or broadcasting live. |
| **Captain Switching / Terminal Order** | Parent order row locked (`FOR UPDATE` in termination vs `FOR SHARE` in GPS ingestion) & `CaptainActiveAssignment` deleted | In-flight upload either finishes before termination commits or blocks on `FOR SHARE`, sees terminal status, rolls back, and returns `409 ORDER_NOT_ACTIVE`. Android stops capturing, attempts 3s final flush, clears buffer, and stops Foreground Service. |
| **Captain Suspension / Logout** | Admin suspension / `RefreshSession` revocation | Phase 11.1 `ConnectionRegistryService.disconnectUser` / `disconnectSession` immediately disconnects sockets; HTTP endpoints return `401`/`403`. |
| **Admin Permission Revocation** | `monitoring:locations:read` removed | JWT/permission check on next REST call or socket event rejects (`403`); active monitoring sockets disconnected on session invalidation. |
| **API Server Restart** | Health check / socket reconnect | `captain_current_locations` in PostgreSQL preserves latest location & freshness; clients reconnect and fetch REST snapshot. |
| **Multiple API Instances / Redis Failure** | Redis adapter connection error | **Critical Design Note**: Without Redis adapter, cross-instance Socket.IO broadcasts fail. If Redis fails temporarily, REST batch ingestion + `GET .../location` snapshot polling acts as fallback (Decision H). |
