-- ============================================================================
-- Migration 0002: Database Integrity Triggers, Ledger Immutability & Tenant RLS
--
-- Enforces at the PostgreSQL engine level (defense-in-depth):
--   1. Deferred double-entry balance trigger verifying journal_lines sums
--      strictly equal journal_entries totals (>= 2 lines, debits = credits > 0).
--   2. Open fiscal period guard whenever a journal entry enters 'posted'.
--   3. Strict append-only immutability on audit_events, stock_movements,
--      journal_lines (of posted journals), and posted journal_entries.
--   4. Row-Level Security (RLS) across every tenant table scoped by
--      current_setting('app.current_organization_id', true), plus least-
--      privilege application role erp_app_role (NOSUPERUSER, NOBYPASSRLS).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Deferred Double-Entry Balance & Open Period Verification
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_verify_balanced_journal_entry()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_line_count INTEGER;
  v_debit_sum NUMERIC(19, 4);
  v_credit_sum NUMERIC(19, 4);
  v_period_status VARCHAR(16);
BEGIN
  IF NEW.status = 'posted' THEN
    SELECT COUNT(*), COALESCE(SUM(debit_amount), 0), COALESCE(SUM(credit_amount), 0)
      INTO v_line_count, v_debit_sum, v_credit_sum
    FROM journal_lines
    WHERE organization_id = NEW.organization_id
      AND journal_entry_id = NEW.id;

    IF v_line_count < 2 THEN
      RAISE EXCEPTION 'UNBALANCED_JOURNAL: Posted journal entry % requires at least 2 lines (found %).',
        NEW.entry_number, v_line_count
        USING ERRCODE = '23514';
    END IF;

    IF v_debit_sum <= 0 OR v_debit_sum <> v_credit_sum THEN
      RAISE EXCEPTION 'UNBALANCED_JOURNAL: Posted journal entry % debits (%) do not equal credits (%).',
        NEW.entry_number, v_debit_sum, v_credit_sum
        USING ERRCODE = '23514';
    END IF;

    IF v_debit_sum <> NEW.total_debit_amount OR v_credit_sum <> NEW.total_credit_amount THEN
      RAISE EXCEPTION 'JOURNAL_HEADER_MISMATCH: Journal entry % header totals (% / %) do not match line sums (% / %).',
        NEW.entry_number, NEW.total_debit_amount, NEW.total_credit_amount, v_debit_sum, v_credit_sum
        USING ERRCODE = '23514';
    END IF;

    SELECT status INTO v_period_status
    FROM fiscal_periods
    WHERE organization_id = NEW.organization_id
      AND id = NEW.fiscal_period_id;

    IF v_period_status IS DISTINCT FROM 'open' THEN
      RAISE EXCEPTION 'CLOSED_FISCAL_PERIOD: Cannot post journal entry % into fiscal period % (status: %).',
        NEW.entry_number, NEW.fiscal_period_id, COALESCE(v_period_status, 'missing')
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_balanced_journal_entry ON journal_entries;
CREATE CONSTRAINT TRIGGER trg_enforce_balanced_journal_entry
AFTER INSERT OR UPDATE OF status, total_debit_amount, total_credit_amount, fiscal_period_id
ON journal_entries
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION fn_verify_balanced_journal_entry();

CREATE OR REPLACE FUNCTION fn_verify_journal_line_balance()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_org_id VARCHAR(128);
  v_entry_id VARCHAR(128);
  v_status VARCHAR(16);
  v_header_debit NUMERIC(19, 4);
  v_header_credit NUMERIC(19, 4);
  v_debit_sum NUMERIC(19, 4);
  v_credit_sum NUMERIC(19, 4);
  v_line_count INTEGER;
BEGIN
  v_org_id := COALESCE(NEW.organization_id, OLD.organization_id);
  v_entry_id := COALESCE(NEW.journal_entry_id, OLD.journal_entry_id);

  SELECT status, total_debit_amount, total_credit_amount
    INTO v_status, v_header_debit, v_header_credit
  FROM journal_entries
  WHERE organization_id = v_org_id AND id = v_entry_id;

  IF v_status = 'posted' THEN
    SELECT COUNT(*), COALESCE(SUM(debit_amount), 0), COALESCE(SUM(credit_amount), 0)
      INTO v_line_count, v_debit_sum, v_credit_sum
    FROM journal_lines
    WHERE organization_id = v_org_id AND journal_entry_id = v_entry_id;

    IF v_line_count < 2 OR v_debit_sum <= 0 OR v_debit_sum <> v_credit_sum
       OR v_debit_sum <> v_header_debit OR v_credit_sum <> v_header_credit THEN
      RAISE EXCEPTION 'UNBALANCED_JOURNAL: Line mutation left posted journal % out of balance (% / %).',
        v_entry_id, v_debit_sum, v_credit_sum
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_journal_line_balance ON journal_lines;
CREATE CONSTRAINT TRIGGER trg_enforce_journal_line_balance
AFTER INSERT OR UPDATE OR DELETE
ON journal_lines
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION fn_verify_journal_line_balance();

-- ----------------------------------------------------------------------------
-- 2. Strict Immutability Triggers (Posted Journals, Lines, Stock Movements, Audit)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_prevent_append_only_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'IMMUTABLE_LEDGER: % on append-only table % is prohibited.', TG_OP, TG_TABLE_NAME
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_events_immutable ON audit_events;
CREATE TRIGGER trg_audit_events_immutable
BEFORE UPDATE OR DELETE ON audit_events
FOR EACH ROW
EXECUTE FUNCTION fn_prevent_append_only_mutation();

DROP TRIGGER IF EXISTS trg_stock_movements_immutable ON stock_movements;
CREATE TRIGGER trg_stock_movements_immutable
BEFORE UPDATE OR DELETE ON stock_movements
FOR EACH ROW
EXECUTE FUNCTION fn_prevent_append_only_mutation();

CREATE OR REPLACE FUNCTION fn_guard_posted_journal_entry()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('posted', 'reversed') THEN
      RAISE EXCEPTION 'IMMUTABLE_JOURNAL: Cannot delete posted or reversed journal entry %.', OLD.entry_number
        USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.status = 'reversed' THEN
    RAISE EXCEPTION 'IMMUTABLE_JOURNAL: Reversed journal entry % is permanently locked.', OLD.entry_number
      USING ERRCODE = '42501';
  END IF;

  IF OLD.status = 'posted' THEN
    -- Only permitted transition on a posted journal is a single controlled reversal linkage
    IF NEW.status = 'reversed'
      AND OLD.reversed_by_entry_id IS NULL
      AND NEW.reversed_by_entry_id IS NOT NULL
      AND NEW.fiscal_period_id = OLD.fiscal_period_id
      AND NEW.entry_number = OLD.entry_number
      AND NEW.description = OLD.description
      AND NEW.currency_code = OLD.currency_code
      AND NEW.exchange_rate = OLD.exchange_rate
      AND NEW.total_debit_amount = OLD.total_debit_amount
      AND NEW.total_credit_amount = OLD.total_credit_amount
      AND NEW.source_doc_ref = OLD.source_doc_ref
    THEN
      RETURN NEW;
    END IF;

    RAISE EXCEPTION 'IMMUTABLE_JOURNAL: Posted journal entry % cannot be edited; post a reversing entry instead.', OLD.entry_number
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_posted_journal_entry ON journal_entries;
CREATE TRIGGER trg_guard_posted_journal_entry
BEFORE UPDATE OR DELETE ON journal_entries
FOR EACH ROW
EXECUTE FUNCTION fn_guard_posted_journal_entry();

CREATE OR REPLACE FUNCTION fn_guard_posted_journal_lines()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_status VARCHAR(16);
BEGIN
  SELECT status INTO v_status
  FROM journal_entries
  WHERE organization_id = OLD.organization_id
    AND id = OLD.journal_entry_id;

  IF v_status IN ('posted', 'reversed') THEN
    RAISE EXCEPTION 'IMMUTABLE_JOURNAL_LINES: Cannot modify or delete lines of % journal entry %.', v_status, OLD.journal_entry_id
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_posted_journal_lines ON journal_lines;
CREATE TRIGGER trg_guard_posted_journal_lines
BEFORE UPDATE OR DELETE ON journal_lines
FOR EACH ROW
EXECUTE FUNCTION fn_guard_posted_journal_lines();

-- ----------------------------------------------------------------------------
-- 3. Row-Level Security (RLS) Tenant Isolation across All ERP Tables
-- ----------------------------------------------------------------------------
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_organizations ON organizations;
CREATE POLICY tenant_isolation_organizations ON organizations
  USING (id = current_setting('app.current_organization_id', true))
  WITH CHECK (id = current_setting('app.current_organization_id', true));

DO $$
DECLARE
  v_table TEXT;
  v_tenant_tables TEXT[] := ARRAY[
    'branches',
    'departments',
    'warehouses',
    'roles',
    'organization_memberships',
    'idempotency_keys',
    'audit_events',
    'outbox_events',
    'accounts',
    'fiscal_periods',
    'journal_entries',
    'journal_lines',
    'stock_items',
    'stock_movements',
    'suppliers',
    'purchase_requisitions',
    'purchase_requisition_lines',
    'purchase_orders',
    'purchase_order_lines',
    'goods_receipts',
    'goods_receipt_lines',
    'supplier_invoices',
    'supplier_invoice_lines',
    'supplier_payments',
    'customers',
    'sales_orders',
    'sales_order_lines',
    'sales_deliveries',
    'sales_delivery_lines',
    'sales_invoices',
    'customer_payments'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', v_table);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY;', v_table);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_%I ON %I;', v_table, v_table);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_%I ON %I USING (organization_id = current_setting(''app.current_organization_id'', true)) WITH CHECK (organization_id = current_setting(''app.current_organization_id'', true));',
      v_table,
      v_table
    );
  END LOOP;
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. Least-Privilege Non-Superuser Application Role (Enforces RLS Strictly)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app_role') THEN
    CREATE ROLE erp_app_role NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END;
$$;

GRANT USAGE ON SCHEMA public TO erp_app_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO erp_app_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO erp_app_role;

-- Enforce append-only privilege revocation at the SQL GRANT layer as well
REVOKE UPDATE, DELETE ON audit_events FROM erp_app_role;
REVOKE UPDATE, DELETE ON stock_movements FROM erp_app_role;
REVOKE UPDATE, DELETE ON goods_receipts FROM erp_app_role;
REVOKE UPDATE, DELETE ON goods_receipt_lines FROM erp_app_role;
REVOKE UPDATE, DELETE ON supplier_payments FROM erp_app_role;
REVOKE UPDATE, DELETE ON sales_deliveries FROM erp_app_role;
REVOKE UPDATE, DELETE ON sales_delivery_lines FROM erp_app_role;
REVOKE UPDATE, DELETE ON customer_payments FROM erp_app_role;
REVOKE UPDATE, DELETE ON idempotency_keys FROM erp_app_role;
REVOKE INSERT, UPDATE, DELETE ON schema_migrations FROM erp_app_role;
