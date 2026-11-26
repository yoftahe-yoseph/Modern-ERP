# Authoritative PostgreSQL Production Ledger & Self-Hosting Migration Guide

## 1. Why Firestore Alone Is Not Sufficient for Production Financial Accounting

Cloud Firestore is well-suited for Phase 1 multi-tenant metadata, RBAC definitions, approval workflows, and audit trails when governed by strict Security Rules. However, **authoritative enterprise financial accounting, high-concurrency inventory stock locking, and statutory reporting require a relational ACID database (PostgreSQL 16+)** because:

1. **Multi-Table Atomic Constraints**: Enforcing `SUM(debit_minor) = SUM(credit_minor)` across journal headers and lines, open fiscal-period locks, and sequential gapless voucher numbering requires relational foreign keys, `CHECK` constraints, and `SERIALIZABLE` / row-level `SELECT ... FOR UPDATE` locks.
2. **Idempotent Posting Under Retries**: Composite unique keys `(organization_id, idempotency_key)` guarantee duplicate network submissions never double-post to the general ledger or double-deduct inventory.
3. **Immutable Reversal Accounting**: Posted vouchers must be protected at the database level via triggers blocking `UPDATE`/`DELETE` on `status = 'posted'`, permitting corrections exclusively via linked reversing entries (`reversal_of_entry_id`).
4. **Complex Statutory & Analytical Queries**: Trial balances, aging schedules, cost-center P&L, Ethiopian VAT declarations, and multi-warehouse valuation require relational joins and window functions.

---

## 2. Clean Replacement Architecture (`ErpRepository`)

All application modules communicate through `ErpRepository` (`lib/repositories/erp-repository.ts`). The Phase 2 adapter contract is already scaffolded in `lib/repositories/postgres-adapter.ts`.

Migration sequence:
1. Implement `PostgresErpRepository` satisfying `ErpRepository` using Drizzle ORM or `pg` parameterized queries.
2. Enable **PostgreSQL Row-Level Security (RLS)** keyed on `current_setting('app.organization_id', true)` as defense-in-depth alongside server-side RBAC checks.
3. Migrate financial tables (`fiscal_periods`, `chart_of_accounts`, `journal_entries`, `journal_lines`, `stock_balances`, `stock_movements`, `payroll_runs`) to PostgreSQL first (Phase 2).
4. Optionally migrate IAM, roles, workflows, and audit logs to PostgreSQL and replace Firebase Auth with self-hosted **Keycloak / Authentik (OIDC)** inside `lib/server/auth-guard.ts` for 100% customer-hosted operation.

---

## 3. Core PostgreSQL Financial & Concurrency Schema

```sql
-- Exact integer minor units (e.g., Ethiopian Santim: 100 = 1.00 ETB)
CREATE TABLE fiscal_periods (
  id                UUID PRIMARY KEY,
  organization_id   TEXT NOT NULL,
  code              TEXT NOT NULL,
  start_date        DATE NOT NULL,
  end_date          DATE NOT NULL,
  status            TEXT NOT NULL CHECK (status IN ('open', 'closed', 'locked')),
  closed_by         TEXT,
  closed_at         TIMESTAMPTZ,
  UNIQUE (organization_id, code)
);

CREATE TABLE journal_entries (
  id                    UUID PRIMARY KEY,
  organization_id       TEXT NOT NULL,
  fiscal_period_id      UUID NOT NULL REFERENCES fiscal_periods(id),
  entry_number          TEXT NOT NULL,
  idempotency_key       TEXT NOT NULL,
  currency_code         CHAR(3) NOT NULL,
  exchange_rate_micros  BIGINT NOT NULL DEFAULT 1000000 CHECK (exchange_rate_micros > 0),
  status                TEXT NOT NULL CHECK (status IN ('draft', 'posted', 'reversed')),
  total_debit_minor     BIGINT NOT NULL CHECK (total_debit_minor > 0),
  total_credit_minor    BIGINT NOT NULL CHECK (total_credit_minor = total_debit_minor),
  reversal_of_entry_id  UUID REFERENCES journal_entries(id),
  posted_by             TEXT,
  posted_at             TIMESTAMPTZ,
  created_by            TEXT NOT NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, entry_number),
  UNIQUE (organization_id, idempotency_key)
);

CREATE TABLE journal_lines (
  id                UUID PRIMARY KEY,
  journal_entry_id  UUID NOT NULL REFERENCES journal_entries(id) ON DELETE RESTRICT,
  organization_id   TEXT NOT NULL,
  account_code      TEXT NOT NULL,
  branch_id         TEXT,
  department_id     TEXT,
  cost_center_code  TEXT,
  debit_minor       BIGINT NOT NULL DEFAULT 0 CHECK (debit_minor >= 0),
  credit_minor      BIGINT NOT NULL DEFAULT 0 CHECK (credit_minor >= 0),
  CHECK ((debit_minor > 0 AND credit_minor = 0) OR (credit_minor > 0 AND debit_minor = 0))
);

-- Concurrency-safe inventory balance table (Phase 3)
CREATE TABLE stock_balances (
  organization_id   TEXT NOT NULL,
  warehouse_id      TEXT NOT NULL,
  sku_id            TEXT NOT NULL,
  on_hand_qty       BIGINT NOT NULL DEFAULT 0 CHECK (on_hand_qty >= 0),
  reserved_qty      BIGINT NOT NULL DEFAULT 0 CHECK (reserved_qty >= 0),
  CHECK (reserved_qty <= on_hand_qty),
  PRIMARY KEY (organization_id, warehouse_id, sku_id)
);
```

---

## 4. Transactional Outbox & Audit Integrity

- Write domain state changes and `audit_events` rows inside the **same PostgreSQL transaction**.
- Use an `outbox_events` table for asynchronous side effects (email notifications, ERP webhooks, document indexing) so transient delivery failures never corrupt ledger state.
- Attach a `BEFORE UPDATE OR DELETE` trigger to `audit_events` and posted `journal_entries` to enforce database-level immutability.

---

## 5. Ethiopian Statutory & Compliance Sign-Off Checklist

Before cutting over to live accounting or payroll in Ethiopia:
1. Have an Ethiopian certified public accountant (ACCA / AABE registered) validate the Chart of Accounts, IFRS / IPSAS mapping, and VAT/Withholding tax posting rules.
2. Have Ethiopian tax/labor counsel validate the effective-dated income tax brackets, pension contribution bases, and non-taxable allowance caps in the Payroll rule engine.
3. Complete an independent penetration test of API endpoints, RLS policies, and OIDC session lifetimes.
