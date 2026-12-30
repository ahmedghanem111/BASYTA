# BASYTA — Phase 11.3.5 Overview
## Realtime System Final Hardening & Operational Acceptance

**Status:** PLANNING — NOT AUTHORIZED FOR IMPLEMENTATION  
**Date:** 2026-12-26  
**Previous Accepted Phase:** Phase 11.3.4.7 — True JavaScript Runtime E2E & Socket.IO Terminal Lifecycle

---

## 1. Purpose

Phase 11.3.5 brings BASYTA's realtime GPS tracking and order-lifecycle system from functional end-to-end verification (Phase 11.3.4.7) to **operational acceptance** by resolving the remaining build, native UI autolinking, live network/partial-ack E2E, and security/reliability hardening gaps — while cleanly separating multi-instance and external-provider production dependencies.

## 2. Verified Current Baseline (from Read-Only Audit & Phase 11.3.4.7)

- **VERIFIED — Core JS/Native/Backend Integration:**
  - `PointBuffered` → `NativeEventEmitter` → `NativeCaptainLocationCoordinator` → JS `fetch()` → `POST /api/v1/tracking/locations/batch` → `TrackingIngestionService` → `acknowledgeUploadedSequences()` verified live on `Medium_Phone_API_35` (`trueJsRuntimeAndSocketIoTerminalE2E`, `OK (1 test)` in `16.844s`).
  - `OutboxWorkerService` → `RealtimeOutboxPublisher` → Socket.IO `/realtime` → `CaptainRealtimeClient` → `CaptainOrderLifecycleController.handleRealtimeTerminalEvent()` → `onOrderTerminal()` → `BasytaLocationService` shutdown verified live with zero Kotlin `HttpURLConnection` uploads or direct `stopTerminal()` calls.
  - Monorepo `pnpm typecheck` (12/12) and `pnpm lint` pass; `@basyta/captain-mobile` Vitest (14/14), `testReleaseUnitTest`, `assembleDebug`, `assembleDebugAndroidTest`, `lintVital*Release`, and `assembleRelease` (debug signing) pass.
- **VERIFIED — Remaining Gaps:**
  1. `pnpm build` fails at `@basyta/api#build` because `apps/api/nest-cli.json` sets `"deleteOutDir": true`, `apps/api/tsconfig.build.json` is missing, `apps/api/tsconfig.json` includes `test/**/*.ts`, and `apps/api/test/run-android-live-e2e.ts` imports from `../dist/src/...`.
  2. `apps/captain-mobile/android/settings.gradle` and `MainApplication.kt` do not use React Native Gradle Plugin autolinking (`PackageList`), leaving `react-native-safe-area-context` (`5.11.1`) and `react-native-screens` (`4.31.0`) unlinked and guarded by `UIManager.getViewManagerConfig(...)` fallbacks in `App.tsx` and `RootNavigator.tsx`.
  3. **Android Gradle Wrapper Reproducibility:** `apps/captain-mobile/android/gradle/wrapper/gradle-wrapper.properties` exists and pins `gradle-8.11.1-bin.zip`, but `gradlew`, `gradlew.bat`, and `gradle/wrapper/gradle-wrapper.jar` are missing, causing builds to depend on a locally cached/global Gradle binary.
  4. Live emulator network disconnect/reconnect (including REST reconciliation after Socket.IO reconnect) and live emulator 4-way partial acknowledgment (including real backend commit + malformed 200 -> `UNKNOWN_RESULT` -> `DUPLICATE_CONFIRMED` reconciliation) have not yet been executed on the emulator.
  5. Physical Android device validation, production release keystore, least-privilege PostgreSQL runtime role, Redis Adapter + distributed `ConnectionRegistryService`, SMS/Storage providers, `captain_debt_threshold`, and direct captain cancellation-fee collection remain pending.

## 3. Scope Boundaries

### Included in Phase 11.3.5
- **11.3.5.1:** Monorepo Build Integrity (`@basyta/api#build` fix) & Android Gradle Wrapper Restoration (`gradlew` / `gradlew.bat` / `gradle-wrapper.jar` pinned to `8.11.1`).
- **11.3.5.2:** React Native Android Native UI Autolinking (`react-native-safe-area-context`, `react-native-screens`).
- **11.3.5.3:** Live Network Recovery E2E on `Medium_Phone_API_35` (preserving 1800s local `EXPIRED_MAX_AGE` vs backend `POINT_TOO_OLD` semantics).
- **11.3.5.4:** Live Four-Way Partial Acknowledgment E2E on `Medium_Phone_API_35` (`ACCEPTED`, `DUPLICATE_CONFIRMED`, `REJECTED_PERMANENT`, `UNKNOWN_RESULT` via isolated E2E proxy).
- **11.3.5.5:** Socket.IO Reconnect REST Reconciliation State Machine & GPS Reliability Hardening.
- **11.3.5.6:** Security, Lifecycle & Physical Device Validation Readiness.
- **11.3.5.7:** Operational Acceptance & Final Verification (including full 17-record immutable `outbox_events` snapshot verification).

### Explicitly Excluded from Phase 11.3.5 (Tracked Separately)
- Redis Adapter and distributed `ConnectionRegistryService` (multi-instance production dependency).
- Production SMS provider and Storage provider selection/integration.
- Production release keystore creation and CI secret provisioning.
- Dedicated least-privilege PostgreSQL runtime role provisioning in production.
- `captain_debt_threshold` production value and direct cancellation-fee collection policy.
- Any E2E execution, NestJS startup, Outbox worker startup, migrations, seeds, or test cleanup against shared `basyta_dev` (all live E2E must target a separate disposable isolated E2E database `basyta_e2e` via host port `5435` -> Docker container `5432`, never host port `5432`).
- Modifying, replaying, retrying, or deleting the 17 historical `FAILED` records in `outbox_events`.
- Starting Phase 12 or any UI feature expansion beyond operational acceptance.
