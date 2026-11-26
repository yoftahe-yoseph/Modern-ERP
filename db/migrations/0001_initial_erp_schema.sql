-- ============================================================================
-- Migration 0001: Enterprise ERP Production Relational Schema
-- Domains: Multi-Tenant Core, Finance (GL), Inventory, Procurement (P2P),
--          Sales (O2C), Idempotency, Immutable Audit Trail, Transactional Outbox
--
-- Key Engineering Invariants:
--   1. Every tenant-scoped table includes organization_id and enforces composite
--      foreign keys (organization_id, <ref_id>) so cross-tenant links are
--      structurally impossible at the database level.
--   2. All monetary amounts use exact NUMERIC(19, 4) (DECIMAL(19, 4));
--      quantities use NUMERIC(18, 4); exchange rates use NUMERIC(18, 6).
--   3. Separation of Duties (SoD), 3-way invoice match gates, non-negative
--      stock balances, and balanced journal totals are enforced via CHECKs.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. Migration Registry (Non-tenant metadata)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS schema_migrations (
  version VARCHAR(64) PRIMARY KEY,
  checksum CHAR(64) NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 1. Core Multi-Tenant Organization & Governance Tables
-- ----------------------------------------------------------------------------
CREATE TABLE organizations (
  id VARCHAR(128) PRIMARY KEY,
  name VARCHAR(140) NOT NULL,
  legal_name VARCHAR(180) NOT NULL,
  tin_number VARCHAR(32) NOT NULL DEFAULT '',
  vat_number VARCHAR(32) NOT NULL DEFAULT '',
  country_code CHAR(2) NOT NULL DEFAULT 'ET'
    CHECK (country_code IN ('ET', 'US', 'DE', 'GB', 'KE')),
  currency_code CHAR(3) NOT NULL DEFAULT 'ETB'
    CHECK (currency_code IN ('ETB', 'USD', 'EUR', 'GBP')),
  calendar_mode VARCHAR(16) NOT NULL DEFAULT 'gregorian'
    CHECK (calendar_mode IN ('gregorian', 'ethiopian')),
  fiscal_year_start_month SMALLINT NOT NULL DEFAULT 7
    CHECK (fiscal_year_start_month BETWEEN 1 AND 12),
  branding_name VARCHAR(80) NOT NULL DEFAULT '',
  branding_monogram VARCHAR(4) NOT NULL DEFAULT 'EE',
  owner_id VARCHAR(128) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'suspended')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE branches (
  organization_id VARCHAR(128) NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  id VARCHAR(128) NOT NULL,
  code VARCHAR(24) NOT NULL,
  name VARCHAR(120) NOT NULL,
  region VARCHAR(80) NOT NULL DEFAULT '',
  city VARCHAR(80) NOT NULL DEFAULT '',
  phone VARCHAR(32) NOT NULL DEFAULT '',
  is_headquarters BOOLEAN NOT NULL DEFAULT FALSE,
  status VARCHAR(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_by VARCHAR(128) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, code)
);

CREATE TABLE departments (
  organization_id VARCHAR(128) NOT NULL,
  id VARCHAR(128) NOT NULL,
  branch_id VARCHAR(128) NOT NULL,
  code VARCHAR(24) NOT NULL,
  name VARCHAR(120) NOT NULL,
  cost_center_code VARCHAR(32) NOT NULL DEFAULT '',
  status VARCHAR(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_by VARCHAR(128) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, code),
  FOREIGN KEY (organization_id, branch_id)
    REFERENCES branches(organization_id, id) ON DELETE RESTRICT
);

CREATE TABLE warehouses (
  organization_id VARCHAR(128) NOT NULL,
  id VARCHAR(128) NOT NULL,
  branch_id VARCHAR(128) NOT NULL,
  code VARCHAR(32) NOT NULL,
  name VARCHAR(120) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_by VARCHAR(128) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, code),
  FOREIGN KEY (organization_id, branch_id)
    REFERENCES branches(organization_id, id) ON DELETE RESTRICT
);

CREATE TABLE roles (
  organization_id VARCHAR(128) NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  id VARCHAR(128) NOT NULL,
  name VARCHAR(100) NOT NULL,
  description VARCHAR(400) NOT NULL DEFAULT '',
  is_system BOOLEAN NOT NULL DEFAULT FALSE,
  is_platform_level BOOLEAN NOT NULL DEFAULT FALSE,
  status VARCHAR(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
  max_approval_limit_amount NUMERIC(19, 4) NOT NULL DEFAULT 0.0000
    CHECK (max_approval_limit_amount >= 0),
  created_by VARCHAR(128) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, id)
);

CREATE TABLE organization_memberships (
  organization_id VARCHAR(128) NOT NULL,
  user_id VARCHAR(128) NOT NULL,
  display_name VARCHAR(120) NOT NULL,
  role_id VARCHAR(128) NOT NULL,
  is_org_admin BOOLEAN NOT NULL DEFAULT FALSE,
  is_hr_authorized BOOLEAN NOT NULL DEFAULT FALSE,
  scope_type VARCHAR(24) NOT NULL DEFAULT 'organization'
    CHECK (scope_type IN ('organization', 'legal_entity', 'branch', 'department', 'warehouse', 'project', 'assigned')),
  scope_id VARCHAR(128),
  approval_limit_amount NUMERIC(19, 4) NOT NULL DEFAULT 0.0000
    CHECK (approval_limit_amount >= 0),
  status VARCHAR(16) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'invited', 'revoked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, user_id),
  FOREIGN KEY (organization_id, role_id)
    REFERENCES roles(organization_id, id) ON DELETE RESTRICT
);

-- ----------------------------------------------------------------------------
-- 2. Idempotency Registry, Hash-Chained Audit Log & Transactional Outbox
-- ----------------------------------------------------------------------------
CREATE TABLE idempotency_keys (
  organization_id VARCHAR(128) NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  idempotency_key VARCHAR(128) NOT NULL,
  action VARCHAR(80) NOT NULL,
  actor_id VARCHAR(128) NOT NULL,
  request_hash CHAR(64) NOT NULL,
  resource_type VARCHAR(64) NOT NULL,
  resource_id VARCHAR(128) NOT NULL,
  response_payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, idempotency_key)
);

CREATE TABLE audit_events (
  organization_id VARCHAR(128) NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  id VARCHAR(128) NOT NULL,
  event_seq BIGSERIAL NOT NULL,
  actor_id VARCHAR(128) NOT NULL,
  actor_name VARCHAR(120) NOT NULL,
  action VARCHAR(80) NOT NULL,
  resource_type VARCHAR(64) NOT NULL,
  resource_id VARCHAR(128) NOT NULL,
  outcome VARCHAR(16) NOT NULL CHECK (outcome IN ('success', 'denied', 'failure')),
  correlation_id VARCHAR(64) NOT NULL,
  summary VARCHAR(500) NOT NULL,
  change_summary JSONB,
  prev_hash CHAR(64) NOT NULL,
  event_hash CHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, event_seq)
);

CREATE INDEX idx_audit_events_org_created ON audit_events (organization_id, created_at DESC);
CREATE INDEX idx_audit_events_org_resource ON audit_events (organization_id, resource_type, resource_id);

CREATE TABLE outbox_events (
  organization_id VARCHAR(128) NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  id VARCHAR(128) NOT NULL,
  event_type VARCHAR(80) NOT NULL,
  aggregate_type VARCHAR(64) NOT NULL,
  aggregate_id VARCHAR(128) NOT NULL,
  payload JSONB NOT NULL,
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, id)
);

CREATE INDEX idx_outbox_unpublished ON outbox_events (organization_id, created_at ASC)
  WHERE published_at IS NULL;

-- ----------------------------------------------------------------------------
-- 3. Finance Domain (Chart of Accounts, Fiscal Periods, Double-Entry GL)
-- ----------------------------------------------------------------------------
CREATE TABLE accounts (
  organization_id VARCHAR(128) NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  code VARCHAR(32) NOT NULL,
  name VARCHAR(160) NOT NULL,
  category VARCHAR(16) NOT NULL
    CHECK (category IN ('Asset', 'Liability', 'Equity', 'Revenue', 'Expense')),
  normal_balance VARCHAR(8) NOT NULL CHECK (normal_balance IN ('debit', 'credit')),
  balance_amount NUMERIC(19, 4) NOT NULL DEFAULT 0.0000,
  status VARCHAR(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, code)
);

CREATE TABLE fiscal_periods (
  organization_id VARCHAR(128) NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  id VARCHAR(128) NOT NULL,
  code VARCHAR(32) NOT NULL,
  name VARCHAR(120) NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  status VARCHAR(16) NOT NULL CHECK (status IN ('open', 'closed', 'locked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, code),
  CHECK (end_date >= start_date)
);

CREATE TABLE journal_entries (
  organization_id VARCHAR(128) NOT NULL,
  id VARCHAR(128) NOT NULL,
  ledger_seq BIGSERIAL NOT NULL,
  fiscal_period_id VARCHAR(128) NOT NULL,
  entry_number VARCHAR(40) NOT NULL,
  description VARCHAR(300) NOT NULL,
  currency_code CHAR(3) NOT NULL CHECK (currency_code IN ('ETB', 'USD', 'EUR', 'GBP')),
  exchange_rate NUMERIC(18, 6) NOT NULL DEFAULT 1.000000 CHECK (exchange_rate > 0),
  total_debit_amount NUMERIC(19, 4) NOT NULL CHECK (total_debit_amount > 0),
  total_credit_amount NUMERIC(19, 4) NOT NULL CHECK (total_credit_amount = total_debit_amount),
  status VARCHAR(16) NOT NULL CHECK (status IN ('draft', 'submitted', 'posted', 'reversed')),
  source_doc_type VARCHAR(48) NOT NULL DEFAULT 'ManualJournal',
  source_doc_id VARCHAR(128),
  source_doc_ref VARCHAR(80) NOT NULL,
  idempotency_key VARCHAR(128),
  reversed_by_entry_id VARCHAR(128),
  created_by VARCHAR(128) NOT NULL,
  posted_by VARCHAR(128),
  posted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, entry_number),
  UNIQUE (organization_id, idempotency_key),
  FOREIGN KEY (organization_id, fiscal_period_id)
    REFERENCES fiscal_periods(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, reversed_by_entry_id)
    REFERENCES journal_entries(organization_id, id) ON DELETE RESTRICT
);

CREATE INDEX idx_journal_entries_org_period ON journal_entries (organization_id, fiscal_period_id, status);

CREATE TABLE journal_lines (
  organization_id VARCHAR(128) NOT NULL,
  journal_entry_id VARCHAR(128) NOT NULL,
  line_number SMALLINT NOT NULL CHECK (line_number > 0),
  account_code VARCHAR(32) NOT NULL,
  cost_center_code VARCHAR(32),
  debit_amount NUMERIC(19, 4) NOT NULL DEFAULT 0.0000 CHECK (debit_amount >= 0),
  credit_amount NUMERIC(19, 4) NOT NULL DEFAULT 0.0000 CHECK (credit_amount >= 0),
  memo VARCHAR(300),
  PRIMARY KEY (organization_id, journal_entry_id, line_number),
  CHECK (
    (debit_amount > 0 AND credit_amount = 0)
    OR (credit_amount > 0 AND debit_amount = 0)
  ),
  FOREIGN KEY (organization_id, journal_entry_id)
    REFERENCES journal_entries(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, account_code)
    REFERENCES accounts(organization_id, code) ON DELETE RESTRICT
);

CREATE INDEX idx_journal_lines_org_account ON journal_lines (organization_id, account_code);

-- ----------------------------------------------------------------------------
-- 4. Inventory & Warehouse Domain (Concurrency-Safe Stock & Movements)
-- ----------------------------------------------------------------------------
CREATE TABLE stock_items (
  organization_id VARCHAR(128) NOT NULL,
  id VARCHAR(128) NOT NULL,
  sku_code VARCHAR(40) NOT NULL,
  name VARCHAR(180) NOT NULL,
  category VARCHAR(80) NOT NULL DEFAULT 'General',
  unit_of_measure VARCHAR(24) NOT NULL DEFAULT 'unit',
  branch_id VARCHAR(128) NOT NULL,
  warehouse_id VARCHAR(128) NOT NULL,
  on_hand_qty NUMERIC(18, 4) NOT NULL DEFAULT 0.0000 CHECK (on_hand_qty >= 0),
  reserved_qty NUMERIC(18, 4) NOT NULL DEFAULT 0.0000 CHECK (reserved_qty >= 0 AND reserved_qty <= on_hand_qty),
  reorder_point_qty NUMERIC(18, 4) NOT NULL DEFAULT 0.0000 CHECK (reorder_point_qty >= 0),
  weighted_avg_cost NUMERIC(19, 4) NOT NULL DEFAULT 0.0000 CHECK (weighted_avg_cost >= 0),
  total_value_amount NUMERIC(19, 4) NOT NULL DEFAULT 0.0000 CHECK (total_value_amount >= 0),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, warehouse_id, sku_code),
  FOREIGN KEY (organization_id, branch_id)
    REFERENCES branches(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, warehouse_id)
    REFERENCES warehouses(organization_id, id) ON DELETE RESTRICT
);

CREATE INDEX idx_stock_items_org_sku ON stock_items (organization_id, sku_code);

CREATE TABLE stock_movements (
  organization_id VARCHAR(128) NOT NULL,
  id VARCHAR(128) NOT NULL,
  movement_seq BIGSERIAL NOT NULL,
  movement_number VARCHAR(48) NOT NULL,
  stock_item_id VARCHAR(128) NOT NULL,
  sku_code VARCHAR(40) NOT NULL,
  branch_id VARCHAR(128) NOT NULL,
  warehouse_id VARCHAR(128) NOT NULL,
  movement_type VARCHAR(24) NOT NULL
    CHECK (movement_type IN ('receipt', 'issue', 'transfer_in', 'transfer_out', 'adjustment', 'reservation', 'release')),
  quantity_delta NUMERIC(18, 4) NOT NULL CHECK (quantity_delta <> 0),
  unit_cost NUMERIC(19, 4) NOT NULL CHECK (unit_cost >= 0),
  total_value_amount NUMERIC(19, 4) NOT NULL,
  balance_after_qty NUMERIC(18, 4) NOT NULL CHECK (balance_after_qty >= 0),
  source_doc_type VARCHAR(40) NOT NULL,
  source_doc_id VARCHAR(128) NOT NULL,
  source_doc_number VARCHAR(48) NOT NULL,
  journal_entry_id VARCHAR(128),
  actor_id VARCHAR(128) NOT NULL,
  actor_name VARCHAR(120) NOT NULL,
  idempotency_key VARCHAR(128) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, movement_number),
  FOREIGN KEY (organization_id, stock_item_id)
    REFERENCES stock_items(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, branch_id)
    REFERENCES branches(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, warehouse_id)
    REFERENCES warehouses(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, journal_entry_id)
    REFERENCES journal_entries(organization_id, id) ON DELETE RESTRICT
);

CREATE INDEX idx_stock_movements_org_item ON stock_movements (organization_id, stock_item_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 5. Procurement-to-Pay (P2P) Domain
-- ----------------------------------------------------------------------------
CREATE TABLE suppliers (
  organization_id VARCHAR(128) NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  id VARCHAR(128) NOT NULL,
  code VARCHAR(24) NOT NULL,
  name VARCHAR(160) NOT NULL,
  tin_number VARCHAR(32) NOT NULL,
  vat_registered BOOLEAN NOT NULL DEFAULT TRUE,
  email VARCHAR(254) NOT NULL DEFAULT '',
  phone VARCHAR(32) NOT NULL DEFAULT '',
  city VARCHAR(80) NOT NULL DEFAULT '',
  payment_terms_days INTEGER NOT NULL DEFAULT 30 CHECK (payment_terms_days >= 0),
  bank_name VARCHAR(100) NOT NULL DEFAULT '',
  bank_account_masked VARCHAR(40) NOT NULL DEFAULT '',
  status VARCHAR(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'on_hold', 'inactive')),
  created_by VARCHAR(128) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, code)
);

CREATE TABLE purchase_requisitions (
  organization_id VARCHAR(128) NOT NULL,
  id VARCHAR(128) NOT NULL,
  requisition_number VARCHAR(40) NOT NULL,
  title VARCHAR(180) NOT NULL,
  justification VARCHAR(400) NOT NULL DEFAULT '',
  supplier_id VARCHAR(128) NOT NULL,
  branch_id VARCHAR(128) NOT NULL,
  department_id VARCHAR(128) NOT NULL,
  cost_center_code VARCHAR(32) NOT NULL DEFAULT '',
  currency_code CHAR(3) NOT NULL CHECK (currency_code IN ('ETB', 'USD', 'EUR', 'GBP')),
  subtotal_amount NUMERIC(19, 4) NOT NULL CHECK (subtotal_amount > 0),
  vat_rate_bps INTEGER NOT NULL DEFAULT 1500 CHECK (vat_rate_bps BETWEEN 0 AND 10000),
  vat_amount NUMERIC(19, 4) NOT NULL CHECK (vat_amount >= 0),
  total_amount NUMERIC(19, 4) NOT NULL CHECK (total_amount = subtotal_amount + vat_amount),
  requester_id VARCHAR(128) NOT NULL,
  requester_name VARCHAR(120) NOT NULL,
  status VARCHAR(16) NOT NULL
    CHECK (status IN ('draft', 'submitted', 'approved', 'rejected', 'converted', 'cancelled')),
  approved_by VARCHAR(128),
  approved_by_name VARCHAR(120),
  approved_at TIMESTAMPTZ,
  decision_reason VARCHAR(500),
  idempotency_key VARCHAR(128),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, requisition_number),
  CHECK (approved_by IS NULL OR approved_by <> requester_id),
  FOREIGN KEY (organization_id, supplier_id)
    REFERENCES suppliers(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, branch_id)
    REFERENCES branches(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, department_id)
    REFERENCES departments(organization_id, id) ON DELETE RESTRICT
);

CREATE TABLE purchase_requisition_lines (
  organization_id VARCHAR(128) NOT NULL,
  requisition_id VARCHAR(128) NOT NULL,
  line_id VARCHAR(64) NOT NULL,
  sku_code VARCHAR(40) NOT NULL,
  description VARCHAR(240) NOT NULL,
  unit_of_measure VARCHAR(24) NOT NULL DEFAULT 'unit',
  quantity NUMERIC(18, 4) NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC(19, 4) NOT NULL CHECK (unit_price > 0),
  line_total_amount NUMERIC(19, 4) NOT NULL CHECK (line_total_amount > 0),
  PRIMARY KEY (organization_id, requisition_id, line_id),
  FOREIGN KEY (organization_id, requisition_id)
    REFERENCES purchase_requisitions(organization_id, id) ON DELETE RESTRICT
);

CREATE TABLE purchase_orders (
  organization_id VARCHAR(128) NOT NULL,
  id VARCHAR(128) NOT NULL,
  po_number VARCHAR(40) NOT NULL,
  requisition_id VARCHAR(128) NOT NULL,
  supplier_id VARCHAR(128) NOT NULL,
  branch_id VARCHAR(128) NOT NULL,
  department_id VARCHAR(128) NOT NULL,
  cost_center_code VARCHAR(32) NOT NULL DEFAULT '',
  currency_code CHAR(3) NOT NULL CHECK (currency_code IN ('ETB', 'USD', 'EUR', 'GBP')),
  subtotal_amount NUMERIC(19, 4) NOT NULL CHECK (subtotal_amount > 0),
  vat_rate_bps INTEGER NOT NULL DEFAULT 1500 CHECK (vat_rate_bps BETWEEN 0 AND 10000),
  vat_amount NUMERIC(19, 4) NOT NULL CHECK (vat_amount >= 0),
  total_amount NUMERIC(19, 4) NOT NULL CHECK (total_amount = subtotal_amount + vat_amount),
  status VARCHAR(24) NOT NULL
    CHECK (status IN ('issued', 'partially_received', 'received', 'closed', 'cancelled')),
  issued_by VARCHAR(128) NOT NULL,
  issued_by_name VARCHAR(120) NOT NULL,
  expected_delivery_date DATE NOT NULL,
  idempotency_key VARCHAR(128) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, po_number),
  UNIQUE (organization_id, requisition_id),
  FOREIGN KEY (organization_id, requisition_id)
    REFERENCES purchase_requisitions(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, supplier_id)
    REFERENCES suppliers(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, branch_id)
    REFERENCES branches(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, department_id)
    REFERENCES departments(organization_id, id) ON DELETE RESTRICT
);

CREATE TABLE purchase_order_lines (
  organization_id VARCHAR(128) NOT NULL,
  purchase_order_id VARCHAR(128) NOT NULL,
  line_id VARCHAR(64) NOT NULL,
  sku_code VARCHAR(40) NOT NULL,
  description VARCHAR(240) NOT NULL,
  unit_of_measure VARCHAR(24) NOT NULL DEFAULT 'unit',
  ordered_qty NUMERIC(18, 4) NOT NULL CHECK (ordered_qty > 0),
  received_qty NUMERIC(18, 4) NOT NULL DEFAULT 0.0000 CHECK (received_qty >= 0 AND received_qty <= ordered_qty),
  invoiced_qty NUMERIC(18, 4) NOT NULL DEFAULT 0.0000 CHECK (invoiced_qty >= 0 AND invoiced_qty <= ordered_qty),
  unit_price NUMERIC(19, 4) NOT NULL CHECK (unit_price > 0),
  line_total_amount NUMERIC(19, 4) NOT NULL CHECK (line_total_amount > 0),
  PRIMARY KEY (organization_id, purchase_order_id, line_id),
  FOREIGN KEY (organization_id, purchase_order_id)
    REFERENCES purchase_orders(organization_id, id) ON DELETE RESTRICT
);

CREATE TABLE goods_receipts (
  organization_id VARCHAR(128) NOT NULL,
  id VARCHAR(128) NOT NULL,
  grn_number VARCHAR(40) NOT NULL,
  purchase_order_id VARCHAR(128) NOT NULL,
  supplier_id VARCHAR(128) NOT NULL,
  branch_id VARCHAR(128) NOT NULL,
  warehouse_id VARCHAR(128) NOT NULL,
  delivery_note_ref VARCHAR(80) NOT NULL,
  total_received_amount NUMERIC(19, 4) NOT NULL CHECK (total_received_amount > 0),
  status VARCHAR(16) NOT NULL DEFAULT 'posted' CHECK (status IN ('posted')),
  journal_entry_id VARCHAR(128) NOT NULL,
  received_by VARCHAR(128) NOT NULL,
  received_by_name VARCHAR(120) NOT NULL,
  idempotency_key VARCHAR(128) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, grn_number),
  FOREIGN KEY (organization_id, purchase_order_id)
    REFERENCES purchase_orders(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, supplier_id)
    REFERENCES suppliers(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, branch_id)
    REFERENCES branches(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, warehouse_id)
    REFERENCES warehouses(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, journal_entry_id)
    REFERENCES journal_entries(organization_id, id) ON DELETE RESTRICT
);

CREATE TABLE goods_receipt_lines (
  organization_id VARCHAR(128) NOT NULL,
  goods_receipt_id VARCHAR(128) NOT NULL,
  po_line_id VARCHAR(64) NOT NULL,
  sku_code VARCHAR(40) NOT NULL,
  received_qty NUMERIC(18, 4) NOT NULL CHECK (received_qty > 0),
  unit_cost NUMERIC(19, 4) NOT NULL CHECK (unit_cost > 0),
  line_value_amount NUMERIC(19, 4) NOT NULL CHECK (line_value_amount > 0),
  PRIMARY KEY (organization_id, goods_receipt_id, po_line_id),
  FOREIGN KEY (organization_id, goods_receipt_id)
    REFERENCES goods_receipts(organization_id, id) ON DELETE RESTRICT
);

CREATE TABLE supplier_invoices (
  organization_id VARCHAR(128) NOT NULL,
  id VARCHAR(128) NOT NULL,
  invoice_number VARCHAR(40) NOT NULL,
  supplier_invoice_ref VARCHAR(80) NOT NULL,
  purchase_order_id VARCHAR(128) NOT NULL,
  supplier_id VARCHAR(128) NOT NULL,
  branch_id VARCHAR(128) NOT NULL,
  fiscal_period_id VARCHAR(128) NOT NULL,
  currency_code CHAR(3) NOT NULL CHECK (currency_code IN ('ETB', 'USD', 'EUR', 'GBP')),
  subtotal_amount NUMERIC(19, 4) NOT NULL CHECK (subtotal_amount > 0),
  vat_rate_bps INTEGER NOT NULL DEFAULT 1500 CHECK (vat_rate_bps BETWEEN 0 AND 10000),
  vat_amount NUMERIC(19, 4) NOT NULL CHECK (vat_amount >= 0),
  total_amount NUMERIC(19, 4) NOT NULL CHECK (total_amount = subtotal_amount + vat_amount),
  paid_amount NUMERIC(19, 4) NOT NULL DEFAULT 0.0000
    CHECK (paid_amount >= 0 AND paid_amount <= total_amount),
  status VARCHAR(24) NOT NULL
    CHECK (status IN ('draft', 'matched', 'variance_hold', 'approved', 'posted', 'paid', 'rejected')),
  three_way_match_matched BOOLEAN NOT NULL DEFAULT FALSE,
  three_way_match_json JSONB NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  created_by_name VARCHAR(120) NOT NULL,
  approved_by VARCHAR(128),
  approved_by_name VARCHAR(120),
  approved_at TIMESTAMPTZ,
  posted_by VARCHAR(128),
  posted_at TIMESTAMPTZ,
  journal_entry_id VARCHAR(128),
  idempotency_key VARCHAR(128) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, invoice_number),
  UNIQUE (organization_id, supplier_id, supplier_invoice_ref),
  CHECK (approved_by IS NULL OR approved_by <> created_by),
  CHECK (status NOT IN ('approved', 'posted', 'paid') OR three_way_match_matched = TRUE),
  FOREIGN KEY (organization_id, purchase_order_id)
    REFERENCES purchase_orders(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, supplier_id)
    REFERENCES suppliers(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, branch_id)
    REFERENCES branches(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, fiscal_period_id)
    REFERENCES fiscal_periods(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, journal_entry_id)
    REFERENCES journal_entries(organization_id, id) ON DELETE RESTRICT
);

CREATE TABLE supplier_invoice_lines (
  organization_id VARCHAR(128) NOT NULL,
  supplier_invoice_id VARCHAR(128) NOT NULL,
  po_line_id VARCHAR(64) NOT NULL,
  sku_code VARCHAR(40) NOT NULL,
  description VARCHAR(240) NOT NULL,
  billed_qty NUMERIC(18, 4) NOT NULL CHECK (billed_qty > 0),
  unit_price NUMERIC(19, 4) NOT NULL CHECK (unit_price > 0),
  line_total_amount NUMERIC(19, 4) NOT NULL CHECK (line_total_amount > 0),
  PRIMARY KEY (organization_id, supplier_invoice_id, po_line_id),
  FOREIGN KEY (organization_id, supplier_invoice_id)
    REFERENCES supplier_invoices(organization_id, id) ON DELETE RESTRICT
);

CREATE TABLE supplier_payments (
  organization_id VARCHAR(128) NOT NULL,
  id VARCHAR(128) NOT NULL,
  payment_number VARCHAR(40) NOT NULL,
  supplier_invoice_id VARCHAR(128) NOT NULL,
  purchase_order_id VARCHAR(128) NOT NULL,
  supplier_id VARCHAR(128) NOT NULL,
  fiscal_period_id VARCHAR(128) NOT NULL,
  currency_code CHAR(3) NOT NULL CHECK (currency_code IN ('ETB', 'USD', 'EUR', 'GBP')),
  amount NUMERIC(19, 4) NOT NULL CHECK (amount > 0),
  payment_method VARCHAR(32) NOT NULL
    CHECK (payment_method IN ('bank_transfer_rtgs', 'cheque', 'letter_of_credit')),
  bank_account_code VARCHAR(32) NOT NULL,
  payment_reference VARCHAR(80) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'posted' CHECK (status IN ('posted')),
  journal_entry_id VARCHAR(128) NOT NULL,
  paid_by VARCHAR(128) NOT NULL,
  paid_by_name VARCHAR(120) NOT NULL,
  idempotency_key VARCHAR(128) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, payment_number),
  FOREIGN KEY (organization_id, supplier_invoice_id)
    REFERENCES supplier_invoices(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, purchase_order_id)
    REFERENCES purchase_orders(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, supplier_id)
    REFERENCES suppliers(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, fiscal_period_id)
    REFERENCES fiscal_periods(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, bank_account_code)
    REFERENCES accounts(organization_id, code) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, journal_entry_id)
    REFERENCES journal_entries(organization_id, id) ON DELETE RESTRICT
);

-- ----------------------------------------------------------------------------
-- 6. Sales Order-to-Cash (O2C) Domain
-- ----------------------------------------------------------------------------
CREATE TABLE customers (
  organization_id VARCHAR(128) NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  id VARCHAR(128) NOT NULL,
  code VARCHAR(24) NOT NULL,
  name VARCHAR(160) NOT NULL,
  tin_number VARCHAR(32) NOT NULL DEFAULT '',
  vat_registered BOOLEAN NOT NULL DEFAULT TRUE,
  email VARCHAR(254) NOT NULL DEFAULT '',
  phone VARCHAR(32) NOT NULL DEFAULT '',
  city VARCHAR(80) NOT NULL DEFAULT '',
  credit_limit_amount NUMERIC(19, 4) NOT NULL DEFAULT 0.0000 CHECK (credit_limit_amount >= 0),
  payment_terms_days INTEGER NOT NULL DEFAULT 30 CHECK (payment_terms_days >= 0),
  status VARCHAR(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'on_hold', 'inactive')),
  created_by VARCHAR(128) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, code)
);

CREATE TABLE sales_orders (
  organization_id VARCHAR(128) NOT NULL,
  id VARCHAR(128) NOT NULL,
  order_number VARCHAR(40) NOT NULL,
  customer_id VARCHAR(128) NOT NULL,
  branch_id VARCHAR(128) NOT NULL,
  warehouse_id VARCHAR(128) NOT NULL,
  currency_code CHAR(3) NOT NULL CHECK (currency_code IN ('ETB', 'USD', 'EUR', 'GBP')),
  subtotal_amount NUMERIC(19, 4) NOT NULL CHECK (subtotal_amount > 0),
  vat_rate_bps INTEGER NOT NULL DEFAULT 1500 CHECK (vat_rate_bps BETWEEN 0 AND 10000),
  vat_amount NUMERIC(19, 4) NOT NULL CHECK (vat_amount >= 0),
  total_amount NUMERIC(19, 4) NOT NULL CHECK (total_amount = subtotal_amount + vat_amount),
  status VARCHAR(24) NOT NULL
    CHECK (status IN ('draft', 'confirmed', 'partially_delivered', 'delivered', 'invoiced', 'closed', 'cancelled')),
  created_by VARCHAR(128) NOT NULL,
  idempotency_key VARCHAR(128) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, order_number),
  FOREIGN KEY (organization_id, customer_id)
    REFERENCES customers(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, branch_id)
    REFERENCES branches(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, warehouse_id)
    REFERENCES warehouses(organization_id, id) ON DELETE RESTRICT
);

CREATE TABLE sales_order_lines (
  organization_id VARCHAR(128) NOT NULL,
  sales_order_id VARCHAR(128) NOT NULL,
  line_id VARCHAR(64) NOT NULL,
  stock_item_id VARCHAR(128) NOT NULL,
  sku_code VARCHAR(40) NOT NULL,
  description VARCHAR(240) NOT NULL,
  unit_of_measure VARCHAR(24) NOT NULL DEFAULT 'unit',
  ordered_qty NUMERIC(18, 4) NOT NULL CHECK (ordered_qty > 0),
  reserved_qty NUMERIC(18, 4) NOT NULL DEFAULT 0.0000
    CHECK (reserved_qty >= 0 AND reserved_qty <= ordered_qty),
  delivered_qty NUMERIC(18, 4) NOT NULL DEFAULT 0.0000
    CHECK (delivered_qty >= 0 AND delivered_qty <= ordered_qty),
  invoiced_qty NUMERIC(18, 4) NOT NULL DEFAULT 0.0000
    CHECK (invoiced_qty >= 0 AND invoiced_qty <= ordered_qty),
  unit_price NUMERIC(19, 4) NOT NULL CHECK (unit_price > 0),
  line_total_amount NUMERIC(19, 4) NOT NULL CHECK (line_total_amount > 0),
  PRIMARY KEY (organization_id, sales_order_id, line_id),
  FOREIGN KEY (organization_id, sales_order_id)
    REFERENCES sales_orders(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, stock_item_id)
    REFERENCES stock_items(organization_id, id) ON DELETE RESTRICT
);

CREATE TABLE sales_deliveries (
  organization_id VARCHAR(128) NOT NULL,
  id VARCHAR(128) NOT NULL,
  delivery_number VARCHAR(40) NOT NULL,
  sales_order_id VARCHAR(128) NOT NULL,
  customer_id VARCHAR(128) NOT NULL,
  warehouse_id VARCHAR(128) NOT NULL,
  total_cogs_amount NUMERIC(19, 4) NOT NULL CHECK (total_cogs_amount >= 0),
  status VARCHAR(16) NOT NULL DEFAULT 'posted' CHECK (status IN ('posted')),
  cogs_journal_entry_id VARCHAR(128) NOT NULL,
  dispatched_by VARCHAR(128) NOT NULL,
  idempotency_key VARCHAR(128) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, delivery_number),
  FOREIGN KEY (organization_id, sales_order_id)
    REFERENCES sales_orders(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, customer_id)
    REFERENCES customers(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, warehouse_id)
    REFERENCES warehouses(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, cogs_journal_entry_id)
    REFERENCES journal_entries(organization_id, id) ON DELETE RESTRICT
);

CREATE TABLE sales_delivery_lines (
  organization_id VARCHAR(128) NOT NULL,
  sales_delivery_id VARCHAR(128) NOT NULL,
  so_line_id VARCHAR(64) NOT NULL,
  stock_item_id VARCHAR(128) NOT NULL,
  sku_code VARCHAR(40) NOT NULL,
  delivered_qty NUMERIC(18, 4) NOT NULL CHECK (delivered_qty > 0),
  unit_cost NUMERIC(19, 4) NOT NULL CHECK (unit_cost >= 0),
  cogs_total_amount NUMERIC(19, 4) NOT NULL CHECK (cogs_total_amount >= 0),
  PRIMARY KEY (organization_id, sales_delivery_id, so_line_id),
  FOREIGN KEY (organization_id, sales_delivery_id)
    REFERENCES sales_deliveries(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, stock_item_id)
    REFERENCES stock_items(organization_id, id) ON DELETE RESTRICT
);

CREATE TABLE sales_invoices (
  organization_id VARCHAR(128) NOT NULL,
  id VARCHAR(128) NOT NULL,
  invoice_number VARCHAR(40) NOT NULL,
  sales_order_id VARCHAR(128) NOT NULL,
  customer_id VARCHAR(128) NOT NULL,
  branch_id VARCHAR(128) NOT NULL,
  fiscal_period_id VARCHAR(128) NOT NULL,
  currency_code CHAR(3) NOT NULL CHECK (currency_code IN ('ETB', 'USD', 'EUR', 'GBP')),
  subtotal_amount NUMERIC(19, 4) NOT NULL CHECK (subtotal_amount > 0),
  vat_rate_bps INTEGER NOT NULL DEFAULT 1500 CHECK (vat_rate_bps BETWEEN 0 AND 10000),
  vat_amount NUMERIC(19, 4) NOT NULL CHECK (vat_amount >= 0),
  total_amount NUMERIC(19, 4) NOT NULL CHECK (total_amount = subtotal_amount + vat_amount),
  collected_amount NUMERIC(19, 4) NOT NULL DEFAULT 0.0000
    CHECK (collected_amount >= 0 AND collected_amount <= total_amount),
  status VARCHAR(24) NOT NULL
    CHECK (status IN ('draft', 'posted', 'partially_paid', 'paid', 'voided')),
  journal_entry_id VARCHAR(128),
  created_by VARCHAR(128) NOT NULL,
  idempotency_key VARCHAR(128) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, invoice_number),
  FOREIGN KEY (organization_id, sales_order_id)
    REFERENCES sales_orders(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, customer_id)
    REFERENCES customers(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, branch_id)
    REFERENCES branches(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, fiscal_period_id)
    REFERENCES fiscal_periods(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, journal_entry_id)
    REFERENCES journal_entries(organization_id, id) ON DELETE RESTRICT
);

CREATE TABLE customer_payments (
  organization_id VARCHAR(128) NOT NULL,
  id VARCHAR(128) NOT NULL,
  receipt_number VARCHAR(40) NOT NULL,
  sales_invoice_id VARCHAR(128) NOT NULL,
  sales_order_id VARCHAR(128) NOT NULL,
  customer_id VARCHAR(128) NOT NULL,
  fiscal_period_id VARCHAR(128) NOT NULL,
  currency_code CHAR(3) NOT NULL CHECK (currency_code IN ('ETB', 'USD', 'EUR', 'GBP')),
  amount NUMERIC(19, 4) NOT NULL CHECK (amount > 0),
  payment_method VARCHAR(32) NOT NULL
    CHECK (payment_method IN ('bank_transfer_rtgs', 'cheque', 'cash', 'mobile_money')),
  bank_account_code VARCHAR(32) NOT NULL,
  payment_reference VARCHAR(80) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'posted' CHECK (status IN ('posted')),
  journal_entry_id VARCHAR(128) NOT NULL,
  received_by VARCHAR(128) NOT NULL,
  idempotency_key VARCHAR(128) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, receipt_number),
  FOREIGN KEY (organization_id, sales_invoice_id)
    REFERENCES sales_invoices(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, sales_order_id)
    REFERENCES sales_orders(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, customer_id)
    REFERENCES customers(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, fiscal_period_id)
    REFERENCES fiscal_periods(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, bank_account_code)
    REFERENCES accounts(organization_id, code) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, journal_entry_id)
    REFERENCES journal_entries(organization_id, id) ON DELETE RESTRICT
);
