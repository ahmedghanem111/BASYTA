# BASYTA — Staging Deployment & Operations Runbook

## 1. Prerequisites (Owner-Provided Before Deployment)
- Cloud / VPS host with Docker & Docker Compose, inbound ports `80` and `443` open.
- Public staging FQDN (e.g. `staging-api.<domain>`) with valid CA-signed TLS cert (`fullchain.pem`, `privkey.pem`).
- Secret values for `.env.staging` (based on `.env.staging.example`) targeting `basyta_staging` only.
- Least-privilege PostgreSQL runtime role (non-superuser) for `DATABASE_URL`.

## 2. Database Migration Gate (Staging Only)
1. Verify `DATABASE_URL` points to the staging host and database `basyta_staging` (never `basyta_dev` or production).
2. Capture a pre-migration `pg_dump` snapshot of `basyta_staging`.
3. Run `prisma migrate deploy` against `basyta_staging`.

## 3. Health, Readiness & Backup Verification
- Liveness: `GET https://<staging-domain>/api/v1/health/live` → `200`
- Readiness: `GET https://<staging-domain>/api/v1/health/ready` → `200`
- Socket.IO WSS: `wss://<staging-domain>/realtime` WebSocket upgrade → `101 Switching Protocols`
- Backup Drill: Restore `basyta_staging` dump into an isolated temporary DB and verify schema/seed counts before physical field testing.

## 4. Rollback
- Scale down or stop `basyta-staging-api` / `basyta-staging-proxy`, disable DNS route if needed, and restore `basyta_staging` from pre-deploy snapshot.
