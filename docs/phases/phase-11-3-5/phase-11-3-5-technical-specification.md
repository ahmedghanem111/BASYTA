# BASYTA — Phase 11.3.5 Technical Specification

**Status:** PROPOSED — PLANNING ONLY  
**Date:** 2026-12-26

---

## 1. Workstream A — Monorepo Build Integrity (`@basyta/api#build`)

### Verified Root Cause
1. `apps/api/nest-cli.json` specifies `"deleteOutDir": true`.
2. `apps/api/tsconfig.build.json` does not exist.
3. `apps/api/tsconfig.json` specifies `"include": ["src/**/*.ts", "test/**/*.ts", "prisma/**/*.ts"]`.
4. `apps/api/test/run-android-live-e2e.ts` (lines 24–29) imports `../dist/src/app.module` and 5 other `../dist/src/...` modules.
5. Running `nest build` deletes `apps/api/dist` and compiles `tsconfig.json` (including `test/run-android-live-e2e.ts`), causing `TS2307` on `../dist/src/...`.

### Recommended Minimal Design
1. Add `apps/api/tsconfig.build.json` extending `./tsconfig.json` with `"include": ["src/**/*.ts"]` and `"exclude": ["node_modules", "dist", "test", "**/*spec.ts", "prisma"]` (preserving `tsconfig.json` for IDE/typecheck/tests).
2. Update `apps/api/nest-cli.json` `compilerOptions` to `"tsConfigPath": "tsconfig.build.json"`.
3. Update `apps/api/test/run-android-live-e2e.ts` imports from `../dist/src/...` to `../src/...` (since `tsx` executes TypeScript directly) so `pnpm typecheck` and `tsx` both work without requiring pre-built `dist/` during compilation.

### Android Gradle Wrapper Reproducibility (Correction D)
- **Verified Finding:** `apps/captain-mobile/android/gradle/wrapper/gradle-wrapper.properties` exists and pins `distributionUrl=https\://services.gradle.org/distributions/gradle-8.11.1-bin.zip`, whereas `gradlew`, `gradlew.bat`, and `gradle/wrapper/gradle-wrapper.jar` are missing (`apps/customer-mobile/android/gradlew.bat` is also absent). Current builds depend on a locally installed/cached Gradle `8.11.1` executable.
- **Proposed Solution:** Restore standard `gradlew`, `gradlew.bat`, and `gradle/wrapper/gradle-wrapper.jar` in `apps/captain-mobile/android/` pinned to Gradle `8.11.1` (matching AGP `8.7.3` and Kotlin `2.0.21`), verify the official Gradle distribution SHA-256 checksum, and validate clean-checkout builds via both `gradlew.bat` (Windows) and `./gradlew` (Unix).

---

## 2. Workstream B — React Native Android Native UI Autolinking

### Verified Current State
- `react-native`: `0.76.6` (`com.facebook.react:react-android:0.76.6`, `hermes-android:0.76.6`).
- `react-native-safe-area-context`: `5.11.1`, `react-native-screens`: `4.31.0`.
- AGP `8.7.3`, Kotlin `2.0.21`, Gradle `8.11.1`, `isNewArchEnabled = false`, `isHermesEnabled = true`.
- `apps/captain-mobile/android/settings.gradle` does not load `@react-native/gradle-plugin` or call `ex.autolinkLibrariesFromCommand()`.
- `MainApplication.kt` manually instantiates `listOf(MainReactPackage(), BasytaLocationPackage())` instead of `PackageList(this).packages`.
- `App.tsx` and `RootNavigator.tsx` currently fall back to `<View>` / `<FoundationHomeScreen />` when `RNCSafeAreaProvider` / `RNSScreen` view managers are absent.

### Proposed Autolinking Design
1. Configure React Native Gradle Plugin autolinking in `apps/captain-mobile/android/settings.gradle` and `apps/captain-mobile/android/build.gradle` (using the existing React Native `0.76.6` Gradle plugin in `node_modules/@react-native/gradle-plugin`, without upgrading React Native).
2. Apply `com.facebook.react` in `apps/captain-mobile/android/app/build.gradle` and switch `MainApplication.kt` `getPackages()` to `PackageList(this).packages.apply { add(BasytaLocationPackage()) }`.
3. Verify `react-native-safe-area-context` (`5.11.1`) and `react-native-screens` (`4.31.0`) compatibility with Old Architecture (`isNewArchEnabled = false`) and Hermes (`isHermesEnabled = true`).
4. Remove the temporary `UIManager.getViewManagerConfig(...)` fallback bypasses in `App.tsx` and `RootNavigator.tsx` once native registration is verified, so `<SafeAreaProvider>` and `<NavigationContainer>` / `<Stack.Navigator>` render natively.

---

## 3. Workstream C — Live Network Recovery E2E

### Target Flow & Reproducible Emulator Mechanism
- **Network disconnect:** `adb shell svc wifi disable` + `adb shell svc data disable` (or `adb shell cmd connectivity airplane-mode enable` on API 35, verified reversible via `disable`).
- **Scenario steps:**
  1. Authenticated captain on `Medium_Phone_API_35` with active `RideOrder` (`ACCEPTED`).
  2. Disable emulator network -> inject >= 3 valid GPS fixes via `BasytaLocationService` / `appendPointNative`.
  3. Assert `db.countBufferedPoints(sid) >= 3` and zero false acknowledgments in SQLite.
  4. Restore emulator network (`svc wifi enable` + `svc data enable`) and notify coordinator (`onNetworkReconnected()` / connectivity listener).
  5. Assert JS `NativeCaptainLocationCoordinator` automatically flushes via `fetch()` to `POST /api/v1/tracking/locations/batch`, NestJS ingests all 3 points, `acknowledgeUploadedSequences()` cleans SQLite to `0`, and no duplicate financial/outbox rows exist.
- **Matrix of edge cases to specify & test (Correction C — Deterministic 1800s Boundary):**
  - Temporary offline (`< 1800s`): points buffered in SQLite -> auto-uploaded on reconnect.
  - **Deterministic 1800-second local expiration test:** Production uses `System.currentTimeMillis()` / `Date.now()`; `DurableLocationBuffer` (`nowMs`) and `LocationBufferDatabase.extractBatch` (`nowMs`) already accept explicit `nowMs` parameters, so deterministic unit/instrumentation tests inject `nowMs` (never exposed as a production endpoint or hidden production switch, and never mutating stored `capturedAtMs`):
    - `1799s` age: eligible for upload.
    - `1800s` age (exact boundary, `nowMs - capturedAtMs <= 1800 * 1000`): eligible for upload.
    - `1801s` age: locally expires with `EXPIRED_MAX_AGE` diagnostic; never sent to NestJS; never classified as `REJECTED_PERMANENT`.
    - `> 1800s` large age: locally expires before upload with `EXPIRED_MAX_AGE` diagnostic.
  - Token expiration during offline (`AUTH_PAUSED` -> reauth -> resume).
  - Socket.IO disconnect/reconnect order independence (REST restored before Socket.IO vs Socket.IO restored before REST).
  - Order becoming terminal while offline (`OFFLINE_TERMINAL_PURGE` on reconnect/409).

### Strict E2E Database Isolation & Startup Gate (Correction A)
- **Environment 1 — Shared `basyta_dev` (Host `127.0.0.1:5435`):** Strictly read-only (`BEGIN READ ONLY`) for pre/post 17-record `outbox_events` full snapshot verification. **Never** used for live E2E NestJS startup, `OutboxWorkerService`, migrations, seeds, fixtures, or cleanup.
  - **Full 16-Column Snapshot Verification (`outbox_events`):** Pre-E2E and post-E2E read-only `SELECT` queries compare all 16 verified schema columns (`id`, `event_type`, `aggregate_type`, `aggregate_id`, `sequence`, `payload`, `occurred_at`, `published_at`, `attempts`, `max_attempts`, `next_attempt_at`, `locked_until`, `locked_by`, `last_error`, `status`, `created_at`) for all 17 historical `FAILED` records (`ORDER BY created_at ASC, id ASC`), preserving `NULL` values, exact timestamp precision, numeric values, and canonical JSON `payload`, while also verifying zero historical `FAILED` rows appeared or disappeared.
- **Environment 2 — Isolated Disposable E2E Database (`basyta_e2e` on PostgreSQL 16.4 + PostGIS):** All Phase 11.3.5 live NestJS E2E runs, `OutboxWorkerService`, migrations, fixtures, and cleanup execute exclusively against `basyta_e2e` (never `basyta_dev`, never host port `5432`).
- **Docker Port Mapping (`docker-compose.yml`):** `basyta-postgres` maps host `127.0.0.1:5435` → container `5432`. Therefore, PostgreSQL internally reports `inet_server_port() = 5432` even when the client connects to host port `5435`.
- **Mandatory Startup Safety Gate (Three Distinct Verified Values):** Before starting any E2E API/worker process:
  1. **Application connection target (from resolved `DATABASE_URL`):** Verify host is `127.0.0.1`/`localhost` and client target port is `5435` (abort immediately if host port is `5432` or unparseable/ambiguous).
  2. **PostgreSQL server-reported port (`SELECT inet_server_port()`):** Record server listener port (`5432` inside `basyta-postgres` Docker container); do **not** reject a valid host-port-`5435` connection merely because the container's internal listener is `5432`.
  3. **Actual database name (`SELECT current_database()`):** Verify exact match `current_database() === 'basyta_e2e'` (never `basyta_dev`).
  4. Abort on any unverified or ambiguous target; record all three verified values (without credentials) in the test report.

---

## 4. Workstream D — Live Four-Way Partial Acknowledgment E2E (Corrections A & B)

### Local Expiration vs Backend Rejection Semantics (Correction A)
- **Local Android Buffer (`DurableLocationBuffer` / `LocationBufferDatabase`):**
  - `age <= 1800s` (`1799s`, `1800s`): eligible for upload (`nowMs - capturedAtMs <= 1800 * 1000`), subject to other validation.
  - `age > 1800s` (`1801s`, large expired age): expired locally before upload; `EXPIRED_MAX_AGE` recorded in safe diagnostics; never uploaded and never misclassified as backend `REJECTED_PERMANENT`.
- **Backend Validation (`TrackingIngestionService`):**
  - Only points that reach the backend can receive backend `LocationRejectionCode` (`INVALID_SEQUENCE`, `INVALID_TIMESTAMP`, `POINT_TOO_OLD`, `FUTURE_TIMESTAMP`, `INVALID_COORDINATES`, `ACCURACY_EXCEEDED`, `INVALID_TELEMETRY`), which the client classifies as `REJECTED_PERMANENT`, preserves in SQLite, and records in `RejectionDiagnostic` without coordinates or JWTs.

### Final Selected Four-Way Live Test Strategy (Correction B)
Production `POST /api/v1/tracking/locations/batch` (`TrackingIngestionService`) remains completely untouched.

1. **B1 — `ACCEPTED`:** Submit valid point (`seq=1`) through real JS `fetch()` to real NestJS (`basyta_e2e`) -> verify `200`, `acceptedCount=1`, `location_updates` row created, and `seq=1` removed from SQLite.
2. **B2 — `DUPLICATE_CONFIRMED`:** Resubmit idempotent `seq=1` -> verify NestJS returns `duplicateCount=1`, zero duplicate `location_updates` rows created, and SQLite removes `seq=1` only after duplicate confirmation.
3. **B3 — `REJECTED_PERMANENT` (Final Selected Strategy: Real Backend `INVALID_TELEMETRY` via `speedMps: -1.0`):**
   - Verified 7-stage validation path:
     1. *Native SQLite append (`LocationBufferDatabase.appendPoint`):* Validates `0 < accuracyMeters <= 75.0` and active non-terminal session; accepts `speedMps: -1.0` into `buffered_location_points`.
     2. *JS batch serialization (`BasytaLocationModule.flushPendingPoints` & `NativeCaptainLocationCoordinator`):* Serializes `speedMps: -1` into `points[]`.
     3. *DTO validation (`BatchLocationUploadDto`):* `points` uses `@IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @IsObject({ each: true })` (`Array<Record<string, unknown>>`), so `ValidationPipe` (`whitelist: true, forbidNonWhitelisted: true`) does **not** reject `speedMps: -1` with HTTP `400`.
     4. *Per-point validation (`TrackingIngestionService.validatePoint`):* Rejects `speed < 0` with `{ locationSequence: seqStr, code: 'INVALID_TELEMETRY' }`.
     5. *HTTP response structure:* Returns HTTP `200 OK` with `{ acceptedCount, duplicateCount, rejectedCount: 1, rejectedReasons: [{ locationSequence: "<seq>", code: "INVALID_TELEMETRY" }], ... }` (not a whole-request HTTP `400`).
     6. *Client acknowledgment (`classifyBatchResponse`):* Maps `INVALID_TELEMETRY` to `REJECTED_PERMANENT`.
     7. *SQLite preservation (`NativeCaptainLocationCoordinator`):* Deletes only `deleteConfirmedSequences`; preserves the rejected sequence in SQLite and records `{ trackingSessionId, locationSequence, code: 'INVALID_TELEMETRY', recordedAtMs }` in `RejectionDiagnostic` without coordinates or tokens.
4. **B4 — `UNKNOWN_RESULT` (Critical Proxy Scenario — External Proxy Used Exclusively for `UNKNOWN_RESULT`):**
   - Isolated E2E-only HTTP proxy (lives strictly inside `run-true-js-e2e.ts`, binds to an isolated test port, has zero DB write access, logs no coordinates/tokens, never registered in NestJS or enabled via prod env vars, and shuts down in `finally`; E2E launch config injects test base URL into `MainActivity` only during E2E):
     1. Android JS uploader submits valid point `seq=4` to the E2E proxy.
     2. Proxy forwards to real NestJS `POST /api/v1/tracking/locations/batch` (`basyta_e2e`).
     3. NestJS commits `seq=4` to `location_updates`.
     4. Proxy deliberately returns a malformed HTTP `200` (e.g. mismatched counts) to Android.
     5. Android classifies `seq=4` as `UNKNOWN_RESULT` and **preserves** `seq=4` in SQLite.
     6. On retry, Android resubmits `seq=4` idempotently -> proxy forwards normally -> NestJS confirms `DUPLICATE_CONFIRMED` (no duplicate DB row) -> Android removes `seq=4` from SQLite.

---

## 5. Workstream E — Socket.IO Reconnect, REST Reconciliation & GPS Reliability Hardening (Corrections D & E)

- **Approved Invariants Preserved:** 10s moving / 30s stationary, 75m max accuracy, 1,800s max buffered age, 500-point buffer, 50-point / 65,536-byte batch, 45s `LOCATION_STALE`, 90-day retention, 3s max terminal flush, max 5 concurrent sockets/user, `monitoring:orders:read` vs `monitoring:locations:read` separation.
- **Verified Active Assignment API Contract (Correction D):**
  - Endpoint: `GET /api/v1/captain/orders/active-assignment` (`CaptainOrdersController`, `@UseGuards(JwtAuthGuard, RolesGuard)`, `@Roles(UserRole.CAPTAIN)`).
  - Repository (`ordersRepo.getCaptainActiveAssignment(captainId)`): `prisma.captainActiveAssignment.findUnique({ where: { captainId } })`; no global response-wrapping interceptor exists in `main.ts`.
  - **Active assignment:** `200 OK` JSON `{ "id": "<uuid>", "captainId": "<uuid>", "orderType": "RIDE", "orderId": "<uuid>", "assignedAt": "<iso>" }` (no `status` field on `CaptainActiveAssignment`; `captainOrdersApi.ts` maps `status: raw.status ?? 'ACCEPTED'`).
  - **Authoritatively no active assignment:** `findUnique` returns `null`; NestJS Express (`RouterResponseController` `isNil` handling) sends **`200 OK` with an empty body (`""`)** (not `404`). `apiClient.ts` reads `const text = await response.text(); return (text ? JSON.parse(text) : null) as T;`, so it returns `null` on `200 OK` empty body (and also safely handles `"null"` JSON if ever returned).
  - **Unauthorized / revoked / suspended captain:** `JwtAuthGuard` / `RolesGuard` returns `401 Unauthorized` or `403 Forbidden` (e.g. `{ "code": "UNAUTHORIZED" }`); `apiClient.ts` throws `CAPTAIN_API_ERROR_401` / `CAPTAIN_API_ERROR_403` (never `null`).
  - **Temporary server failure / malformed response:** `5xx` throws `CAPTAIN_API_ERROR_5xx`; network/timeout throws `TypeError`/`AbortError`; invalid JSON throws `SyntaxError` (never `null`).
- **Socket.IO Reconnect & REST Reconciliation State Machine:**
  - **Case 1 — Confirmed active assignment (`200 OK` JSON with `{ orderType, orderId, captainId }`):** Verify `captainId`, `orderType`, `orderId`, and trackable status; maintain/restore single tracking session; join authorized `order:${orderType}:${orderId}` room; never create a duplicate session.
  - **Case 2 — Authoritatively confirmed absence (`200 OK` empty body / `null`):** Stop tracking, apply approved terminal buffer policy, persist terminal immutability, leave order room, and block restart.
  - **Case 3 — Temporary network/server failure (`5xx`, timeout, connection refused, DNS failure, invalid JSON, unknown HTTP status):** **Never** interpret as `NO_ACTIVE_ASSIGNMENT`; preserve active session and SQLite buffer; retry with bounded exponential backoff + jitter; keep Socket.IO reconnection independent of REST availability.
  - **Case 4 — Authentication failure (`401`/`403`, revoked `RefreshSession`, suspended captain):** Pause uploads (`AUTH_PAUSED`), do not upload with stale credentials, disconnect/invalidate unauthorized realtime publication, require valid reauthentication.
  - **Case 5 — Order ownership / assignment mismatch:** Fail closed, do not join order room, do not continue unauthorized tracking, record safe diagnostic, reconcile with backend.
  - **Concurrency & Race Protection:** Use monotonic reconciliation request/session identity and idempotent `triggerTerminalOnce`; ignore stale in-flight REST responses if a newer terminal Socket.IO event or assignment change has already committed; never allow a stale REST response to reactivate a terminal session.
- **Connectivity Recovery Hook:** Wire Android `ConnectivityManager.NetworkCallback` to `NativeCaptainLocationCoordinator.onNetworkReconnected()` so network restoration triggers immediate automatic flush.
