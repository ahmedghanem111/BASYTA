# BASYTA — Phase 11.3.5 Testing & Acceptance Criteria

**Status:** PROPOSED — PLANNING ONLY  
**Date:** 2026-12-26

---

## 1. Automated & Live Acceptance Matrix

| Workstream | Gate / Test | Required Evidence |
|---|---|---|
| **11.3.5.1 Build & Wrapper** | `pnpm typecheck`, `pnpm lint`, `pnpm build`, `gradlew.bat` / `./gradlew` | 0 errors across all 10 workspace packages; `dist/src/main.js` exists; no test files in `dist/`; clean-checkout Android build succeeds via pinned `8.11.1` wrapper on Windows & Unix |
| **11.3.5.2 Autolinking** | `PackageList`, `SafeAreaProvider`, `NavigationContainer` | Zero `UIManager` fallback bypasses; `assembleDebug`, `assembleRelease`, `lintVitalRelease` pass; live launch renders `RootNavigator` cleanly |
| **11.3.5.3 Network Recovery** | Live emulator disconnect/reconnect E2E + deterministic 1800s tests | >= 3 points (`< 1800s`) buffered offline in SQLite -> network restored -> JS `fetch()` auto-uploads to `basyta_e2e` -> SQLite count = `0`, `location_updates` = 3, no duplicate outbox/financial rows; `1799s` & `1800s` eligible; `1801s` & `> 1800s` expire locally as `EXPIRED_MAX_AGE` |
| **11.3.5.4 Partial Ack** | Live emulator 4-way batch E2E + isolated proxy | `ACCEPTED` & `DUPLICATE_CONFIRMED` deleted; `REJECTED_PERMANENT` (real backend per-point `INVALID_TELEMETRY` via `speedMps: -1.0`, HTTP `200`) preserved; `UNKNOWN_RESULT` (real NestJS commit + proxy malformed 200) preserved then reconciled on retry via `DUPLICATE_CONFIRMED` & deleted; diagnostics free of coordinates/tokens |
| **11.3.5.5 Reconnect & Reliability** | Vitest + `apps/api` realtime e2e | All 5 reconnect cases (`GET /api/v1/captain/orders/active-assignment` `200` JSON row, `200` empty body, `5xx`/timeout/invalid JSON, `401`/`403`, mismatch) & 6 race scenarios tested; `5xx`/timeout/invalid JSON never treated as `NO_ACTIVE_ASSIGNMENT`; confirmed `200` empty body stops tracking; stale REST never revives terminal session |
| **11.3.5.6 Security** | `WsAuthService`, `RoomAuthorizerService`, `ConnectionRegistryService` | Max 5 connections/user, `monitoring:orders:read` != `monitoring:locations:read`, token revocation disconnects sockets |
| **11.3.5.7 Final Gate** | Full suite + `basyta_e2e` cleanup + 17-row `basyta_dev` 16-column snapshot audit | Isolated `basyta_e2e` database contains no remaining test-owned records after cleanup; pre/post read-only `SELECT` full 16-column snapshots (`id`, `event_type`, `aggregate_type`, `aggregate_id`, `sequence`, `payload`, `occurred_at`, `published_at`, `attempts`, `max_attempts`, `next_attempt_at`, `locked_until`, `locked_by`, `last_error`, `status`, `created_at`) of all 17 `FAILED` rows on `basyta_dev` (`5435`) are 100% identical (preserving `NULL`s, exact timestamps, numerics, and exact 17-ID set equality); port `5432` untouched |

---

## 2. Physical Android Device Validation Checklist (Workstream G)

*Status: **NOT VERIFIED** — Pending physical device execution.*

Minimum coverage: >= 2 physical Android devices (Android 10–15, e.g. Pixel/Samsung/Xiaomi) with OEM battery optimization tested.

- [ ] Supported Android versions (API 26–35) install and launch release/debug APK cleanly.
- [ ] Foreground Service persistent notification displays in Arabic (RTL) and English (LTR).
- [ ] Background location (`ACCESS_BACKGROUND_LOCATION`) continues at 10s/30s with screen locked and app backgrounded for >= 15 minutes.
- [ ] OEM battery optimization (Doze / App Standby / vendor background killer) tested and documented.
- [ ] Process termination (`Force Stop` / swipe from recents) & device reboot (`BOOT_COMPLETED`) recover active order only after backend revalidation.
- [ ] GPS provider toggle off/on transitions `PAUSED_PROVIDER` ↔ `ACTIVE`.
- [ ] Fine → Coarse permission downgrade transitions `PAUSED_PERMISSION` (`APPROXIMATE_ONLY`); revocation stops collection.
- [ ] `POST_NOTIFICATIONS` denial does not crash Foreground Service.
- [ ] Wi-Fi ↔ Cellular handoff and airplane-mode recovery flush buffered SQLite points without loss.
- [ ] Order completed/cancelled while offline purges pending points safely and blocks session restart.

---

## 3. Production Release Signing Plan (Section 11)

*Status: **PROPOSED** — Do not create keystore or alter signing during planning.*

1. **Keystore Generation:** Generate dedicated upload/release PKCS12/JKS keystore offline using `keytool` (never committed to Git).
2. **Secret Management:** Store keystore base64 + `BASYTA_UPLOAD_STORE_PASSWORD`, `BASYTA_UPLOAD_KEY_ALIAS`, `BASYTA_UPLOAD_KEY_PASSWORD` in CI secret vault; read via `System.getenv(...)` in `app/build.gradle` `signingConfigs.release`.
3. **Debug/Release Separation:** Keep `signingConfigs.debug` strictly for `debug` buildType; fail `assembleRelease` if release signing env vars are absent in CI.
4. **Backup & Verification:** Store encrypted offline backup of keystore; verify release APK/AAB with `apksigner verify --verbose` / `jarsigner -verify`.
