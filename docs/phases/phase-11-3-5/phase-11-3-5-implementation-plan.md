# BASYTA — Phase 11.3.5 Implementation Plan

**Status:** PROPOSED — NOT AUTHORIZED FOR IMPLEMENTATION  
**Date:** 2026-12-26

---

## Subphase Sequence & Dependencies

```
11.3.5.1 (Monorepo Build Integrity)
   └──► 11.3.5.2 (Native UI Autolinking)
           ├──► 11.3.5.3 (Live Network Recovery E2E)
           ├──► 11.3.5.4 (Live Partial Acknowledgment E2E)
           └──► 11.3.5.5 (Socket.IO & GPS Reliability Hardening)
                   └──► 11.3.5.6 (Security & Lifecycle Acceptance + Physical Device Checklist)
                           └──► 11.3.5.7 (Operational Acceptance & Final Verification)
```

---

## Subphase 11.3.5.1 — Monorepo Build Integrity & Gradle Wrapper Restoration
- **Objective:** Fix `@basyta/api#build` so `pnpm build` passes across all 10 workspace packages, and restore reproducible Android Gradle Wrapper files (`8.11.1`) so clean-checkout builds do not depend on a global Gradle binary.
- **Scope:** `apps/api/tsconfig.build.json` (new), `apps/api/nest-cli.json`, `apps/api/test/run-android-live-e2e.ts`, `apps/captain-mobile/android/gradlew`, `apps/captain-mobile/android/gradlew.bat`, `apps/captain-mobile/android/gradle/wrapper/gradle-wrapper.jar` (matching `gradle-wrapper.properties` `8.11.1`).
- **Dependencies:** None.
- **Implementation Steps:**
  1. Create `apps/api/tsconfig.build.json` extending `./tsconfig.json` with `"include": ["src/**/*.ts"]` and `"exclude": ["node_modules", "dist", "test", "**/*spec.ts", "prisma"]`.
  2. Set `"compilerOptions": { "deleteOutDir": true, "tsConfigPath": "tsconfig.build.json" }` in `apps/api/nest-cli.json`.
  3. Update `apps/api/test/run-android-live-e2e.ts` imports from `../dist/src/...` to `../src/...`.
  4. Restore standard Gradle Wrapper (`gradlew`, `gradlew.bat`, `gradle/wrapper/gradle-wrapper.jar`) pinned to `gradle-8.11.1-bin.zip`, verifying the official Gradle distribution SHA-256 checksum.
- **Tests:** `pnpm typecheck`, `pnpm lint`, `pnpm build`, `pnpm --filter @basyta/api test`, and clean-checkout Android build via `gradlew.bat` (Windows) and `./gradlew` (Unix).
- **Security:** Excludes test files from production `dist/` artifacts.
- **Rollback:** Revert the 3 files; no DB impact.
- **Risks:** Low — verify `apps/api/package.json` `"start:prod": "node dist/src/main"` still resolves `dist/src/main.js` (check `rootDir` in `@basyta/tsconfig/nestjs.json`).
- **Exclusions:** Do not alter `OutboxWorkerService` or financial modules.

## Subphase 11.3.5.2 — React Native Native UI Autolinking
- **Objective:** Enable proper React Native Android autolinking for `react-native-safe-area-context` (`5.11.1`) and `react-native-screens` (`4.31.0`) and remove `UIManager` fallback bypasses.
- **Scope:** `apps/captain-mobile/android/settings.gradle`, `build.gradle`, `app/build.gradle`, `MainApplication.kt`, `src/App.tsx`, `src/navigation/RootNavigator.tsx`.
- **Dependencies:** 11.3.5.1.
- **Implementation Steps:**
  1. Configure `@react-native/gradle-plugin` in `settings.gradle` and `build.gradle` matching React Native `0.76.6`.
  2. Apply `com.facebook.react` in `app/build.gradle` and update `MainApplication.kt` to use `PackageList(this).packages` + `BasytaLocationPackage()`.
  3. Remove `UIManager.getViewManagerConfig(...)` fallback bypasses in `App.tsx` and `RootNavigator.tsx`.
- **Tests:** `pnpm --filter @basyta/captain-mobile test`, `testReleaseUnitTest`, `assembleDebug`, `assembleRelease`, `lintVitalRelease`, and live emulator launch verifying `SafeAreaProvider` + `NavigationContainer` render without Hermes errors.
- **Security:** No new permissions; preserves `allowBackup="false"`.
- **Rollback:** Revert Gradle/Kotlin/`App.tsx`/`RootNavigator.tsx` changes.
- **Risks:** Medium — `react-native-screens` `4.31.0` or `safe-area-context` `5.11.1` may require Kotlin/AGP alignment check with `isNewArchEnabled = false`.
- **Exclusions:** No React Native major version upgrade; no `customer-mobile` changes unless separately authorized.

## Subphase 11.3.5.3 — Live Network Recovery E2E
- **Objective:** Prove live emulator network disconnect -> durable SQLite buffering -> reconnect -> automatic JS `fetch()` upload & cleanup against isolated `basyta_e2e`, plus deterministic 1,800-second local expiration (`1799s`, `1800s`, `1801s`).
- **Scope:** `apps/captain-mobile/src/tracking/nativeCoordinator.ts`, `BasytaLocationServiceInstrumentedTest.kt`, `apps/captain-mobile/scripts/run-true-js-e2e.ts`.
- **Dependencies:** 11.3.5.2.
- **Implementation Steps:**
  1. Enforce the E2E database isolation startup gate (client target host port `5435` from `DATABASE_URL`, never host port `5432`; record `inet_server_port()` `5432` Docker container listener; assert `current_database() === 'basyta_e2e'`, never `basyta_dev`).
  2. Add connectivity-restored hook (`ConnectivityManager` / `onNetworkReconnected()`) to trigger automatic flush when network returns.
  3. Add live emulator test toggling `svc wifi`/`svc data`, buffering >= 3 points, restoring network, and verifying `POST /api/v1/tracking/locations/batch` + SQLite cleanup to `0`.
  4. Execute deterministic `nowMs` clock-injected tests for `1799s` (eligible), `1800s` (eligible), `1801s` (`EXPIRED_MAX_AGE`), and large expired age (`> 1800s`).
- **Tests:** Vitest + `run-true-js-e2e.ts` on `Medium_Phone_API_35` against `basyta_e2e`.
- **Security:** No coordinates or tokens in logs; test clock restricted to test execution.
- **Rollback:** Revert test/hook additions.
- **Risks:** Emulator `svc wifi`/`svc data` timing flakiness — mitigate with deterministic `waitUntil` polling.
- **Exclusions:** No `HttpURLConnection` batch upload; no connection to shared `basyta_dev`.

## Subphase 11.3.5.4 — Live Four-Way Partial Acknowledgment E2E
- **Objective:** Prove live emulator handling of `ACCEPTED`, `DUPLICATE_CONFIRMED`, `REJECTED_PERMANENT` (real backend `INVALID_TELEMETRY`), and `UNKNOWN_RESULT` (real backend commit -> malformed HTTP 200 -> `UNKNOWN_RESULT` preserved -> idempotent retry -> `DUPLICATE_CONFIRMED` -> SQLite removal) against isolated `basyta_e2e`.
- **Scope:** `apps/captain-mobile/scripts/run-true-js-e2e.ts`, `BasytaLocationServiceInstrumentedTest.kt`, E2E test-only launch config for isolated proxy URL (never in production builds).
- **Dependencies:** 11.3.5.2.
- **Implementation Steps:**
  1. Start an isolated HTTP test proxy strictly inside `run-true-js-e2e.ts` (zero DB write access, isolated test port, no production NestJS route or prod env switch, shuts down in `finally`), forwarding to NestJS connected to `basyta_e2e`.
  2. Exercise `ACCEPTED` (real NestJS commit + SQLite delete), `DUPLICATE_CONFIRMED` (idempotent resubmit + SQLite delete), `REJECTED_PERMANENT` (real NestJS per-point `INVALID_TELEMETRY` via `speedMps: -1.0` -> HTTP `200` `rejectedReasons` -> SQLite preserve + safe diagnostic), and `UNKNOWN_RESULT` (real NestJS commit + proxy malformed 200 -> SQLite preserve -> retry -> NestJS `DUPLICATE_CONFIRMED` -> SQLite delete).
- **Tests:** Vitest + live emulator test with per-sequence SQLite & `location_updates` verification in `basyta_e2e`.
- **Security:** Proxy isolated to E2E runner; logs no coordinates or credentials; production validation untouched.
- **Rollback:** Remove E2E proxy fixture test.
- **Risks:** Low.
- **Exclusions:** No weakening of `TrackingIngestionService` validation; no production test routes; no writes to `basyta_dev`.

## Subphase 11.3.5.5 — Socket.IO Reconnect Reconciliation & GPS Reliability Hardening
- **Objective:** Implement the 5-case Socket.IO reconnect REST reconciliation state machine (active, confirmed-none, transient failure, auth failure, ownership mismatch) with race protection, and verify all Phase 11 GPS/realtime invariants.
- **Scope:** `apps/captain-mobile/src/realtime/captainRealtimeClient.ts`, `trackingRuntime.ts`, `captainOrderLifecycle.ts`, `apps/captain-mobile/src/lib/apiClient.ts`.
- **Dependencies:** 11.3.5.3, 11.3.5.4.
- **Implementation Steps:**
  1. On Socket.IO `connect` reconnect, run `reconcileActiveAssignmentOnReconnect()` distinguishing: (a) active assignment, (b) confirmed `null` -> terminal shutdown, (c) temporary 5xx/timeout/network error -> preserve session & retry with bounded exponential backoff + jitter, (d) `401`/revoked -> `AUTH_PAUSED`, (e) mismatch -> fail closed.
  2. Guard against stale REST responses racing with newer Socket.IO terminal events using monotonic request/session identity and idempotent `triggerTerminalOnce`.
  3. Add Vitest tests covering all 5 cases and all 6 race-condition scenarios.
- **Tests:** Vitest + `apps/api` realtime e2e suites.
- **Security:** Preserves `RoomAuthorizerService` and `WsAuthService` checks.
- **Rollback:** Revert reconnect reconciliation hook.
- **Risks:** Medium — ensure 5xx/timeout never triggers `onOrderTerminal()`.
- **Exclusions:** No Redis Adapter implementation in this subphase.

## Subphase 11.3.5.6 — Security, Lifecycle & Physical Device Validation Readiness
- **Objective:** Execute full security/lifecycle verification across API + Captain app and prepare physical Android device test package.
- **Scope:** `apps/api` security/realtime tests, `apps/captain-mobile` Vitest + instrumentation tests, physical device checklist execution (when device is connected).
- **Dependencies:** 11.3.5.5.
- **Exclusions:** Do not claim physical device pass without actual device execution evidence.

## Subphase 11.3.5.7 — Operational Acceptance & Final Verification
- **Objective:** Run all monorepo, backend, Vitest, Android instrumentation, and release lint/build gates via the restored Gradle Wrapper against isolated `basyta_e2e`; verify `basyta_e2e` contains no remaining test-owned records after cleanup; verify full 17-record immutable `outbox_events` snapshot preservation on shared `basyta_dev` (`5435`, read-only) and port `5432` isolation; issue final operational acceptance report.
- **Worker & Outbox Safety:** Never start NestJS or background workers against shared `basyta_dev`; capture full pre/post read-only `SELECT` snapshots across all 16 verified `outbox_events` columns (`id`, `event_type`, `aggregate_type`, `aggregate_id`, `sequence`, `payload`, `occurred_at`, `published_at`, `attempts`, `max_attempts`, `next_attempt_at`, `locked_until`, `locked_by`, `last_error`, `status`, `created_at`) for all 17 historical `FAILED` rows on `basyta_dev`, comparing every column value (including `NULL`s, exact timestamps, numerics, and `payload`) and confirming exact 17-ID set equality.
- **Dependencies:** 11.3.5.1–11.3.5.6.
