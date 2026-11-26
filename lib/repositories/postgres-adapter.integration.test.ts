import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { PGliteDriver, ErpDomainError } from '../db/postgres-client';
import { runPostgresMigrations, listAppliedMigrations } from '../db/migrator';
import {
  addDecimal4,
  computeVatDecimal4,
  decimal4ToMinorUnits,
  minorUnitsToDecimal4,
  multiplyDecimal4,
} from '../db/money';
import { PostgresErpRepository } from './postgres-adapter';
import { getActiveStorageDriver, resolveErpDomainAdapter } from './factory';

async function createMigratedTestEnv(opts?: { enforceAppRole?: boolean }) {
  const pg = new PGlite();
  const adminDriver = new PGliteDriver(pg);
  const migRes = await runPostgresMigrations(adminDriver);

  const appDriver = opts?.enforceAppRole
    ? new PGliteDriver(pg, { appRole: 'erp_app_role' })
    : adminDriver;
  const repo = new PostgresErpRepository(appDriver);

  return { pg, adminDriver, appDriver, repo, migRes };
}

test('1. PostgreSQL Migrations apply cleanly, are idempotent, and create all domain tables', async () => {
  const { adminDriver, migRes } = await createMigratedTestEnv();
  try {
    assert.deepEqual(migRes.applied, [
      '0001_initial_erp_schema',
      '0002_rls_and_integrity_triggers',
    ]);

    // Re-running migrations must skip already-applied versions cleanly
    const secondRun = await runPostgresMigrations(adminDriver);
    assert.deepEqual(secondRun.applied, []);
    assert.deepEqual(secondRun.skipped, [
      '0001_initial_erp_schema',
      '0002_rls_and_integrity_triggers',
    ]);

    const history = await listAppliedMigrations(adminDriver);
    assert.equal(history.length, 2);

    const tablesRes = await adminDriver.query<{ table_name: string }>(
      `SELECT table_name
         FROM information_schema.tables
        WHERE table_schema = 'public'
        ORDER BY table_name ASC`
    );
    const tables = new Set(tablesRes.rows.map((r) => r.table_name));
    for (const expected of [
      'organizations',
      'accounts',
      'fiscal_periods',
      'journal_entries',
      'journal_lines',
      'stock_items',
      'stock_movements',
      'suppliers',
      'purchase_requisitions',
      'purchase_orders',
      'goods_receipts',
      'supplier_invoices',
      'supplier_payments',
      'customers',
      'sales_orders',
      'sales_deliveries',
      'sales_invoices',
      'customer_payments',
      'idempotency_keys',
      'audit_events',
      'outbox_events',
    ]) {
      assert.ok(tables.has(expected), `Expected PostgreSQL table '${expected}' to exist`);
    }
  } finally {
    await adminDriver.close();
  }
});

test('2. Exact NUMERIC(19,4) Decimal Monetary Arithmetic eliminates IEEE-754 float drift', () => {
  assert.equal(addDecimal4('0.1000', '0.2000'), '0.3000');
  assert.equal(minorUnitsToDecimal4(125050), '1250.5000');
  assert.equal(decimal4ToMinorUnits('1250.5000'), 125050);
  assert.equal(multiplyDecimal4('33.3333', '3.0000'), '99.9999');
  assert.equal(computeVatDecimal4('1000.0000', 1500), '150.0000');
  assert.equal(computeVatDecimal4('333.3300', 1500), '50.0000');
});

test('3. Tenant Isolation: PostgreSQL RLS (erp_app_role) and Composite FKs block cross-tenant access and mutations', async () => {
  const { adminDriver, appDriver, repo } = await createMigratedTestEnv({ enforceAppRole: true });
  try {
    await repo.seedOrganizationTenant({
      organizationId: 'org-alpha',
      name: 'Alpha Industrial PLC',
      legalName: 'Alpha Industrial Manufacturing PLC',
      ownerId: 'usr-alpha-owner',
      branchId: 'br-a-hq',
      branchCode: 'A-HQ',
      branchName: 'Alpha HQ',
      departmentId: 'dept-a-ops',
      departmentCode: 'OPS',
      departmentName: 'Operations',
      warehouseId: 'wh-a-main',
      warehouseCode: 'WH-A1',
      warehouseName: 'Alpha Main Store',
      openFiscalPeriodId: 'fp-a-open',
    });

    await repo.seedOrganizationTenant({
      organizationId: 'org-beta',
      name: 'Beta Trading PLC',
      legalName: 'Beta Trading PLC',
      ownerId: 'usr-beta-owner',
      branchId: 'br-b-hq',
      branchCode: 'B-HQ',
      branchName: 'Beta HQ',
      departmentId: 'dept-b-ops',
      departmentCode: 'OPS',
      departmentName: 'Operations',
      warehouseId: 'wh-b-main',
      warehouseCode: 'WH-B1',
      warehouseName: 'Beta Main Store',
      openFiscalPeriodId: 'fp-b-open',
    });

    await repo.createSupplier({
      organizationId: 'org-alpha',
      idempotencyKey: 'idem-sup-alpha-1',
      code: 'SUP-A1',
      name: 'Alpha Exclusive Supplier',
      tinNumber: '0011223344',
      vatRegistered: true,
      actorId: 'usr-alpha-owner',
      actorName: 'Alpha Owner',
    });

    // Under org-beta RLS context, org-alpha's suppliers and audit events MUST be completely invisible
    const betaVisibleSuppliers = await appDriver.withTenantTransaction('org-beta', async (tx) => {
      const res = await tx.query<{ id: string; organization_id: string }>(
        `SELECT id, organization_id FROM suppliers`
      );
      return res.rows;
    });
    assert.equal(betaVisibleSuppliers.length, 0, 'RLS must hide org-alpha suppliers from org-beta');

    // Direct cross-tenant INSERT while scoped to org-beta must be rejected by PostgreSQL RLS WITH CHECK
    await assert.rejects(
      async () => {
        await appDriver.withTenantTransaction('org-beta', async (tx) => {
          await tx.query(
            `INSERT INTO suppliers (organization_id, id, code, name, tin_number, created_by)
             VALUES ('org-alpha', 'sup-forged', 'FORGED', 'Cross Tenant Injection', '999', 'attacker')`
          );
        });
      },
      (err: unknown) =>
        err instanceof ErpDomainError && err.code === 'TENANT_ISOLATION_DENIED' && err.status === 403
    );

    // Composite FK check: even bypassing RLS as admin, org-beta cannot create a department referencing org-alpha's branch
    await assert.rejects(
      async () => {
        await adminDriver.withTenantTransaction('org-beta', async (tx) => {
          await tx.query(
            `INSERT INTO departments (organization_id, id, branch_id, code, name, created_by)
             VALUES ('org-beta', 'dept-bad-fk', 'br-a-hq', 'BAD', 'Cross Org Branch Link', 'attacker')`
          );
        });
      },
      (err: unknown) => err instanceof ErpDomainError && err.code === 'FOREIGN_KEY_VIOLATION'
    );

    // Append-only audit_events cannot be deleted or mutated under erp_app_role
    await assert.rejects(
      async () => {
        await appDriver.withTenantTransaction('org-alpha', async (tx) => {
          await tx.query(`DELETE FROM audit_events WHERE organization_id = 'org-alpha'`);
        });
      },
      (err: unknown) =>
        err instanceof ErpDomainError &&
        (err.code === 'INSUFFICIENT_DB_PRIVILEGE' || err.code === 'IMMUTABLE_RECORD')
    );
  } finally {
    await adminDriver.close();
  }
});

test('4. Finance: Balanced Journal Posting, Deferred DB Unbalanced Trigger, Closed Period Block, Immutability & Controlled Reversal', async () => {
  const { adminDriver, appDriver, repo } = await createMigratedTestEnv({ enforceAppRole: true });
  try {
    await repo.seedOrganizationTenant({
      organizationId: 'org-fin',
      name: 'Abyssinia Finance PLC',
      legalName: 'Abyssinia Finance PLC',
      ownerId: 'usr-fin-mgr',
      branchId: 'br-hq',
      branchCode: 'HQ',
      branchName: 'HQ',
      departmentId: 'dept-fin',
      departmentCode: 'FIN',
      departmentName: 'Finance',
      warehouseId: 'wh-1',
      warehouseCode: 'WH1',
      warehouseName: 'Main Store',
      openFiscalPeriodId: 'fp-open',
      closedFiscalPeriodId: 'fp-closed',
    });

    // 4a. Post valid balanced journal (Owner capital injection: DR 1020 Bank 500,000.25 / CR 3010 Equity 500,000.25)
    const posted = await repo.postBalancedJournalEntry({
      organizationId: 'org-fin',
      idempotencyKey: 'idem-je-cap-001',
      fiscalPeriodId: 'fp-open',
      entryNumber: 'JE-2026-0001',
      description: 'Initial operating capital deposit',
      currencyCode: 'ETB',
      sourceDocRef: 'BANK-DEP-001',
      actorId: 'usr-fin-mgr',
      actorName: 'Selamawit Bekele',
      lines: [
        { accountCode: '1020', debitAmount: '500000.2500', creditAmount: '0.0000' },
        { accountCode: '3010', debitAmount: '0.0000', creditAmount: '500000.2500' },
      ],
    });
    assert.equal(posted.replayed, false);
    assert.equal(posted.data.totalDebitAmount, '500000.2500');

    // 4b. Unbalanced journal blocked at application layer
    await assert.rejects(
      async () => {
        await repo.postBalancedJournalEntry({
          organizationId: 'org-fin',
          idempotencyKey: 'idem-je-unbal-001',
          fiscalPeriodId: 'fp-open',
          entryNumber: 'JE-2026-BAD1',
          description: 'Out of balance entry',
          currencyCode: 'ETB',
          sourceDocRef: 'BAD-001',
          actorId: 'usr-fin-mgr',
          actorName: 'Selamawit Bekele',
          lines: [
            { accountCode: '1020', debitAmount: '100.0000', creditAmount: '0.0000' },
            { accountCode: '3010', debitAmount: '0.0000', creditAmount: '99.9900' },
          ],
        });
      },
      (err: unknown) => err instanceof ErpDomainError && err.code === 'UNBALANCED_JOURNAL'
    );

    // 4c. Direct raw SQL attempt to post an unbalanced journal is blocked by PostgreSQL deferred constraint trigger!
    await assert.rejects(
      async () => {
        await appDriver.withTenantTransaction('org-fin', async (tx) => {
          await tx.query(
            `INSERT INTO journal_entries (
               organization_id, id, fiscal_period_id, entry_number, description,
               currency_code, exchange_rate, total_debit_amount, total_credit_amount,
               status, source_doc_ref, created_by, posted_by, posted_at
             ) VALUES ('org-fin', 'je-raw-bad', 'fp-open', 'JE-RAW-BAD', 'Bypass attempt',
                       'ETB', 1, 200.0000, 200.0000, 'posted', 'RAW', 'usr-fin-mgr', 'usr-fin-mgr', NOW())`
          );
          await tx.query(
            `INSERT INTO journal_lines (organization_id, journal_entry_id, line_number, account_code, debit_amount, credit_amount)
             VALUES ('org-fin', 'je-raw-bad', 1, '1020', 200.0000, 0.0000),
                    ('org-fin', 'je-raw-bad', 2, '3010', 0.0000, 150.0000)`
          );
        });
      },
      (err: unknown) => err instanceof ErpDomainError && err.code === 'UNBALANCED_JOURNAL'
    );

    // 4d. Posting into closed fiscal period is rejected
    await assert.rejects(
      async () => {
        await repo.postBalancedJournalEntry({
          organizationId: 'org-fin',
          idempotencyKey: 'idem-je-closed-001',
          fiscalPeriodId: 'fp-closed',
          entryNumber: 'JE-2026-CLOSED',
          description: 'Backdated closed period entry',
          currencyCode: 'ETB',
          sourceDocRef: 'CLOSED-001',
          actorId: 'usr-fin-mgr',
          actorName: 'Selamawit Bekele',
          lines: [
            { accountCode: '5010', debitAmount: '50.0000', creditAmount: '0.0000' },
            { accountCode: '1020', debitAmount: '0.0000', creditAmount: '50.0000' },
          ],
        });
      },
      (err: unknown) => err instanceof ErpDomainError && err.code === 'CLOSED_FISCAL_PERIOD'
    );

    // 4e. Posted journal entries and lines are immutable (DB trigger blocks direct UPDATE/DELETE)
    await assert.rejects(
      async () => {
        await appDriver.withTenantTransaction('org-fin', async (tx) => {
          await tx.query(
            `UPDATE journal_entries SET description = 'Tampered' WHERE id = $1`,
            [posted.data.journalEntryId]
          );
        });
      },
      (err: unknown) => err instanceof ErpDomainError && err.code === 'IMMUTABLE_RECORD'
    );

    // 4f. Controlled reversal zeroes out balances cleanly and prevents second reversal
    const reversed = await repo.reverseJournalEntry({
      organizationId: 'org-fin',
      idempotencyKey: 'idem-je-rev-001',
      originalJournalEntryId: posted.data.journalEntryId,
      reversalEntryNumber: 'JE-2026-REV-0001',
      openFiscalPeriodId: 'fp-open',
      reason: 'Duplicate bank deposit slip correction',
      actorId: 'usr-fin-mgr',
      actorName: 'Selamawit Bekele',
    });
    assert.equal(reversed.data.status, 'posted');

    const tb = await repo.getTrialBalance('org-fin');
    assert.equal(tb.balanced, true);
    const bank = tb.accounts.find((a) => a.code === '1020');
    const equity = tb.accounts.find((a) => a.code === '3010');
    assert.equal(bank?.balanceAmount, '0.0000');
    assert.equal(equity?.balanceAmount, '0.0000');

    await assert.rejects(
      async () => {
        await repo.reverseJournalEntry({
          organizationId: 'org-fin',
          idempotencyKey: 'idem-je-rev-002',
          originalJournalEntryId: posted.data.journalEntryId,
          reversalEntryNumber: 'JE-2026-REV-0002',
          openFiscalPeriodId: 'fp-open',
          reason: 'Second reversal attempt',
          actorId: 'usr-fin-mgr',
          actorName: 'Selamawit Bekele',
        });
      },
      (err: unknown) => err instanceof ErpDomainError && err.code === 'INVALID_REVERSAL_STATE'
    );
  } finally {
    await adminDriver.close();
  }
});

test('5. Inventory: Concurrency-Safe Row-Locked Transfers, Weighted Average Cost & Oversell Prevention', async () => {
  const { adminDriver, appDriver, repo } = await createMigratedTestEnv({ enforceAppRole: true });
  try {
    await repo.seedOrganizationTenant({
      organizationId: 'org-inv',
      name: 'Abyssinia Logistics PLC',
      legalName: 'Abyssinia Logistics PLC',
      ownerId: 'usr-wh',
      branchId: 'br-hq',
      branchCode: 'HQ',
      branchName: 'HQ',
      departmentId: 'dept-wh',
      departmentCode: 'WH',
      departmentName: 'Warehouse',
      warehouseId: 'wh-adama',
      warehouseCode: 'WH-ADM',
      warehouseName: 'Adama Plant Store',
      secondaryWarehouse: { id: 'wh-addis', code: 'WH-ADD', name: 'Addis Distribution Hub' },
      openFiscalPeriodId: 'fp-open',
    });

    // Two receipts at different unit costs to verify exact weighted average cost:
    // 60 @ 100.00 = 6,000.00 + 40 @ 150.00 = 6,000.00 => 100 @ 120.0000 = 12,000.0000
    await repo.receiveStock({
      organizationId: 'org-inv',
      idempotencyKey: 'idem-rec-1',
      skuCode: 'PKG-FILM-500',
      name: 'Industrial Stretch Film',
      branchId: 'br-hq',
      warehouseId: 'wh-adama',
      quantity: '60.0000',
      unitCost: '100.0000',
      sourceDocType: 'OpeningStock',
      sourceDocId: 'open-1',
      sourceDocNumber: 'OPEN-001',
      actorId: 'usr-wh',
      actorName: 'Yonas Kebede',
    });
    const rec2 = await repo.receiveStock({
      organizationId: 'org-inv',
      idempotencyKey: 'idem-rec-2',
      skuCode: 'PKG-FILM-500',
      name: 'Industrial Stretch Film',
      branchId: 'br-hq',
      warehouseId: 'wh-adama',
      quantity: '40.0000',
      unitCost: '150.0000',
      sourceDocType: 'OpeningStock',
      sourceDocId: 'open-2',
      sourceDocNumber: 'OPEN-002',
      actorId: 'usr-wh',
      actorName: 'Yonas Kebede',
    });
    assert.equal(rec2.data.newOnHandQty, '100.0000');
    assert.equal(rec2.data.newWeightedAvgCost, '120.0000');
    assert.equal(rec2.data.newTotalValueAmount, '12000.0000');

    // Concurrency test: 5 parallel transfers of 30 units against 100 available units.
    // Exactly 3 must succeed (90 transferred) and 2 must fail with INSUFFICIENT_STOCK.
    const concurrentResults = await Promise.allSettled(
      [1, 2, 3, 4, 5].map((n) =>
        repo.executeAtomicStockTransfer({
          organizationId: 'org-inv',
          idempotencyKey: `idem-xfer-race-${n}`,
          skuCode: 'PKG-FILM-500',
          sourceWarehouseId: 'wh-adama',
          targetWarehouseId: 'wh-addis',
          quantity: '30.0000',
          referenceNumber: `XFER-2026-00${n}`,
          actorId: 'usr-wh',
          actorName: 'Yonas Kebede',
        })
      )
    );

    const succeeded = concurrentResults.filter((r) => r.status === 'fulfilled');
    const failed = concurrentResults.filter((r) => r.status === 'rejected');
    assert.equal(succeeded.length, 3, 'Exactly 3 of 5 concurrent 30-unit transfers should succeed');
    assert.equal(failed.length, 2, 'Remaining 2 transfers must fail without overselling');
    for (const f of failed) {
      assert.ok(f.reason instanceof ErpDomainError && f.reason.code === 'INSUFFICIENT_STOCK');
    }

    const srcBal = await repo.getStockItemBalance('org-inv', 'wh-adama', 'PKG-FILM-500');
    const dstBal = await repo.getStockItemBalance('org-inv', 'wh-addis', 'PKG-FILM-500');
    assert.equal(srcBal?.onHandQty, '10.0000');
    assert.equal(dstBal?.onHandQty, '90.0000');
    assert.equal(dstBal?.weightedAvgCost, '120.0000');
    assert.equal(dstBal?.totalValueAmount, '10800.0000');

    // DB CHECK constraint blocks negative on_hand_qty even via direct SQL
    await assert.rejects(
      async () => {
        await appDriver.withTenantTransaction('org-inv', async (tx) => {
          await tx.query(
            `UPDATE stock_items SET on_hand_qty = -5.0000 WHERE sku_code = 'PKG-FILM-500'`
          );
        });
      },
      (err: unknown) => err instanceof ErpDomainError && err.code === 'CHECK_CONSTRAINT_VIOLATION'
    );
  } finally {
    await adminDriver.close();
  }
});

test('6. Full Procurement-to-Pay (P2P) & Sales Order-to-Cash (O2C) End-to-End with GL Trial Balance & Idempotency', async () => {
  const { adminDriver, repo } = await createMigratedTestEnv({ enforceAppRole: true });
  try {
    const orgId = 'org-e2e';
    await repo.seedOrganizationTenant({
      organizationId: orgId,
      name: 'Abyssinia Manufacturing PLC',
      legalName: 'Abyssinia Industrial & Trading PLC',
      tinNumber: '0042891022',
      ownerId: 'usr-owner',
      branchId: 'br-adama',
      branchCode: 'ADM',
      branchName: 'Adama Plant',
      departmentId: 'dept-prod',
      departmentCode: 'PROD',
      departmentName: 'Production',
      warehouseId: 'wh-adama',
      warehouseCode: 'WH-ADM',
      warehouseName: 'Adama Plant Warehouse',
      openFiscalPeriodId: 'fp-open',
    });

    // Seed opening cash balance (DR 1020 Bank 500,000 / CR 3010 Equity 500,000)
    await repo.postBalancedJournalEntry({
      organizationId: orgId,
      idempotencyKey: 'idem-open-cash',
      fiscalPeriodId: 'fp-open',
      entryNumber: 'JE-OPEN-001',
      description: 'Opening operating bank balance',
      currencyCode: 'ETB',
      sourceDocRef: 'OPEN-CAP',
      actorId: 'usr-owner',
      actorName: 'Dawit Bekele',
      lines: [
        { accountCode: '1020', debitAmount: '500000.0000', creditAmount: '0.0000' },
        { accountCode: '3010', debitAmount: '0.0000', creditAmount: '500000.0000' },
      ],
    });

    // ---------------- P2P WORKFLOW ----------------
    const sup = await repo.createSupplier({
      organizationId: orgId,
      idempotencyKey: 'idem-sup-001',
      code: 'SUP-BNL',
      name: 'Blue Nile Packaging PLC',
      tinNumber: '0033445566',
      vatRegistered: true,
      actorId: 'usr-proc',
      actorName: 'Bereket Alemu',
    });

    const pr = await repo.createPurchaseRequisition({
      organizationId: orgId,
      idempotencyKey: 'idem-pr-001',
      requisitionNumber: 'PR-2026-1001',
      title: 'Procurement of Packaging Film Rolls',
      supplierId: sup.data.supplierId,
      branchId: 'br-adama',
      departmentId: 'dept-prod',
      currencyCode: 'ETB',
      vatRateBps: 1500,
      requesterId: 'usr-proc',
      requesterName: 'Bereket Alemu',
      lines: [
        {
          lineId: 'l-1',
          skuCode: 'PKG-ROLL-400',
          description: 'LDPE Packaging Film Roll',
          unitOfMeasure: 'roll',
          quantity: '100.0000',
          unitPrice: '1000.0000',
        },
      ],
    });
    assert.equal(pr.data.subtotalAmount, '100000.0000');
    assert.equal(pr.data.vatAmount, '15000.0000');
    assert.equal(pr.data.totalAmount, '115000.0000');

    // SoD violation blocked (requester cannot approve own PR)
    await assert.rejects(
      async () => {
        await repo.approvePurchaseRequisition({
          organizationId: orgId,
          idempotencyKey: 'idem-pr-appr-self',
          requisitionId: pr.data.requisitionId,
          approverId: 'usr-proc',
          approverName: 'Bereket Alemu',
        });
      },
      (err: unknown) => err instanceof ErpDomainError && err.code === 'SOD_VIOLATION'
    );

    // Authorized approval by Finance Manager
    await repo.approvePurchaseRequisition({
      organizationId: orgId,
      idempotencyKey: 'idem-pr-appr-ok',
      requisitionId: pr.data.requisitionId,
      approverId: 'usr-fin',
      approverName: 'Selamawit Bekele',
      approverLimitAmount: '250000.0000',
    });

    // Issue PO
    const po = await repo.issuePurchaseOrder({
      organizationId: orgId,
      idempotencyKey: 'idem-po-001',
      requisitionId: pr.data.requisitionId,
      poNumber: 'PO-2026-1001',
      expectedDeliveryDate: '2026-12-05',
      actorId: 'usr-proc',
      actorName: 'Bereket Alemu',
    });

    // Partial GRN (40) + Final GRN (60)
    const grn1 = await repo.postGoodsReceipt({
      organizationId: orgId,
      idempotencyKey: 'idem-grn-001',
      grnNumber: 'GRN-2026-1001',
      journalEntryNumber: 'JE-GRN-1001',
      purchaseOrderId: po.data.purchaseOrderId,
      warehouseId: 'wh-adama',
      fiscalPeriodId: 'fp-open',
      deliveryNoteRef: 'DN-001',
      actorId: 'usr-wh',
      actorName: 'Yonas Kebede',
      lines: [{ poLineId: 'l-1', receivedQty: '40.0000' }],
    });
    assert.equal(grn1.data.poStatus, 'partially_received');

    // Over-receipt (65 > remaining 60) must fail
    await assert.rejects(
      async () => {
        await repo.postGoodsReceipt({
          organizationId: orgId,
          idempotencyKey: 'idem-grn-over',
          grnNumber: 'GRN-2026-OVER',
          journalEntryNumber: 'JE-GRN-OVER',
          purchaseOrderId: po.data.purchaseOrderId,
          warehouseId: 'wh-adama',
          fiscalPeriodId: 'fp-open',
          deliveryNoteRef: 'DN-OVER',
          actorId: 'usr-wh',
          actorName: 'Yonas Kebede',
          lines: [{ poLineId: 'l-1', receivedQty: '65.0000' }],
        });
      },
      (err: unknown) => err instanceof ErpDomainError && err.code === 'OVER_RECEIPT_BLOCKED'
    );

    const grn2 = await repo.postGoodsReceipt({
      organizationId: orgId,
      idempotencyKey: 'idem-grn-002',
      grnNumber: 'GRN-2026-1002',
      journalEntryNumber: 'JE-GRN-1002',
      purchaseOrderId: po.data.purchaseOrderId,
      warehouseId: 'wh-adama',
      fiscalPeriodId: 'fp-open',
      deliveryNoteRef: 'DN-002',
      actorId: 'usr-wh',
      actorName: 'Yonas Kebede',
      lines: [{ poLineId: 'l-1', receivedQty: '60.0000' }],
    });
    assert.equal(grn2.data.poStatus, 'received');

    // Price-variance Supplier Invoice enters variance_hold and cannot be approved
    const heldInv = await repo.createSupplierInvoice({
      organizationId: orgId,
      idempotencyKey: 'idem-sinv-hold',
      invoiceNumber: 'SINV-2026-HOLD',
      supplierInvoiceRef: 'BNL-HOLD-1',
      purchaseOrderId: po.data.purchaseOrderId,
      fiscalPeriodId: 'fp-open',
      actorId: 'usr-fin',
      actorName: 'Selamawit Bekele',
      lines: [{ poLineId: 'l-1', billedQty: '100.0000', unitPrice: '1080.0000' }],
    });
    assert.equal(heldInv.data.status, 'variance_hold');

    await assert.rejects(
      async () => {
        await repo.approveSupplierInvoice({
          organizationId: orgId,
          idempotencyKey: 'idem-sinv-hold-appr',
          supplierInvoiceId: heldInv.data.supplierInvoiceId,
          approverId: 'usr-owner',
          approverName: 'Dawit Bekele',
        });
      },
      (err: unknown) => err instanceof ErpDomainError && err.code === 'THREE_WAY_MATCH_REQUIRED'
    );

    // Matched Supplier Invoice -> SoD Approve -> GL Post -> Payment -> PO Closed
    const matchedInv = await repo.createSupplierInvoice({
      organizationId: orgId,
      idempotencyKey: 'idem-sinv-ok',
      invoiceNumber: 'SINV-2026-1001',
      supplierInvoiceRef: 'BNL-INV-1001',
      purchaseOrderId: po.data.purchaseOrderId,
      fiscalPeriodId: 'fp-open',
      actorId: 'usr-fin',
      actorName: 'Selamawit Bekele',
      lines: [{ poLineId: 'l-1', billedQty: '100.0000', unitPrice: '1000.0000' }],
    });
    assert.equal(matchedInv.data.status, 'matched');

    await repo.approveSupplierInvoice({
      organizationId: orgId,
      idempotencyKey: 'idem-sinv-appr',
      supplierInvoiceId: matchedInv.data.supplierInvoiceId,
      approverId: 'usr-owner',
      approverName: 'Dawit Bekele',
    });

    await repo.postSupplierInvoice({
      organizationId: orgId,
      idempotencyKey: 'idem-sinv-post',
      supplierInvoiceId: matchedInv.data.supplierInvoiceId,
      journalEntryNumber: 'JE-AP-1001',
      actorId: 'usr-fin',
      actorName: 'Selamawit Bekele',
    });

    const spay = await repo.postSupplierPayment({
      organizationId: orgId,
      idempotencyKey: 'idem-spay-001',
      paymentNumber: 'PAY-2026-1001',
      journalEntryNumber: 'JE-PAY-1001',
      supplierInvoiceId: matchedInv.data.supplierInvoiceId,
      fiscalPeriodId: 'fp-open',
      amount: '115000.0000',
      paymentMethod: 'bank_transfer_rtgs',
      bankAccountCode: '1020',
      paymentReference: 'RTGS-991001',
      actorId: 'usr-fin',
      actorName: 'Selamawit Bekele',
    });
    assert.equal(spay.data.invoiceStatus, 'paid');

    // ---------------- SALES ORDER-TO-CASH WORKFLOW ----------------
    const stockItem = await repo.getStockItemBalance(orgId, 'wh-adama', 'PKG-ROLL-400');
    assert.ok(stockItem);
    assert.equal(stockItem.onHandQty, '100.0000');

    const cust = await repo.createCustomer({
      organizationId: orgId,
      idempotencyKey: 'idem-cust-001',
      code: 'CUST-ETH-01',
      name: 'Rift Valley Beverage Bottlers',
      tinNumber: '0077889900',
      creditLimitAmount: '150000.0000',
      actorId: 'usr-sales',
      actorName: 'Hanna Tesfaye',
    });

    // Credit limit violation blocked (100 * 1500 + 15% VAT = 172,500 > 150,000 limit)
    await assert.rejects(
      async () => {
        await repo.createSalesOrder({
          organizationId: orgId,
          idempotencyKey: 'idem-so-credit-fail',
          orderNumber: 'SO-2026-OVER',
          customerId: cust.data.customerId,
          branchId: 'br-adama',
          warehouseId: 'wh-adama',
          currencyCode: 'ETB',
          vatRateBps: 1500,
          actorId: 'usr-sales',
          actorName: 'Hanna Tesfaye',
          lines: [
            {
              lineId: 'sol-1',
              stockItemId: stockItem.id,
              description: 'LDPE Packaging Film Roll',
              orderedQty: '100.0000',
              unitPrice: '1500.0000',
            },
          ],
        });
      },
      (err: unknown) => err instanceof ErpDomainError && err.code === 'CREDIT_LIMIT_EXCEEDED'
    );

    // Confirm valid Sales Order: 60 rolls @ 1,500 = 90,000 + 13,500 VAT = 103,500 ETB
    const so = await repo.createSalesOrder({
      organizationId: orgId,
      idempotencyKey: 'idem-so-001',
      orderNumber: 'SO-2026-2001',
      customerId: cust.data.customerId,
      branchId: 'br-adama',
      warehouseId: 'wh-adama',
      currencyCode: 'ETB',
      vatRateBps: 1500,
      actorId: 'usr-sales',
      actorName: 'Hanna Tesfaye',
      lines: [
        {
          lineId: 'sol-1',
          stockItemId: stockItem.id,
          description: 'LDPE Packaging Film Roll',
          orderedQty: '60.0000',
          unitPrice: '1500.0000',
        },
      ],
    });
    assert.equal(so.data.totalAmount, '103500.0000');

    // Verify atomic stock reservation (100 on hand, 60 reserved, 40 available)
    const afterReserve = await repo.getStockItemBalance(orgId, 'wh-adama', 'PKG-ROLL-400');
    assert.equal(afterReserve?.reservedQty, '60.0000');
    assert.equal(afterReserve?.availableQty, '40.0000');

    // Dispatch Sales Delivery -> Releases reservation, issues 60 units, posts COGS 60,000 (DR 5020 / CR 1210)
    const delivery = await repo.postSalesDelivery({
      organizationId: orgId,
      idempotencyKey: 'idem-del-001',
      deliveryNumber: 'DEL-2026-2001',
      cogsJournalEntryNumber: 'JE-COGS-2001',
      salesOrderId: so.data.salesOrderId,
      fiscalPeriodId: 'fp-open',
      actorId: 'usr-wh',
      actorName: 'Yonas Kebede',
      lines: [{ soLineId: 'sol-1', deliveredQty: '60.0000' }],
    });
    assert.equal(delivery.data.totalCogsAmount, '60000.0000');
    assert.equal(delivery.data.orderStatus, 'delivered');

    const afterDelivery = await repo.getStockItemBalance(orgId, 'wh-adama', 'PKG-ROLL-400');
    assert.equal(afterDelivery?.onHandQty, '40.0000');
    assert.equal(afterDelivery?.reservedQty, '0.0000');
    assert.equal(afterDelivery?.totalValueAmount, '40000.0000');

    // Post Sales Invoice (DR 1110 AR 103,500 / CR 4010 Revenue 90,000 + CR 2150 VAT Output 13,500)
    const arInv = await repo.postSalesInvoice({
      organizationId: orgId,
      idempotencyKey: 'idem-arinv-001',
      invoiceNumber: 'INV-2026-2001',
      journalEntryNumber: 'JE-AR-2001',
      salesOrderId: so.data.salesOrderId,
      fiscalPeriodId: 'fp-open',
      actorId: 'usr-fin',
      actorName: 'Selamawit Bekele',
    });
    assert.equal(arInv.data.totalAmount, '103500.0000');

    // Record Customer Payment (DR 1020 Bank 103,500 / CR 1110 AR 103,500) -> Closes Sales Order
    const rcpt = await repo.postCustomerPayment({
      organizationId: orgId,
      idempotencyKey: 'idem-rcpt-001',
      receiptNumber: 'RCPT-2026-2001',
      journalEntryNumber: 'JE-RCPT-2001',
      salesInvoiceId: arInv.data.salesInvoiceId,
      fiscalPeriodId: 'fp-open',
      amount: '103500.0000',
      paymentMethod: 'bank_transfer_rtgs',
      bankAccountCode: '1020',
      paymentReference: 'CUST-RTGS-2001',
      actorId: 'usr-fin',
      actorName: 'Selamawit Bekele',
    });
    assert.equal(rcpt.data.invoiceStatus, 'paid');
    assert.equal(rcpt.data.orderStatus, 'closed');

    // ---------------- IDEMPOTENCY REPLAY & CONFLICT CHECKS ----------------
    const replayedRcpt = await repo.postCustomerPayment({
      organizationId: orgId,
      idempotencyKey: 'idem-rcpt-001',
      receiptNumber: 'RCPT-2026-2001',
      journalEntryNumber: 'JE-RCPT-2001',
      salesInvoiceId: arInv.data.salesInvoiceId,
      fiscalPeriodId: 'fp-open',
      amount: '103500.0000',
      paymentMethod: 'bank_transfer_rtgs',
      bankAccountCode: '1020',
      paymentReference: 'CUST-RTGS-2001',
      actorId: 'usr-fin',
      actorName: 'Selamawit Bekele',
    });
    assert.equal(replayedRcpt.replayed, true);
    assert.equal(replayedRcpt.data.receiptId, rcpt.data.receiptId);

    // Same idempotency key with DIFFERENT amount must fail with IDEMPOTENCY_CONFLICT (409)
    await assert.rejects(
      async () => {
        await repo.postCustomerPayment({
          organizationId: orgId,
          idempotencyKey: 'idem-rcpt-001',
          receiptNumber: 'RCPT-2026-2001',
          journalEntryNumber: 'JE-RCPT-2001',
          salesInvoiceId: arInv.data.salesInvoiceId,
          fiscalPeriodId: 'fp-open',
          amount: '50000.0000',
          paymentMethod: 'bank_transfer_rtgs',
          bankAccountCode: '1020',
          paymentReference: 'CUST-RTGS-2001',
          actorId: 'usr-fin',
          actorName: 'Selamawit Bekele',
        });
      },
      (err: unknown) => err instanceof ErpDomainError && err.code === 'IDEMPOTENCY_CONFLICT' && err.status === 409
    );

    // ---------------- FINAL TRIAL BALANCE & AUDIT HASH CHAIN ----------------
    const tb = await repo.getTrialBalance(orgId);
    assert.equal(tb.balanced, true, 'Full P2P + O2C General Ledger Trial Balance must balance exactly');
    const bal = (code: string) => tb.accounts.find((a) => a.code === code)?.balanceAmount;
    assert.equal(bal('1020'), '488500.0000'); // 500,000 - 115,000 + 103,500
    assert.equal(bal('1110'), '0.0000');      // AR settled
    assert.equal(bal('1150'), '15000.0000');  // VAT Input
    assert.equal(bal('1210'), '40000.0000');  // Remaining 40 rolls @ 1,000
    assert.equal(bal('2010'), '0.0000');      // AP settled
    assert.equal(bal('2020'), '0.0000');      // GRNI cleared
    assert.equal(bal('2150'), '13500.0000');  // VAT Output
    assert.equal(bal('3010'), '500000.0000'); // Equity
    assert.equal(bal('4010'), '90000.0000');  // Revenue
    assert.equal(bal('5020'), '60000.0000');  // COGS

    const auditChain = await repo.verifyAuditHashChain(orgId);
    assert.equal(auditChain.valid, true);
    assert.ok(auditChain.checkedCount >= 12);
  } finally {
    await adminDriver.close();
  }
});

test('7. Replaceable Repository Factory preserves Firebase prototype by default and switches cleanly to PostgreSQL', async () => {
  assert.equal(getActiveStorageDriver({} as NodeJS.ProcessEnv), 'firebase');
  assert.equal(getActiveStorageDriver({ ERP_STORAGE_DRIVER: 'firebase' } as unknown as NodeJS.ProcessEnv), 'firebase');
  assert.equal(getActiveStorageDriver({ ERP_STORAGE_DRIVER: 'postgres' } as unknown as NodeJS.ProcessEnv), 'postgres');

  const fbAdapter = resolveErpDomainAdapter({ driverOverride: 'firebase' });
  assert.equal(fbAdapter.driver, 'firebase');
  assert.equal(fbAdapter.supportsNativeRls, false);

  const { adminDriver } = await createMigratedTestEnv();
  try {
    const pgAdapter = resolveErpDomainAdapter({
      driverOverride: 'postgres',
      sqlDriver: adminDriver,
    });
    assert.equal(pgAdapter.driver, 'postgres');
    assert.equal(pgAdapter.supportsNativeRls, true);
    assert.equal(pgAdapter.supportsRowLocking, true);
  } finally {
    await adminDriver.close();
  }
});
