# Enterprise ERP — Phased Implementation Roadmap & Honest Status

This document clearly separates **what is genuinely implemented and verified today (Phase 1)** from **prototypes and future-phase blueprints (Phases 2–5)**.

---

## Phase 1 — Enterprise Foundation (Implemented & Verified)

- [x] **Modular Monolith & 16-Module Navigation Shell**: Collapsible deep-navy sidebar, company & branch switchers, global search (`Ctrl+K`), light/dark themes, mobile drawer, and clean enterprise UI.
- [x] **Firebase Authentication & Cloud Firestore Integration**: Centralized SDK initialization against the provisioned named Firestore database, `firebase-blueprint.json`, Eight Pillars hardened `firestore.rules` (linted & deployed), and server-side RS256 ID token verification (`lib/server/auth-guard.ts`).
- [x] **Multi-Company Tenant Isolation**: Independent legal entities, Ethiopian TIN/VAT metadata, branches, departments, cost centers, branding, and cross-tenant isolation enforced in UI, APIs, and Firestore rules.
- [x] **Hybrid RBAC + ABAC Governance**: 46 stable permission keys, 18 editable role templates, custom role creation, scope types (`organization`, `branch`, `department`, `warehouse`, `own_records`), monetary approval limits, access review logging, and anti-escalation guards (blocking self-escalation and org-admin assignment of platform roles).
- [x] **Reusable Workflow & Approval Engine**: Sequential state machine (`draft -> submitted -> in_review -> approved / rejected / returned / cancelled`), mandatory separation of duties (requester cannot approve own request), approval limit enforcement, terminal state locking, and full audit history.
- [x] **Immutable Audit Trail & Controlled CSV Export**: Append-only audit events with actor, resource, outcome, correlation ID, and change summaries; permission-gated server CSV export (`POST /api/erp/export`) with confidential HR/PII column redaction and spreadsheet formula-injection neutralization.
- [x] **Ethiopia-First Localization**: Exact Julian-day Gregorian-to-Ethiopian Calendar (`E.C. / ዓ.ም`) conversion, `ETB` exact integer minor-unit formatting, and English / Amharic (`አማርኛ`) / Afaan Oromo (`Oromoo`) translations.
- [x] **Synthetic Demonstration Workspace**: Clearly labeled synthetic data for two isolated Ethiopian enterprises (*Abyssinia Industrial & Trading PLC* and *Rift Valley Logistics S.C.*) with 5 switchable personas for interactive RBAC testing.
- [x] **Automated Unit & Security Policy Tests**: 27 automated tests covering RBAC/ABAC, workflow state transitions, separation of duties, exact integer financial invariants, and Firestore security rules invariants.
- [x] **Deployment Readiness Artifacts**: `Dockerfile`, `docker-compose.yml`, `nginx.conf.example`, `scripts/backup-postgres.sh`, `/api/health`, and full deployment/migration documentation.

---

## Phase 2 — Core Finance & Authoritative Ledger (Prototype Active / Full PG Pending)

- [x] **Interactive Prototype Included**: Chart of Accounts viewer, Open/Closed Fiscal Period list, server-validated Double-Entry Journal Draft form (`POST /api/erp/finance/validate-journal`), and exact integer minor-unit balancing + reversal builders (`lib/erp/finance.ts`).
- [ ] **Pending Production Work**: Implement `PostgresErpRepository` (see `docs/POSTGRESQL_MIGRATION.md`), atomic GL posting & period close locks, AP/AR subledgers, supplier/customer invoicing, bank reconciliation, VAT/WHT schedules, and audited financial statements (Trial Balance, P&L, Balance Sheet, Cash Flow).

---

## Phase 3 — Procurement, Inventory & Sales/CRM (Blueprints Only)

- [ ] **Procurement & Suppliers**: Supplier onboarding, RFQ comparison matrix, PO lifecycle, goods receipt notes, and 3-way matching.
- [ ] **Inventory & Warehouse**: Transactional multi-warehouse stock ledger in PostgreSQL (`SELECT ... FOR UPDATE`), batch/lot & expiry tracking, reorder alerts, and COGS valuation (Weighted Average / FIFO).
- [ ] **Sales & CRM**: Customer master, credit limits, lead-to-quote-to-order pipeline, delivery notes, and automated AR invoice generation.

---

## Phase 4 — HR, Configurable Payroll, Projects, Fixed Assets & Documents (Payroll Prototype / Modules Blueprint)

- [x] **Included Foundation**: Confidential HR PII split-storage path (`/organizations/{orgId}/hrConfidential`) enforced in `firestore.rules`, plus an effective-dated Ethiopian Payroll Gross-to-Net simulator (explicitly marked as unverified sample rules requiring Ethiopian legal/tax validation).
- [ ] **Pending Production Work**: Employee lifecycle & attendance, legally validated Ethiopian payroll run & payslip generation, project budgets & timesheets, fixed-asset depreciation schedules, and private S3/GCS object storage with short-lived authorized signed URLs.

---

## Phase 5 — Production Hardening & Customer Pilot

- [ ] Optional self-hosted OIDC (Keycloak) adapter replacing managed Firebase Auth for air-gapped or sovereign on-premise deployments.
- [ ] Distributed Redis rate limiting & centralized SIEM/OpenTelemetry log shipping.
- [ ] External security penetration test, load testing, and Ethiopian statutory accounting sign-off.
