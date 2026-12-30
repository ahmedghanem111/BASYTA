# Infrastructure & Environments Architecture

**Project:** بسيطة / BASYTA  
**Phase:** Phase 05 – System Architecture & Technology Selection  
**Note:** Conceptual infrastructure specification only (no provisioning or setup in Phase 05).

---

## 1. Environments

| Environment | Purpose | Key Characteristics |
|---|---|---|
| **Local Development** | Developer machine | Docker Compose (PostgreSQL + PostGIS + Redis for rate-limit/cache + MinIO for local S3 mock); Mock `SmsProvider` & `PushProvider` logging OTPs locally. |
| **Testing (CI)** | Automated unit, integration, API E2E | Ephemeral PostgreSQL + PostGIS container per CI run; deterministic seed data; zero external paid API calls. |
| **Staging** | Pre-production QA & physical Android APK testing | Mirrors Production topology over HTTPS; real FCM & test SMS/Maps keys with strict quotas; pre-release smoke & security checks. |
| **Production** | Live village(s) operations | **Docker** containerized runtime + **Managed PostgreSQL (+ PostGIS)** preferred baseline (`OD-026` — final cloud vendor selected after cost/availability/backup comparison), HTTPS reverse proxy, **S3-compatible** private object storage (`OD-025` — final vendor selected after cost comparison). |

---

## 2. Deployment & CI/CD Architecture

- **Backend + Admin Web:** Containerized via Docker (`apps/backend` Node.js/NestJS image; `apps/admin-web` static build served via CDN/Nginx with SPA fallback).
- **Android Apps (`CHG-002`):** Built via Gradle / EAS or GitHub Actions into signed `.aab` (Play Store) and `.apk` (Staging/Pilot distribution), targeting Android `8.0` (`API 26+`).
- **CI/CD Pipeline:**
  1. PR Check: Lint + Typecheck + Unit/Integration tests + Prisma schema validation + Security dependency audit.
  2. Staging Deploy: Build Docker images, run DB migrations safely, deploy to Staging, run API E2E & Playwright smoke tests.
  3. Production Deploy: Manual approval gate, automated pre-deploy DB snapshot, zero-downtime rolling/blue-green restart.

---

## 3. Backups, Monitoring & Logging

- **Database Backups (`§7.3`, `§17`):**
  - Daily automated full snapshots + continuous WAL archiving (Point-in-Time Recovery) stored encrypted off-instance.
  - **Restore Testing:** Scheduled monthly restore verification to an isolated test DB to confirm RPO/RTO integrity.
- **Monitoring & Logging:**
  - Structured JSON logs (`requestId`, `userId`, `orderId`, latency, error codes—never logging OTPs, passwords, or full PII).
  - Error tracking & APM (e.g., Sentry / OpenTelemetry) + Uptime healthchecks (`/health/live`, `/health/ready` checking DB & Redis).
  - Google Cloud Budget Alerts & per-SKU quota monitoring (`OD-009`).

---

## 4. Environment Variables Catalog (Names & Purpose Only — Zero Secrets)

| Variable | Component | Purpose |
|---|---|---|
| `NODE_ENV` | Backend | `development` \| `test` \| `staging` \| `production` |
| `PORT` | Backend | HTTP/Socket.IO listening port |
| `DATABASE_URL` | Backend | PostgreSQL + PostGIS connection string |
| `REDIS_URL` | Backend | Redis connection for rate limiting & Socket.IO adapter |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` | Backend | Token signing secrets |
| `OTP_HMAC_SECRET_CURRENT` / `OTP_HMAC_SECRET_PREVIOUS` | Backend | External HMAC-SHA256 keys for 4-digit OTPs & zero-downtime key rotation |
| `GOOGLE_MAPS_SERVER_KEY` | Backend | Server-side Maps/Geocoding operations (`OD-009`) |
| `GOOGLE_MAPS_ANDROID_KEY` | Mobile | Restricted Android Maps SDK key |
| `GOOGLE_MAPS_WEB_KEY` | Admin Web | HTTP-referrer-restricted Maps JS key |
| `SMS_PROVIDER_NAME` / `SMS_PROVIDER_API_KEY` | Backend | Pluggable `SmsProvider` credentials (`OD-011`) |
| `FCM_CREDENTIALS_JSON` | Backend | Firebase Cloud Messaging service account |
| `STORAGE_ENDPOINT` / `STORAGE_BUCKET` / `STORAGE_ACCESS_KEY` / `STORAGE_SECRET_KEY` | Backend | Private S3-compatible object storage (`OD-025`) |
| `SENTRY_DSN` | Backend / Admin / Mobile | Error & performance monitoring |
