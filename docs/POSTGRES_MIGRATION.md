# Enterprise ERP — PostgreSQL Production Adapter & Firebase Migration Runbook

## 1. Current Data Model Review & Relational Normalization

The Phase 1–2 Cloud Firestore prototype (`firebase-blueprint.json` + `lib/repositories/erp-repository.ts`) stores tenant workspaces under `/organizations/{organizationId}/*` with denormalized embedded line arrays (`lines: [...]`) and integer minor-unit fields (`*Minor`). While effective for rapid prototyping and governance rules, production Finance, Inventory, Procurement, and Sales workloads require relational guarantees enforced inside PostgreSQL:

| Firestore Prototype Collection | PostgreSQL Production Table(s) | Relational & Financial Hardening Added |
|---|---|---|
| `/organizations/{orgId}` | `organizations` | Root tenant entity + `FORCE ROW LEVEL SECURITY` |
| `/organizations/{orgId}/branches` & `departments` | `branches`, `departments`, `warehouses` | Composite PK `(organization_id, id)` + normalized `warehouses` master |
| `/organizations/{orgId}/roles` & `members` | `roles`, `organization_memberships` | `NUMERIC(19,4)` approval limits + composite FK to `roles` |
| `/organizations/{orgId}/journalEntries` | `accounts`, `fiscal_periods`, `journal_entries`, `journal_lines` | Normalized lines, `NUMERIC(19,4)` debits/credits, deferred balance trigger (`trg_enforce_balanced_journal_entry`), open-period check, immutability triggers |
| `/organizations/{orgId}/stockItems` & `stockMovements` | `stock_items`, `stock_movements` | `NUMERIC(18,4)` quantities, `NUMERIC(19,4)` weighted avg cost, `CHECK (reserved_qty <= on_hand_qty)`, sorted `SELECT ... FOR UPDATE` row locks, append-only movement ledger |
| `/organizations/{orgId}/suppliers`, `purchaseRequisitions`, `purchaseOrders`, `goodsReceipts`, `supplierInvoices`, `supplierPayments` | `suppliers`, `purchase_requisitions` + `_lines`, `purchase_orders` + `_lines`, `goods_receipts` + `_lines`, `supplier_invoices` + `_lines`, `supplier_payments` | Composite tenant FKs across all documents, DB-level SoD `CHECK (approved_by <> requester_id)`, DB-level 3-way match gate `CHECK (status NOT IN ('approved','posted','paid') OR three_way_match_matched = TRUE)` |
| *(New in Production Schema)* | `customers`, `sales_orders` + `_lines`, `sales_deliveries` + `_lines`, `sales_invoices`, `customer_payments` | Full Order-to-Cash lifecycle: credit-limit guard, atomic stock reservation, COGS dispatch journal (`DR 5020 / CR 1210`), AR/Revenue/VAT invoice (`DR 1110 / CR 4010 + CR 2150`), Cash/AR receipt (`DR 1020 / CR 1110`) |
| `/organizations/{orgId}/idempotencyKeys` & `auditEvents` | `idempotency_keys`, `audit_events`, `outbox_events` | SHA-256 request-hash conflict detection + cached replay, cryptographic `prev_hash -> event_hash` audit chain, transactional outbox |

---

## 2. Replaceable Repository Architecture (Preserving Firebase)

Both persistence backends sit behind storage-agnostic contracts without altering domain rules or UI workflows:

- **Firebase Prototype (Default Active Driver — `ERP_STORAGE_DRIVER=firebase`)**:
  - Preserved untouched in `lib/repositories/erp-repository.ts` (`FirestoreErpRepository`) and enforced by `firestore.rules`.
  - `lib/repositories/factory.ts` defaults to `'firebase'` so existing cloud preview and live Firestore workspaces keep running without interruption.
- **PostgreSQL Production Adapter (`ERP_STORAGE_DRIVER=postgres`)**:
  - Implemented in `lib/repositories/postgres-adapter.ts` (`PostgresErpRepository`) over `lib/db/postgres-client.ts` (`NodePostgresDriver` via `pg.Pool` Object Method, or `PGliteDriver` for real PostgreSQL integration testing).
  - Shared contract in `lib/repositories/contracts.ts` (`ErpDomainAdapter`, `FinanceDomainRepository`, `InventoryDomainRepository`).

---

## 3. Database Security & Least-Privilege Role Separation

1. **Migration Role (`SQL_ADMIN_USER`)**: Owns tables and runs `scripts/migrate-postgres.ts`. Never used by application HTTP workers.
2. **Application Runtime Role (`SQL_USER` / `erp_app_role`)**:
   - `NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS` (created in `db/migrations/0002_rls_and_integrity_triggers.sql`).
   - `REVOKE UPDATE, DELETE` on append-only ledgers (`audit_events`, `stock_movements`, `goods_receipts`, `supplier_payments`, `sales_deliveries`, `customer_payments`, `idempotency_keys`).
   - Every transaction executes `SELECT set_config('app.current_organization_id', $1, true)` inside `withTenantTransaction()`, strictly enforcing PostgreSQL `FORCE ROW LEVEL SECURITY` per tenant.

---

## 4. Step-by-Step Zero-Downtime Migration Procedure (Firebase -> PostgreSQL)

### Phase A: Provision & Bootstrap PostgreSQL
1. Provision a PostgreSQL 16+ instance (Cloud SQL for PostgreSQL, RDS, or self-hosted with TLS + automated PITR backups).
2. Create an admin migrator user (`SQL_ADMIN_USER`) and a restricted runtime user (`SQL_USER`) granted membership in `erp_app_role`:
   ```sql
   GRANT erp_app_role TO <sql_user>;
   ```
3. Run checksum-verified migrations:
   ```bash
   SQL_HOST=... SQL_PORT=5432 SQL_DB_NAME=... SQL_ADMIN_USER=... SQL_ADMIN_PASSWORD=... \
     npx tsx scripts/migrate-postgres.ts
   ```
4. Verify `schema_migrations` lists `0001_initial_erp_schema` and `0002_rls_and_integrity_triggers`.

### Phase B: Tenant Data Export, Monetary Conversion & Load
1. Put the target organization into a short maintenance/read-only window in Firestore (or freeze open period posting during final delta sync).
2. Export `/organizations/{orgId}/*` documents in dependency order:
   1. `organizations` -> `branches` -> `departments` -> `warehouses` -> `roles` -> `organization_memberships`
   2. `accounts` -> `fiscal_periods`
   3. `suppliers` & `customers`
   4. `stock_items` (convert `*Minor` integer santim -> `NUMERIC(19,4)` via `minorUnitsToDecimal4`, e.g., `125050 -> '1250.5000'`)
   5. `journal_entries` + `journal_lines` (preserve original `entry_number`, post inside a single transaction so `trg_enforce_balanced_journal_entry` validates every migrated journal)
   6. `purchase_requisitions` + `_lines` -> `purchase_orders` + `_lines` -> `goods_receipts` + `_lines` -> `supplier_invoices` + `_lines` -> `supplier_payments`
   7. `stock_movements` & `audit_events` (re-compute deterministic SHA-256 hash chain on import and record migration checkpoint event).

### Phase C: Pre-Cutover Reconciliation Checklist (Mandatory Gate)
Before switching traffic, verify zero discrepancy between Firestore and PostgreSQL for every migrated tenant:
- **Trial Balance**: `SUM(journal_lines.debit_amount) = SUM(journal_lines.credit_amount)` and every account's `balance_amount` matches Firestore's ledger total to `0.0000`.
- **Inventory Valuation**: `SUM(stock_items.total_value_amount)` equals GL account `1210` balance, and `SUM(on_hand_qty)` per SKU matches Firestore `stockItems`.
- **Open AP & GRNI**: Open `supplier_invoices (total_amount - paid_amount)` equals GL `2010`; uninvoiced GRNs equal GL `2020`.
- **Audit Chain**: Run `repo.verifyAuditHashChain(organizationId)` and assert `{ valid: true }`.

### Phase D: Cutover & Rollback Plan
1. Set `ERP_STORAGE_DRIVER="postgres"` along with `SQL_HOST`, `SQL_PORT`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD`, `SQL_SSL="require"`, and `SQL_APP_ROLE="erp_app_role"` in server secrets.
2. Deploy application servers and run smoke checks (journal post, stock transfer, GRN, sales delivery).
3. **Instant Rollback**: Keep the Firestore database intact in read-only archive mode for at least 14 days post-cutover. If an unexpected issue arises prior to new transactions committing, flip `ERP_STORAGE_DRIVER="firebase"` to restore the Firebase prototype immediately.
