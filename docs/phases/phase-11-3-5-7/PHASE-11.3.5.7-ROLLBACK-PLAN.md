# BASYTA — Phase 11.3.5.7: Rollback Plan

**Status:** PLANNING ONLY — EXECUTION NOT AUTHORIZED  
**Date:** 2026-12-27

---

## 1. Objective & Scope

Ensure every change in Phase 11.3.5.7 (Gradle/signing/network-security config, staging deployment, migrations, and APK distribution) can be safely reverted without affecting `basyta_dev`, `basyta_e2e`, or production.

**Out of Scope:** Rolling back `basyta_dev` or `basyta_e2e` (neither is modified by staging workstreams).

## 2. Rollback Procedures by Workstream

| Workstream | Trigger | Rollback Procedure | Verification After Rollback |
|---|---|---|---|
| **A — Release Build / Android Config** | Release build/lint/unit-test failure or regression in debug/E2E tracking | Revert `build.gradle`, `AndroidManifest.xml`, `network_security_config.xml`, or `env.ts` edits to the approved `6c.4.1` commit; re-run `testDebugUnitTest` (`20/20`) and `pnpm test`. | `20/20` Android JVM tests & `52/52` Captain mobile tests pass. |
| **B — Staging Deployment** | Staging API crash, TLS/WSS failure, or broken migration on `basyta_staging` | Stop staging API container (`docker compose down` / scale to `0`), remove/disable staging reverse-proxy route, and restore `basyta_staging` from pre-deploy snapshot. | Staging FQDN returns `503`/closed; `basyta_dev` & `basyta_e2e` untouched. |
| **C / D / E — Physical APK Field Tests** | Blocking defect on physical devices | `adb -s <serial> shell am force-stop com.basyta.captain`; reinstall last known good `6c.4.1` `app-debug.apk`; delete only test fixtures in `basyta_staging`. | Devices clean; `basyta_dev` `17×16` snapshot `DIFF=0`; `basyta_e2e` `18` outbox rows intact. |
| **Database Safety Gate** | Any accidental write or target mismatch | **STOP immediately**; never execute `TRUNCATE`/`DELETE` on `basyta_dev`; verify `PRE_ROWS=17 POST_ROWS=17 SNAPSHOT_DIFF_COUNT=0`. | `basyta_dev` & `basyta_e2e` integrity confirmed. |
