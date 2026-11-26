# Enterprise ERP — Deployment & Operations Guide

## 1. Architecture Boundary: Managed Firebase (Phase 1) vs. Self-Hosted Infrastructure

This application is structured as a **modular monolith** built on Next.js 15 App Router + TypeScript with a database-agnostic `ErpRepository` boundary (`lib/repositories/erp-repository.ts`).

Be transparent about what runs where today:

| Layer | Phase 1 (Active Implementation) | Self-Hosted Target (Phase 2+) |
| --- | --- | --- |
| **Application Server** | Next.js standalone Node.js runtime (`Dockerfile`) | Self-hosted container behind Nginx TLS reverse proxy |
| **Authentication** | Managed **Firebase Authentication** (Google SSO, verified emails) | Self-hosted OIDC / Keycloak (replaceable behind `lib/server/auth-guard.ts`) |
| **Operational Workspace Store** | Managed **Cloud Firestore** with Eight Pillars `firestore.rules` | **PostgreSQL 16** with row-level tenant isolation & ACID transactions |
| **Authoritative Financial Ledger** | Double-entry validator prototype only | **PostgreSQL 16** transactional ledger (`docs/POSTGRESQL_MIGRATION.md`) |
| **Caching / Rate Limiting** | In-process sliding-window rate limiter | **Redis 7** distributed rate limiter & session revocation store |

> **Important:** Do **not** claim this Phase 1 Firebase deployment is fully self-hosted or an audited ACID accounting system until the PostgreSQL transactional adapter and self-hosted OIDC provider are deployed and verified.

---

## 2. Environment Configuration

Copy `.env.example` to `.env` and populate values appropriate for your target environment. Never commit `.env` or secret keys to source control.

Key variables:
- `APP_URL`: Public HTTPS origin (e.g., `https://erp.company.et`).
- `FIREBASE_PROJECT_ID`: Firebase project ID used by `lib/server/auth-guard.ts` to verify RS256 ID tokens.
- `DATABASE_URL`: PostgreSQL connection string (used by Phase 2+ `PostgresTransactionalLedgerAdapter`).
- `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`: Credentials for `docker-compose.yml` PostgreSQL service.
- `REDIS_URL`: Redis connection string for distributed rate limiting.
- `DEFAULT_LOCALE` (`en` | `am` | `om`) and `DEFAULT_CALENDAR` (`gregorian` | `ethiopian`).

Firebase client web configuration is loaded from `firebase-applet-config.json` provisioned via Firebase project setup.

---

## 3. Local Development & Automated Verification

```bash
# Install dependencies
npm install

# Run unit & security policy tests (RBAC, workflow separation of duties, finance invariants, Firestore rules static verification)
npx tsx --test lib/erp/authorization.test.ts lib/erp/workflow.test.ts lib/erp/finance.test.ts firestore.rules.test.ts

# Lint Firestore security rules
npx eslint firestore.rules

# Typecheck & lint Next.js app
npm run lint
npm run build

# Start development server on port 3000
npm run dev
```

Verify liveness via:
```bash
curl -s http://localhost:3000/api/health
```

---

## 4. Docker & Customer-Controlled Server Deployment

1. Provision a Linux host (Ubuntu 24.04 LTS recommended) with Docker Engine and Docker Compose v2.
2. Place valid TLS certificates (Let's Encrypt or enterprise PKI) in `./certs/fullchain.pem` and `./certs/privkey.pem`.
3. Update `server_name` inside `nginx.conf.example` to match your domain.
4. Configure `.env` with strong randomly generated `POSTGRES_PASSWORD`.
5. Build and launch the stack:
   ```bash
   docker compose up -d --build
   ```
6. Restrict inbound firewall ports (UFW / Security Groups) to **80/tcp** (HTTPS redirect) and **443/tcp** only. Keep PostgreSQL (`5432`), Redis (`6379`), and Next.js (`3000`) strictly inside the private `erp_internal` Docker network.

---

## 5. Backups, Restore & Upgrade Procedure

- **Automated PostgreSQL Backups**: Schedule `./scripts/backup-postgres.sh` via `cron` or systemd timers (e.g., daily at 01:00 EAT / 22:00 UTC) and ship encrypted `.sql.gz` + `.sha256` archives to off-site storage.
- **Restore Verification**: Test monthly restores onto a staging database:
  ```bash
  sha256sum -c backups/erp_YYYY-MM-DDTHHMMSSZ.sql.gz.sha256
  gunzip -c backups/erp_YYYY-MM-DDTHHMMSSZ.sql.gz | psql -h localhost -U erp_app -d enterprise_erp_restore_test
  ```
- **Firestore Rules Deployment**: Before deploying any change to `firestore.rules`, run `npx eslint firestore.rules` and `npx tsx --test firestore.rules.test.ts`, then deploy rules and verify against a staging tenant.
- **Zero-Downtime Upgrades**: Pull new release tag, run schema migrations (Phase 2+), execute `docker compose build erp-web && docker compose up -d --no-deps erp-web`, and verify `/api/health`.

---

## 6. Logging, Monitoring & Troubleshooting

- **Health Probe**: Monitor `GET /api/health` (returns HTTP 200 JSON with timestamp, version, and runtime boundary status).
- **Security Audit**: Review `/audit` inside the ERP workspace for denied authorization attempts, separation-of-duties blocks, role edits, and export requests.
- **Common Issues**:
  - *401/403 from Firestore*: Ensure the user has a verified email (`email_verified == true`) and an active `/organizationMemberships/{orgId}_{userId}` record.
  - *Cross-tenant denial*: Users can only access organizations where they have an active membership; Platform Admins must still be explicitly verified.
  - *CSV export blocked*: Confirm the user's role grants `reports.export` or `audit.events.export`.
