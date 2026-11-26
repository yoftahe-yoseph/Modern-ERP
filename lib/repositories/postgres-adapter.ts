import { randomUUID } from 'node:crypto';
import type { CurrencyCode, ThreeWayMatchLineDiagnostic, ThreeWayMatchResult } from '../erp/types';
import {
  addDecimal4,
  compareDecimal4,
  computeVatDecimal4,
  computeWeightedAvgCostDecimal4,
  decimal4ToMinorUnits,
  formatScaledToDecimal4,
  hashPayload,
  multiplyDecimal4,
  parseDecimal4ToScaled,
  sha256Hex,
  subDecimal4,
  sumDecimal4,
} from '../db/money';
import {
  ErpDomainError,
  type SqlDatabaseDriver,
  type SqlQueryable,
} from '../db/postgres-client';
import type {
  AccountBalanceRow,
  DecimalJournalLineInput,
  ErpDomainAdapter,
  FinanceDomainRepository,
  IdempotentResult,
  InventoryDomainRepository,
  PostJournalInput,
  PostedJournalResult,
  ReverseJournalInput,
  StockReceiptInput,
  StockReceiptResult,
  StockTransferInput,
  StockTransferResult,
} from './contracts';

const GENESIS_HASH = '0'.repeat(64);
const PRICE_TOLERANCE_BPS = 50; // ±0.50% tolerance for 3-way invoice matching

export interface SeedTenantInput {
  organizationId: string;
  name: string;
  legalName: string;
  tinNumber?: string;
  vatNumber?: string;
  currencyCode?: CurrencyCode;
  ownerId: string;
  branchId: string;
  branchCode: string;
  branchName: string;
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  warehouseId: string;
  warehouseCode: string;
  warehouseName: string;
  secondaryWarehouse?: { id: string; code: string; name: string };
  openFiscalPeriodId: string;
  closedFiscalPeriodId?: string;
}

export interface CreateSupplierPgInput {
  organizationId: string;
  idempotencyKey: string;
  code: string;
  name: string;
  tinNumber: string;
  vatRegistered: boolean;
  email?: string;
  phone?: string;
  city?: string;
  paymentTermsDays?: number;
  bankName?: string;
  bankAccountMasked?: string;
  actorId: string;
  actorName: string;
}

export interface CreateRequisitionPgInput {
  organizationId: string;
  idempotencyKey: string;
  requisitionNumber: string;
  title: string;
  justification?: string;
  supplierId: string;
  branchId: string;
  departmentId: string;
  costCenterCode?: string;
  currencyCode: CurrencyCode;
  vatRateBps: number;
  requesterId: string;
  requesterName: string;
  lines: Array<{
    lineId: string;
    skuCode: string;
    description: string;
    unitOfMeasure?: string;
    quantity: string;
    unitPrice: string;
  }>;
}

export interface ApproveRequisitionPgInput {
  organizationId: string;
  idempotencyKey: string;
  requisitionId: string;
  approverId: string;
  approverName: string;
  approverLimitAmount?: string;
  decisionReason?: string;
}

export interface IssuePurchaseOrderPgInput {
  organizationId: string;
  idempotencyKey: string;
  requisitionId: string;
  poNumber: string;
  expectedDeliveryDate: string;
  actorId: string;
  actorName: string;
}

export interface PostGoodsReceiptPgInput {
  organizationId: string;
  idempotencyKey: string;
  grnNumber: string;
  journalEntryNumber: string;
  purchaseOrderId: string;
  warehouseId: string;
  fiscalPeriodId: string;
  deliveryNoteRef: string;
  actorId: string;
  actorName: string;
  lines: Array<{ poLineId: string; receivedQty: string }>;
}

export interface CreateSupplierInvoicePgInput {
  organizationId: string;
  idempotencyKey: string;
  invoiceNumber: string;
  supplierInvoiceRef: string;
  purchaseOrderId: string;
  fiscalPeriodId: string;
  actorId: string;
  actorName: string;
  lines: Array<{ poLineId: string; billedQty: string; unitPrice: string }>;
}

export interface ApproveSupplierInvoicePgInput {
  organizationId: string;
  idempotencyKey: string;
  supplierInvoiceId: string;
  approverId: string;
  approverName: string;
}

export interface PostSupplierInvoicePgInput {
  organizationId: string;
  idempotencyKey: string;
  supplierInvoiceId: string;
  journalEntryNumber: string;
  actorId: string;
  actorName: string;
}

export interface PostSupplierPaymentPgInput {
  organizationId: string;
  idempotencyKey: string;
  paymentNumber: string;
  journalEntryNumber: string;
  supplierInvoiceId: string;
  fiscalPeriodId: string;
  amount: string;
  paymentMethod: 'bank_transfer_rtgs' | 'cheque' | 'letter_of_credit';
  bankAccountCode: string;
  paymentReference: string;
  actorId: string;
  actorName: string;
}

export interface CreateCustomerPgInput {
  organizationId: string;
  idempotencyKey: string;
  code: string;
  name: string;
  tinNumber?: string;
  vatRegistered?: boolean;
  email?: string;
  phone?: string;
  city?: string;
  creditLimitAmount: string;
  paymentTermsDays?: number;
  actorId: string;
  actorName: string;
}

export interface CreateSalesOrderPgInput {
  organizationId: string;
  idempotencyKey: string;
  orderNumber: string;
  customerId: string;
  branchId: string;
  warehouseId: string;
  currencyCode: CurrencyCode;
  vatRateBps: number;
  actorId: string;
  actorName: string;
  lines: Array<{
    lineId: string;
    stockItemId: string;
    description: string;
    orderedQty: string;
    unitPrice: string;
  }>;
}

export interface PostSalesDeliveryPgInput {
  organizationId: string;
  idempotencyKey: string;
  deliveryNumber: string;
  cogsJournalEntryNumber: string;
  salesOrderId: string;
  fiscalPeriodId: string;
  actorId: string;
  actorName: string;
  lines: Array<{ soLineId: string; deliveredQty: string }>;
}

export interface PostSalesInvoicePgInput {
  organizationId: string;
  idempotencyKey: string;
  invoiceNumber: string;
  journalEntryNumber: string;
  salesOrderId: string;
  fiscalPeriodId: string;
  actorId: string;
  actorName: string;
}

export interface PostCustomerPaymentPgInput {
  organizationId: string;
  idempotencyKey: string;
  receiptNumber: string;
  journalEntryNumber: string;
  salesInvoiceId: string;
  fiscalPeriodId: string;
  amount: string;
  paymentMethod: 'bank_transfer_rtgs' | 'cheque' | 'cash' | 'mobile_money';
  bankAccountCode: string;
  paymentReference: string;
  actorId: string;
  actorName: string;
}

const DEFAULT_COA: Array<{
  code: string;
  name: string;
  category: 'Asset' | 'Liability' | 'Equity' | 'Revenue' | 'Expense';
  normalBalance: 'debit' | 'credit';
}> = [
  { code: '1010', name: 'Cash on Hand — ETB', category: 'Asset', normalBalance: 'debit' },
  { code: '1020', name: 'Operating Bank Account — ETB', category: 'Asset', normalBalance: 'debit' },
  { code: '1110', name: 'Accounts Receivable — Trade Customers', category: 'Asset', normalBalance: 'debit' },
  { code: '1150', name: 'VAT Input Receivable (15%)', category: 'Asset', normalBalance: 'debit' },
  { code: '1210', name: 'Inventory — Raw Materials & Finished Goods', category: 'Asset', normalBalance: 'debit' },
  { code: '2010', name: 'Accounts Payable — Trade Suppliers', category: 'Liability', normalBalance: 'credit' },
  { code: '2020', name: 'Goods Received Not Invoiced (GRNI Clearing)', category: 'Liability', normalBalance: 'credit' },
  { code: '2150', name: 'VAT Output Payable (15%)', category: 'Liability', normalBalance: 'credit' },
  { code: '3010', name: 'Owner Capital & Retained Earnings', category: 'Equity', normalBalance: 'credit' },
  { code: '4010', name: 'Operating Sales Revenue', category: 'Revenue', normalBalance: 'credit' },
  { code: '5010', name: 'Operating Expenses', category: 'Expense', normalBalance: 'debit' },
  { code: '5020', name: 'Cost of Goods Sold (COGS)', category: 'Expense', normalBalance: 'debit' },
];

/**
 * Production PostgreSQL ERP Repository Adapter across Finance, Inventory, Procurement, and Sales.
 *
 * Guarantees:
 * - Every call runs inside an ACID PostgreSQL transaction with transaction-local tenant RLS
 *   (`set_config('app.current_organization_id', $1, true)`).
 * - Monetary columns use exact NUMERIC(19,4) strings backed by BigInt fixed-point math.
 * - Balanced double-entry journals verified both in-transaction and by deferred PostgreSQL triggers.
 * - Stock mutations use deterministic sorted `SELECT ... FOR UPDATE` row locks + `CHECK` constraints.
 * - Idempotency keys store SHA-256 request fingerprints and cached responses inside the same transaction.
 * - Every mutation appends a hash-chained `audit_events` row and a transactional `outbox_events` row.
 */
export class PostgresErpRepository implements ErpDomainAdapter {
  readonly driver = 'postgres' as const;
  readonly supportsNativeRls = true;
  readonly supportsRowLocking = true;
  readonly finance: FinanceDomainRepository;
  readonly inventory: InventoryDomainRepository;

  constructor(private readonly db: SqlDatabaseDriver) {
    this.finance = {
      postBalancedJournalEntry: (input) => this.postBalancedJournalEntry(input),
      reverseJournalEntry: (input) => this.reverseJournalEntry(input),
      getAccountBalances: (orgId) => this.getAccountBalances(orgId),
      getTrialBalance: (orgId) => this.getTrialBalance(orgId),
    };
    this.inventory = {
      receiveStock: (input) => this.receiveStock(input),
      executeAtomicStockTransfer: (input) => this.executeAtomicStockTransfer(input),
      getStockItemBalance: (orgId, warehouseId, skuCode) =>
        this.getStockItemBalance(orgId, warehouseId, skuCode),
    };
  }

  // ==========================================================================
  // Internal Transaction Primitives (Idempotency, Audit Hash Chain, GL Posting)
  // ==========================================================================

  private async runIdempotentTx<T>(params: {
    organizationId: string;
    idempotencyKey: string;
    action: string;
    actorId: string;
    requestPayload: unknown;
    isolationLevel?: 'READ COMMITTED' | 'REPEATABLE READ' | 'SERIALIZABLE';
    execute: (tx: SqlQueryable) => Promise<{
      data: T;
      resourceType: string;
      resourceId: string;
    }>;
  }): Promise<IdempotentResult<T>> {
    if (!params.idempotencyKey || params.idempotencyKey.trim().length < 6) {
      throw new ErpDomainError(
        'INVALID_IDEMPOTENCY_KEY',
        'Idempotency key must be at least 6 characters.',
        400
      );
    }

    const requestHash = hashPayload({
      action: params.action,
      organizationId: params.organizationId,
      payload: params.requestPayload,
    });

    return this.db.withTenantTransaction(
      params.organizationId,
      async (tx) => {
        // Serialize concurrent callers for the same (organization_id, idempotency_key) even before
        // the row exists, without requiring UPDATE privilege on append-only idempotency_keys.
        await tx.query(
          `SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`,
          [params.organizationId, params.idempotencyKey]
        );

        const existing = await tx.query<{
          request_hash: string;
          response_payload: T;
        }>(
          `SELECT request_hash, response_payload
             FROM idempotency_keys
            WHERE organization_id = $1 AND idempotency_key = $2`,
          [params.organizationId, params.idempotencyKey]
        );

        if (existing.rows.length > 0) {
          const row = existing.rows[0];
          if (row.request_hash !== requestHash) {
            throw new ErpDomainError(
              'IDEMPOTENCY_CONFLICT',
              `Idempotency key '${params.idempotencyKey}' was already used with a different request payload.`,
              409
            );
          }
          return {
            data: row.response_payload,
            replayed: true,
            idempotencyKey: params.idempotencyKey,
          };
        }

        const { data, resourceType, resourceId } = await params.execute(tx);

        await tx.query(
          `INSERT INTO idempotency_keys (
             organization_id, idempotency_key, action, actor_id,
             request_hash, resource_type, resource_id, response_payload
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
          [
            params.organizationId,
            params.idempotencyKey,
            params.action,
            params.actorId,
            requestHash,
            resourceType,
            resourceId,
            JSON.stringify(data),
          ]
        );

        return {
          data,
          replayed: false,
          idempotencyKey: params.idempotencyKey,
        };
      },
      { isolationLevel: params.isolationLevel }
    );
  }

  private async appendAuditAndOutbox(
    tx: SqlQueryable,
    params: {
      organizationId: string;
      actorId: string;
      actorName: string;
      action: string;
      resourceType: string;
      resourceId: string;
      outcome: 'success' | 'denied' | 'failure';
      summary: string;
      changeSummary?: Record<string, unknown>;
      outboxPayload?: Record<string, unknown>;
    }
  ): Promise<{ auditEventId: string; outboxEventId: string; eventHash: string }> {
    const prevRes = await tx.query<{ event_hash: string }>(
      `SELECT event_hash
         FROM audit_events
        WHERE organization_id = $1
        ORDER BY event_seq DESC
        LIMIT 1`,
      [params.organizationId]
    );
    const prevHash = prevRes.rows[0]?.event_hash ?? GENESIS_HASH;
    const auditEventId = `evt-${randomUUID()}`;
    const outboxEventId = `obx-${randomUUID()}`;
    const correlationId = `corr-${randomUUID().slice(0, 16)}`;

    const eventHash = sha256Hex(
      [
        prevHash,
        params.organizationId,
        auditEventId,
        params.actorId,
        params.action,
        params.resourceType,
        params.resourceId,
        params.outcome,
        params.summary,
      ].join('|')
    );

    await tx.query(
      `INSERT INTO audit_events (
         organization_id, id, actor_id, actor_name, action, resource_type,
         resource_id, outcome, correlation_id, summary, change_summary, prev_hash, event_hash
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13)`,
      [
        params.organizationId,
        auditEventId,
        params.actorId,
        params.actorName.slice(0, 120),
        params.action.slice(0, 80),
        params.resourceType.slice(0, 64),
        params.resourceId.slice(0, 128),
        params.outcome,
        correlationId,
        params.summary.slice(0, 500),
        params.changeSummary ? JSON.stringify(params.changeSummary) : null,
        prevHash,
        eventHash,
      ]
    );

    await tx.query(
      `INSERT INTO outbox_events (
         organization_id, id, event_type, aggregate_type, aggregate_id, payload
       ) VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [
        params.organizationId,
        outboxEventId,
        params.action,
        params.resourceType,
        params.resourceId,
        JSON.stringify({
          auditEventId,
          correlationId,
          actorId: params.actorId,
          ...(params.outboxPayload ?? {}),
        }),
      ]
    );

    return { auditEventId, outboxEventId, eventHash };
  }

  private async postJournalInsideTx(
    tx: SqlQueryable,
    params: {
      organizationId: string;
      fiscalPeriodId: string;
      entryNumber: string;
      description: string;
      currencyCode: CurrencyCode;
      exchangeRate?: string;
      sourceDocType: string;
      sourceDocId?: string;
      sourceDocRef: string;
      idempotencyKey?: string;
      actorId: string;
      actorName: string;
      lines: DecimalJournalLineInput[];
    }
  ): Promise<PostedJournalResult> {
    if (!params.lines || params.lines.length < 2) {
      throw new ErpDomainError(
        'UNBALANCED_JOURNAL',
        'Double-entry journal requires at least 2 lines.',
        422
      );
    }

    const periodRes = await tx.query<{ id: string; status: string; name: string }>(
      `SELECT id, status, name
         FROM fiscal_periods
        WHERE organization_id = $1 AND id = $2
        FOR SHARE`,
      [params.organizationId, params.fiscalPeriodId]
    );
    if (periodRes.rows.length === 0) {
      throw new ErpDomainError(
        'FISCAL_PERIOD_NOT_FOUND',
        `Fiscal period '${params.fiscalPeriodId}' not found in organization.`,
        404
      );
    }
    if (periodRes.rows[0].status !== 'open') {
      throw new ErpDomainError(
        'CLOSED_FISCAL_PERIOD',
        `Fiscal period '${periodRes.rows[0].name}' is ${periodRes.rows[0].status}. Posting is prohibited.`,
        422
      );
    }

    let totalDebitScaled = BigInt(0);
    let totalCreditScaled = BigInt(0);
    const normalizedLines = params.lines.map((line, idx) => {
      const dr = parseDecimal4ToScaled(line.debitAmount);
      const cr = parseDecimal4ToScaled(line.creditAmount);
      if (dr < BigInt(0) || cr < BigInt(0)) {
        throw new ErpDomainError('INVALID_JOURNAL_LINE', `Line ${idx + 1}: negative amounts are forbidden.`, 422);
      }
      if ((dr > BigInt(0) && cr > BigInt(0)) || (dr === BigInt(0) && cr === BigInt(0))) {
        throw new ErpDomainError(
          'INVALID_JOURNAL_LINE',
          `Line ${idx + 1}: must contain strictly either a positive debit or a positive credit.`,
          422
        );
      }
      totalDebitScaled += dr;
      totalCreditScaled += cr;
      return {
        lineNumber: idx + 1,
        accountCode: line.accountCode,
        costCenterCode: line.costCenterCode ?? null,
        debitAmount: formatScaledToDecimal4(dr),
        creditAmount: formatScaledToDecimal4(cr),
        memo: line.memo ?? null,
        debitScaled: dr,
        creditScaled: cr,
      };
    });

    if (totalDebitScaled <= BigInt(0) || totalDebitScaled !== totalCreditScaled) {
      throw new ErpDomainError(
        'UNBALANCED_JOURNAL',
        `Journal entry '${params.entryNumber}' is out of balance (DR ${formatScaledToDecimal4(totalDebitScaled)} vs CR ${formatScaledToDecimal4(totalCreditScaled)}).`,
        422
      );
    }

    const totalAmountStr = formatScaledToDecimal4(totalDebitScaled);
    const journalEntryId = `je-${randomUUID()}`;

    // Lock referenced accounts in deterministic sorted order to avoid deadlocks
    const distinctCodes = Array.from(new Set(normalizedLines.map((l) => l.accountCode))).sort();
    const acctRes = await tx.query<{
      code: string;
      normal_balance: 'debit' | 'credit';
      balance_amount: string;
      status: string;
    }>(
      `SELECT code, normal_balance, balance_amount, status
         FROM accounts
        WHERE organization_id = $1 AND code = ANY($2::varchar[])
        ORDER BY code ASC
        FOR UPDATE`,
      [params.organizationId, distinctCodes]
    );
    const acctMap = new Map(acctRes.rows.map((a) => [a.code, a]));
    for (const code of distinctCodes) {
      const acct = acctMap.get(code);
      if (!acct) {
        throw new ErpDomainError('ACCOUNT_NOT_FOUND', `GL Account '${code}' does not exist.`, 422);
      }
      if (acct.status !== 'active') {
        throw new ErpDomainError('ACCOUNT_INACTIVE', `GL Account '${code}' is inactive.`, 422);
      }
    }

    const insertedHeader = await tx.query<{ ledger_seq: string }>(
      `INSERT INTO journal_entries (
         organization_id, id, fiscal_period_id, entry_number, description,
         currency_code, exchange_rate, total_debit_amount, total_credit_amount,
         status, source_doc_type, source_doc_id, source_doc_ref,
         idempotency_key, created_by, posted_by, posted_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'posted', $10, $11, $12, $13, $14, $14, NOW())
       RETURNING ledger_seq::text`,
      [
        params.organizationId,
        journalEntryId,
        params.fiscalPeriodId,
        params.entryNumber.slice(0, 40),
        params.description.slice(0, 300),
        params.currencyCode,
        params.exchangeRate ?? '1.000000',
        totalAmountStr,
        totalAmountStr,
        params.sourceDocType.slice(0, 48),
        params.sourceDocId ?? null,
        params.sourceDocRef.slice(0, 80),
        params.idempotencyKey ?? null,
        params.actorId,
      ]
    );

    const deltaByAccount = new Map<string, bigint>();
    for (const line of normalizedLines) {
      await tx.query(
        `INSERT INTO journal_lines (
           organization_id, journal_entry_id, line_number, account_code,
           cost_center_code, debit_amount, credit_amount, memo
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          params.organizationId,
          journalEntryId,
          line.lineNumber,
          line.accountCode,
          line.costCenterCode,
          line.debitAmount,
          line.creditAmount,
          line.memo,
        ]
      );

      const acct = acctMap.get(line.accountCode)!;
      const lineDelta =
        acct.normal_balance === 'debit'
          ? line.debitScaled - line.creditScaled
          : line.creditScaled - line.debitScaled;
      deltaByAccount.set(line.accountCode, (deltaByAccount.get(line.accountCode) ?? BigInt(0)) + lineDelta);
    }

    for (const code of distinctCodes) {
      const delta = deltaByAccount.get(code) ?? BigInt(0);
      if (delta !== BigInt(0)) {
        const acct = acctMap.get(code)!;
        const nextBalance = formatScaledToDecimal4(parseDecimal4ToScaled(acct.balance_amount) + delta);
        await tx.query(
          `UPDATE accounts
              SET balance_amount = $1, updated_at = NOW()
            WHERE organization_id = $2 AND code = $3`,
          [nextBalance, params.organizationId, code]
        );
      }
    }

    const { auditEventId, outboxEventId } = await this.appendAuditAndOutbox(tx, {
      organizationId: params.organizationId,
      actorId: params.actorId,
      actorName: params.actorName,
      action: 'finance.journal.posted',
      resourceType: 'JournalEntry',
      resourceId: journalEntryId,
      outcome: 'success',
      summary: `Posted balanced journal ${params.entryNumber} (${totalAmountStr} ${params.currencyCode}) ref ${params.sourceDocRef}.`,
      outboxPayload: {
        entryNumber: params.entryNumber,
        totalAmount: totalAmountStr,
        sourceDocRef: params.sourceDocRef,
      },
    });

    return {
      journalEntryId,
      entryNumber: params.entryNumber,
      ledgerSeq: insertedHeader.rows[0].ledger_seq,
      totalDebitAmount: totalAmountStr,
      totalCreditAmount: totalAmountStr,
      status: 'posted',
      auditEventId,
      outboxEventId,
    };
  }

  // ==========================================================================
  // 0. Tenant Bootstrap (Organizations, Branches, Warehouses, COA, Periods)
  // ==========================================================================

  async seedOrganizationTenant(input: SeedTenantInput): Promise<void> {
    await this.db.withTenantTransaction(input.organizationId, async (tx) => {
      await tx.query(
        `INSERT INTO organizations (
           id, name, legal_name, tin_number, vat_number, currency_code, owner_id, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'active')
         ON CONFLICT (id) DO NOTHING`,
        [
          input.organizationId,
          input.name,
          input.legalName,
          input.tinNumber ?? '',
          input.vatNumber ?? '',
          input.currencyCode ?? 'ETB',
          input.ownerId,
        ]
      );

      await tx.query(
        `INSERT INTO branches (
           organization_id, id, code, name, is_headquarters, status, created_by
         ) VALUES ($1, $2, $3, $4, TRUE, 'active', $5)
         ON CONFLICT (organization_id, id) DO NOTHING`,
        [input.organizationId, input.branchId, input.branchCode, input.branchName, input.ownerId]
      );

      await tx.query(
        `INSERT INTO departments (
           organization_id, id, branch_id, code, name, cost_center_code, status, created_by
         ) VALUES ($1, $2, $3, $4, $5, $4, 'active', $6)
         ON CONFLICT (organization_id, id) DO NOTHING`,
        [
          input.organizationId,
          input.departmentId,
          input.branchId,
          input.departmentCode,
          input.departmentName,
          input.ownerId,
        ]
      );

      await tx.query(
        `INSERT INTO warehouses (
           organization_id, id, branch_id, code, name, status, created_by
         ) VALUES ($1, $2, $3, $4, $5, 'active', $6)
         ON CONFLICT (organization_id, id) DO NOTHING`,
        [
          input.organizationId,
          input.warehouseId,
          input.branchId,
          input.warehouseCode,
          input.warehouseName,
          input.ownerId,
        ]
      );

      if (input.secondaryWarehouse) {
        await tx.query(
          `INSERT INTO warehouses (
             organization_id, id, branch_id, code, name, status, created_by
           ) VALUES ($1, $2, $3, $4, $5, 'active', $6)
           ON CONFLICT (organization_id, id) DO NOTHING`,
          [
            input.organizationId,
            input.secondaryWarehouse.id,
            input.branchId,
            input.secondaryWarehouse.code,
            input.secondaryWarehouse.name,
            input.ownerId,
          ]
        );
      }

      for (const acct of DEFAULT_COA) {
        await tx.query(
          `INSERT INTO accounts (
             organization_id, code, name, category, normal_balance, balance_amount, status
           ) VALUES ($1, $2, $3, $4, $5, 0.0000, 'active')
           ON CONFLICT (organization_id, code) DO NOTHING`,
          [input.organizationId, acct.code, acct.name, acct.category, acct.normalBalance]
        );
      }

      await tx.query(
        `INSERT INTO fiscal_periods (
           organization_id, id, code, name, start_date, end_date, status
         ) VALUES ($1, $2, 'FY2019-M05', 'Hidar 2019 / Nov 2026 (Open)', '2026-11-10', '2026-12-09', 'open')
         ON CONFLICT (organization_id, id) DO NOTHING`,
        [input.organizationId, input.openFiscalPeriodId]
      );

      if (input.closedFiscalPeriodId) {
        await tx.query(
          `INSERT INTO fiscal_periods (
             organization_id, id, code, name, start_date, end_date, status
           ) VALUES ($1, $2, 'FY2019-M04', 'Tikimt 2019 / Oct 2026 (Closed)', '2026-10-11', '2026-11-09', 'closed')
           ON CONFLICT (organization_id, id) DO NOTHING`,
          [input.organizationId, input.closedFiscalPeriodId]
        );
      }
    });
  }

  // ==========================================================================
  // 1. Finance Domain (Balanced Double-Entry Posting, Reversals, Trial Balance)
  // ==========================================================================

  async postBalancedJournalEntry(
    input: PostJournalInput
  ): Promise<IdempotentResult<PostedJournalResult>> {
    return this.runIdempotentTx({
      organizationId: input.organizationId,
      idempotencyKey: input.idempotencyKey,
      action: 'finance.post_journal',
      actorId: input.actorId,
      requestPayload: {
        fiscalPeriodId: input.fiscalPeriodId,
        entryNumber: input.entryNumber,
        description: input.description,
        currencyCode: input.currencyCode,
        sourceDocRef: input.sourceDocRef,
        lines: input.lines,
      },
      execute: async (tx) => {
        const posted = await this.postJournalInsideTx(tx, {
          organizationId: input.organizationId,
          fiscalPeriodId: input.fiscalPeriodId,
          entryNumber: input.entryNumber,
          description: input.description,
          currencyCode: input.currencyCode,
          exchangeRate: input.exchangeRate,
          sourceDocType: input.sourceDocType ?? 'ManualJournal',
          sourceDocId: input.sourceDocId,
          sourceDocRef: input.sourceDocRef,
          idempotencyKey: input.idempotencyKey,
          actorId: input.actorId,
          actorName: input.actorName,
          lines: input.lines,
        });
        return {
          data: posted,
          resourceType: 'JournalEntry',
          resourceId: posted.journalEntryId,
        };
      },
    });
  }

  async reverseJournalEntry(
    input: ReverseJournalInput
  ): Promise<IdempotentResult<PostedJournalResult>> {
    return this.runIdempotentTx({
      organizationId: input.organizationId,
      idempotencyKey: input.idempotencyKey,
      action: 'finance.reverse_journal',
      actorId: input.actorId,
      requestPayload: {
        originalJournalEntryId: input.originalJournalEntryId,
        reversalEntryNumber: input.reversalEntryNumber,
        openFiscalPeriodId: input.openFiscalPeriodId,
        reason: input.reason,
      },
      execute: async (tx) => {
        const origRes = await tx.query<{
          id: string;
          entry_number: string;
          description: string;
          currency_code: CurrencyCode;
          exchange_rate: string;
          status: string;
          reversed_by_entry_id: string | null;
        }>(
          `SELECT id, entry_number, description, currency_code, exchange_rate, status, reversed_by_entry_id
             FROM journal_entries
            WHERE organization_id = $1 AND id = $2
            FOR UPDATE`,
          [input.organizationId, input.originalJournalEntryId]
        );
        if (origRes.rows.length === 0) {
          throw new ErpDomainError('JOURNAL_NOT_FOUND', 'Original journal entry not found.', 404);
        }
        const orig = origRes.rows[0];
        if (orig.status !== 'posted' || orig.reversed_by_entry_id) {
          throw new ErpDomainError(
            'INVALID_REVERSAL_STATE',
            `Journal entry '${orig.entry_number}' cannot be reversed from status '${orig.status}'.`,
            409
          );
        }

        const lineRes = await tx.query<{
          account_code: string;
          cost_center_code: string | null;
          debit_amount: string;
          credit_amount: string;
          memo: string | null;
        }>(
          `SELECT account_code, cost_center_code, debit_amount, credit_amount, memo
             FROM journal_lines
            WHERE organization_id = $1 AND journal_entry_id = $2
            ORDER BY line_number ASC`,
          [input.organizationId, orig.id]
        );

        const reversedLines: DecimalJournalLineInput[] = lineRes.rows.map((l) => ({
          accountCode: l.account_code,
          costCenterCode: l.cost_center_code ?? undefined,
          debitAmount: l.credit_amount,
          creditAmount: l.debit_amount,
          memo: `Reversal of ${orig.entry_number}: ${input.reason}`,
        }));

        const posted = await this.postJournalInsideTx(tx, {
          organizationId: input.organizationId,
          fiscalPeriodId: input.openFiscalPeriodId,
          entryNumber: input.reversalEntryNumber,
          description: `Reversal of ${orig.entry_number}: ${orig.description}`,
          currencyCode: orig.currency_code,
          exchangeRate: orig.exchange_rate,
          sourceDocType: 'JournalReversal',
          sourceDocId: orig.id,
          sourceDocRef: `REV:${orig.entry_number}`,
          idempotencyKey: input.idempotencyKey,
          actorId: input.actorId,
          actorName: input.actorName,
          lines: reversedLines,
        });

        await tx.query(
          `UPDATE journal_entries
              SET status = 'reversed', reversed_by_entry_id = $1, updated_at = NOW()
            WHERE organization_id = $2 AND id = $3`,
          [posted.journalEntryId, input.organizationId, orig.id]
        );

        return {
          data: posted,
          resourceType: 'JournalEntry',
          resourceId: posted.journalEntryId,
        };
      },
    });
  }

  async getAccountBalances(organizationId: string): Promise<AccountBalanceRow[]> {
    return this.db.withTenantTransaction(organizationId, async (tx) => {
      const res = await tx.query<{
        code: string;
        name: string;
        category: AccountBalanceRow['category'];
        normal_balance: AccountBalanceRow['normalBalance'];
        balance_amount: string;
      }>(
        `SELECT code, name, category, normal_balance, balance_amount
           FROM accounts
          WHERE organization_id = $1
          ORDER BY code ASC`,
        [organizationId]
      );
      return res.rows.map((r) => ({
        code: r.code,
        name: r.name,
        category: r.category,
        normalBalance: r.normal_balance,
        balanceAmount: formatScaledToDecimal4(parseDecimal4ToScaled(r.balance_amount)),
      }));
    });
  }

  async getTrialBalance(organizationId: string): Promise<{
    totalDebits: string;
    totalCredits: string;
    balanced: boolean;
    accounts: AccountBalanceRow[];
  }> {
    return this.db.withTenantTransaction(organizationId, async (tx) => {
      const acctRes = await tx.query<{
        code: string;
        name: string;
        category: AccountBalanceRow['category'];
        normal_balance: AccountBalanceRow['normalBalance'];
        balance_amount: string;
      }>(
        `SELECT code, name, category, normal_balance, balance_amount
           FROM accounts
          WHERE organization_id = $1
          ORDER BY code ASC`,
        [organizationId]
      );

      const lineTotals = await tx.query<{ total_dr: string; total_cr: string }>(
        `SELECT COALESCE(SUM(jl.debit_amount), 0)::text AS total_dr,
                COALESCE(SUM(jl.credit_amount), 0)::text AS total_cr
           FROM journal_lines jl
           INNER JOIN journal_entries je
             ON je.organization_id = jl.organization_id AND je.id = jl.journal_entry_id
          WHERE jl.organization_id = $1 AND je.status IN ('posted', 'reversed')`,
        [organizationId]
      );

      const totalDebits = formatScaledToDecimal4(parseDecimal4ToScaled(lineTotals.rows[0]?.total_dr ?? '0'));
      const totalCredits = formatScaledToDecimal4(parseDecimal4ToScaled(lineTotals.rows[0]?.total_cr ?? '0'));

      return {
        totalDebits,
        totalCredits,
        balanced: totalDebits === totalCredits,
        accounts: acctRes.rows.map((r) => ({
          code: r.code,
          name: r.name,
          category: r.category,
          normalBalance: r.normal_balance,
          balanceAmount: formatScaledToDecimal4(parseDecimal4ToScaled(r.balance_amount)),
        })),
      };
    });
  }

  // ==========================================================================
  // 2. Inventory Domain (Concurrency-Safe Row-Locked Stock & Transfers)
  // ==========================================================================

  private async receiveStockInsideTx(
    tx: SqlQueryable,
    input: StockReceiptInput & { journalEntryId?: string }
  ): Promise<StockReceiptResult> {
    if (compareDecimal4(input.quantity, '0.0000') <= 0) {
      throw new ErpDomainError('INVALID_QUANTITY', 'Received stock quantity must be positive.', 422);
    }
    if (compareDecimal4(input.unitCost, '0.0000') < 0) {
      throw new ErpDomainError('INVALID_UNIT_COST', 'Stock unit cost cannot be negative.', 422);
    }

    const addedValue = multiplyDecimal4(input.quantity, input.unitCost);

    const existingRes = await tx.query<{
      id: string;
      on_hand_qty: string;
      total_value_amount: string;
      weighted_avg_cost: string;
      version: number;
    }>(
      `SELECT id, on_hand_qty, total_value_amount, weighted_avg_cost, version
         FROM stock_items
        WHERE organization_id = $1 AND warehouse_id = $2 AND sku_code = $3
        FOR UPDATE`,
      [input.organizationId, input.warehouseId, input.skuCode]
    );

    let stockItemId: string;
    let nextQty: string;
    let nextValue: string;
    let nextAvgCost: string;

    if (existingRes.rows.length > 0) {
      const row = existingRes.rows[0];
      stockItemId = row.id;
      const calc = computeWeightedAvgCostDecimal4({
        existingQty: row.on_hand_qty,
        existingTotalValue: row.total_value_amount,
        addedQty: input.quantity,
        addedValue,
      });
      nextQty = calc.newQty;
      nextValue = calc.newTotalValue;
      nextAvgCost = calc.newWeightedAvgCost;

      await tx.query(
        `UPDATE stock_items
            SET on_hand_qty = $1,
                weighted_avg_cost = $2,
                total_value_amount = $3,
                version = version + 1,
                updated_at = NOW()
          WHERE organization_id = $4 AND id = $5`,
        [nextQty, nextAvgCost, nextValue, input.organizationId, stockItemId]
      );
    } else {
      stockItemId = input.stockItemId ?? `sku-${randomUUID()}`;
      nextQty = formatScaledToDecimal4(parseDecimal4ToScaled(input.quantity));
      nextAvgCost = formatScaledToDecimal4(parseDecimal4ToScaled(input.unitCost));
      nextValue = addedValue;

      await tx.query(
        `INSERT INTO stock_items (
           organization_id, id, sku_code, name, category, unit_of_measure,
           branch_id, warehouse_id, on_hand_qty, reserved_qty, reorder_point_qty,
           weighted_avg_cost, total_value_amount, version
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 0.0000, 0.0000, $10, $11, 1)`,
        [
          input.organizationId,
          stockItemId,
          input.skuCode,
          input.name,
          input.category ?? 'General',
          input.unitOfMeasure ?? 'unit',
          input.branchId,
          input.warehouseId,
          nextQty,
          nextAvgCost,
          nextValue,
        ]
      );
    }

    const movementId = `mov-${randomUUID()}`;
    const movementNumber = `MOV-IN-${randomUUID().slice(0, 8).toUpperCase()}`;

    await tx.query(
      `INSERT INTO stock_movements (
         organization_id, id, movement_number, stock_item_id, sku_code,
         branch_id, warehouse_id, movement_type, quantity_delta, unit_cost,
         total_value_amount, balance_after_qty, source_doc_type, source_doc_id,
         source_doc_number, journal_entry_id, actor_id, actor_name, idempotency_key
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'receipt', $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)`,
      [
        input.organizationId,
        movementId,
        movementNumber,
        stockItemId,
        input.skuCode,
        input.branchId,
        input.warehouseId,
        formatScaledToDecimal4(parseDecimal4ToScaled(input.quantity)),
        formatScaledToDecimal4(parseDecimal4ToScaled(input.unitCost)),
        addedValue,
        nextQty,
        input.sourceDocType,
        input.sourceDocId,
        input.sourceDocNumber,
        input.journalEntryId ?? null,
        input.actorId,
        input.actorName,
        input.idempotencyKey,
      ]
    );

    return {
      stockItemId,
      movementId,
      newOnHandQty: nextQty,
      newWeightedAvgCost: nextAvgCost,
      newTotalValueAmount: nextValue,
    };
  }

  async receiveStock(input: StockReceiptInput): Promise<IdempotentResult<StockReceiptResult>> {
    return this.runIdempotentTx({
      organizationId: input.organizationId,
      idempotencyKey: input.idempotencyKey,
      action: 'inventory.receive_stock',
      actorId: input.actorId,
      requestPayload: input,
      execute: async (tx) => {
        const res = await this.receiveStockInsideTx(tx, input);
        await this.appendAuditAndOutbox(tx, {
          organizationId: input.organizationId,
          actorId: input.actorId,
          actorName: input.actorName,
          action: 'inventory.stock.received',
          resourceType: 'StockItem',
          resourceId: res.stockItemId,
          outcome: 'success',
          summary: `Received ${input.quantity} of ${input.skuCode} into warehouse ${input.warehouseId}.`,
        });
        return { data: res, resourceType: 'StockItem', resourceId: res.stockItemId };
      },
    });
  }

  /**
   * Concurrency-safe, deadlock-free atomic warehouse transfer using deterministic sorted
   * `SELECT ... FOR UPDATE` row locking and database CHECK invariants.
   */
  async executeAtomicStockTransfer(
    input: StockTransferInput
  ): Promise<IdempotentResult<StockTransferResult>> {
    if (input.sourceWarehouseId === input.targetWarehouseId) {
      throw new ErpDomainError(
        'INVALID_TRANSFER',
        'Source and destination warehouses must be distinct.',
        422
      );
    }
    if (compareDecimal4(input.quantity, '0.0000') <= 0) {
      throw new ErpDomainError('INVALID_QUANTITY', 'Transfer quantity must be greater than zero.', 422);
    }

    return this.runIdempotentTx({
      organizationId: input.organizationId,
      idempotencyKey: input.idempotencyKey,
      action: 'inventory.transfer_stock',
      actorId: input.actorId,
      requestPayload: input,
      execute: async (tx) => {
        // Lock existing stock_item rows across both warehouses in deterministic warehouse_id ASC order
        // to eliminate AB-BA deadlocks under concurrent bidirectional transfers.
        const lockedRows = await tx.query<{
          id: string;
          sku_code: string;
          name: string;
          category: string;
          unit_of_measure: string;
          branch_id: string;
          warehouse_id: string;
          on_hand_qty: string;
          reserved_qty: string;
          weighted_avg_cost: string;
          total_value_amount: string;
        }>(
          `SELECT id, sku_code, name, category, unit_of_measure, branch_id, warehouse_id,
                  on_hand_qty, reserved_qty, weighted_avg_cost, total_value_amount
             FROM stock_items
            WHERE organization_id = $1
              AND sku_code = $2
              AND warehouse_id = ANY($3::varchar[])
            ORDER BY warehouse_id ASC, id ASC
            FOR UPDATE`,
          [input.organizationId, input.skuCode, [input.sourceWarehouseId, input.targetWarehouseId]]
        );

        const source = lockedRows.rows.find((r) => r.warehouse_id === input.sourceWarehouseId);
        if (!source) {
          throw new ErpDomainError(
            'STOCK_NOT_FOUND',
            `SKU '${input.skuCode}' not found in source warehouse '${input.sourceWarehouseId}'.`,
            404
          );
        }

        const freeQty = subDecimal4(source.on_hand_qty, source.reserved_qty);
        if (compareDecimal4(input.quantity, freeQty) > 0) {
          throw new ErpDomainError(
            'INSUFFICIENT_STOCK',
            `Insufficient unreserved stock for '${input.skuCode}'. Requested ${input.quantity}, available ${freeQty}.`,
            409
          );
        }

        const unitCost = formatScaledToDecimal4(parseDecimal4ToScaled(source.weighted_avg_cost));
        const transferValue = multiplyDecimal4(input.quantity, unitCost);
        const sourceRemainingQty = subDecimal4(source.on_hand_qty, input.quantity);
        const sourceRemainingValue =
          compareDecimal4(sourceRemainingQty, '0.0000') === 0
            ? '0.0000'
            : subDecimal4(source.total_value_amount, transferValue);

        await tx.query(
          `UPDATE stock_items
              SET on_hand_qty = $1,
                  total_value_amount = $2,
                  version = version + 1,
                  updated_at = NOW()
            WHERE organization_id = $3 AND id = $4`,
          [sourceRemainingQty, sourceRemainingValue, input.organizationId, source.id]
        );

        let target = lockedRows.rows.find((r) => r.warehouse_id === input.targetWarehouseId);
        let targetBranchId = target?.branch_id;
        if (!targetBranchId) {
          const whRes = await tx.query<{ branch_id: string }>(
            `SELECT branch_id FROM warehouses WHERE organization_id = $1 AND id = $2`,
            [input.organizationId, input.targetWarehouseId]
          );
          if (whRes.rows.length === 0) {
            throw new ErpDomainError('WAREHOUSE_NOT_FOUND', 'Target warehouse not found.', 404);
          }
          targetBranchId = whRes.rows[0].branch_id;
        }

        let targetId: string;
        let targetNewQty: string;
        if (target) {
          targetId = target.id;
          const calc = computeWeightedAvgCostDecimal4({
            existingQty: target.on_hand_qty,
            existingTotalValue: target.total_value_amount,
            addedQty: input.quantity,
            addedValue: transferValue,
          });
          targetNewQty = calc.newQty;
          await tx.query(
            `UPDATE stock_items
                SET on_hand_qty = $1,
                    weighted_avg_cost = $2,
                    total_value_amount = $3,
                    version = version + 1,
                    updated_at = NOW()
              WHERE organization_id = $4 AND id = $5`,
            [calc.newQty, calc.newWeightedAvgCost, calc.newTotalValue, input.organizationId, targetId]
          );
        } else {
          targetId = `sku-${randomUUID()}`;
          targetNewQty = formatScaledToDecimal4(parseDecimal4ToScaled(input.quantity));
          await tx.query(
            `INSERT INTO stock_items (
               organization_id, id, sku_code, name, category, unit_of_measure,
               branch_id, warehouse_id, on_hand_qty, reserved_qty, reorder_point_qty,
               weighted_avg_cost, total_value_amount, version
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 0.0000, 0.0000, $10, $11, 1)`,
            [
              input.organizationId,
              targetId,
              source.sku_code,
              source.name,
              source.category,
              source.unit_of_measure,
              targetBranchId,
              input.targetWarehouseId,
              targetNewQty,
              unitCost,
              transferValue,
            ]
          );
        }

        const outMovId = `mov-${randomUUID()}`;
        const inMovId = `mov-${randomUUID()}`;
        const negQty = formatScaledToDecimal4(-parseDecimal4ToScaled(input.quantity));
        const posQty = formatScaledToDecimal4(parseDecimal4ToScaled(input.quantity));
        const negVal = formatScaledToDecimal4(-parseDecimal4ToScaled(transferValue));

        await tx.query(
          `INSERT INTO stock_movements (
             organization_id, id, movement_number, stock_item_id, sku_code,
             branch_id, warehouse_id, movement_type, quantity_delta, unit_cost,
             total_value_amount, balance_after_qty, source_doc_type, source_doc_id,
             source_doc_number, actor_id, actor_name, idempotency_key
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'transfer_out', $8, $9, $10, $11, 'StockTransfer', $12, $12, $13, $14, $15)`,
          [
            input.organizationId,
            outMovId,
            `MOV-OUT-${randomUUID().slice(0, 8).toUpperCase()}`,
            source.id,
            source.sku_code,
            source.branch_id,
            input.sourceWarehouseId,
            negQty,
            unitCost,
            negVal,
            sourceRemainingQty,
            input.referenceNumber,
            input.actorId,
            input.actorName,
            input.idempotencyKey,
          ]
        );

        await tx.query(
          `INSERT INTO stock_movements (
             organization_id, id, movement_number, stock_item_id, sku_code,
             branch_id, warehouse_id, movement_type, quantity_delta, unit_cost,
             total_value_amount, balance_after_qty, source_doc_type, source_doc_id,
             source_doc_number, actor_id, actor_name, idempotency_key
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'transfer_in', $8, $9, $10, $11, 'StockTransfer', $12, $12, $13, $14, $15)`,
          [
            input.organizationId,
            inMovId,
            `MOV-IN-${randomUUID().slice(0, 8).toUpperCase()}`,
            targetId,
            source.sku_code,
            targetBranchId,
            input.targetWarehouseId,
            posQty,
            unitCost,
            transferValue,
            targetNewQty,
            input.referenceNumber,
            input.actorId,
            input.actorName,
            input.idempotencyKey,
          ]
        );

        await this.appendAuditAndOutbox(tx, {
          organizationId: input.organizationId,
          actorId: input.actorId,
          actorName: input.actorName,
          action: 'inventory.stock.transferred',
          resourceType: 'StockTransfer',
          resourceId: outMovId,
          outcome: 'success',
          summary: `Transferred ${posQty} of ${input.skuCode} from ${input.sourceWarehouseId} to ${input.targetWarehouseId}.`,
        });

        return {
          data: {
            transferOutMovementId: outMovId,
            transferInMovementId: inMovId,
            sourceRemainingQty,
            targetNewQty,
            unitCost,
            totalValueAmount: transferValue,
          },
          resourceType: 'StockTransfer',
          resourceId: outMovId,
        };
      },
    });
  }

  async getStockItemBalance(
    organizationId: string,
    warehouseId: string,
    skuCode: string
  ): Promise<{
    id: string;
    skuCode: string;
    onHandQty: string;
    reservedQty: string;
    availableQty: string;
    weightedAvgCost: string;
    totalValueAmount: string;
    version: number;
  } | null> {
    return this.db.withTenantTransaction(organizationId, async (tx) => {
      const res = await tx.query<{
        id: string;
        sku_code: string;
        on_hand_qty: string;
        reserved_qty: string;
        weighted_avg_cost: string;
        total_value_amount: string;
        version: number;
      }>(
        `SELECT id, sku_code, on_hand_qty, reserved_qty, weighted_avg_cost, total_value_amount, version
           FROM stock_items
          WHERE organization_id = $1 AND warehouse_id = $2 AND sku_code = $3`,
        [organizationId, warehouseId, skuCode]
      );
      if (res.rows.length === 0) return null;
      const r = res.rows[0];
      const onHand = formatScaledToDecimal4(parseDecimal4ToScaled(r.on_hand_qty));
      const reserved = formatScaledToDecimal4(parseDecimal4ToScaled(r.reserved_qty));
      return {
        id: r.id,
        skuCode: r.sku_code,
        onHandQty: onHand,
        reservedQty: reserved,
        availableQty: subDecimal4(onHand, reserved),
        weightedAvgCost: formatScaledToDecimal4(parseDecimal4ToScaled(r.weighted_avg_cost)),
        totalValueAmount: formatScaledToDecimal4(parseDecimal4ToScaled(r.total_value_amount)),
        version: Number(r.version),
      };
    });
  }

  // ==========================================================================
  // 3. Procurement-to-Pay (P2P) Domain
  // ==========================================================================

  async createSupplier(
    input: CreateSupplierPgInput
  ): Promise<IdempotentResult<{ supplierId: string; code: string }>> {
    return this.runIdempotentTx({
      organizationId: input.organizationId,
      idempotencyKey: input.idempotencyKey,
      action: 'procurement.create_supplier',
      actorId: input.actorId,
      requestPayload: input,
      execute: async (tx) => {
        const supplierId = `sup-${randomUUID()}`;
        await tx.query(
          `INSERT INTO suppliers (
             organization_id, id, code, name, tin_number, vat_registered,
             email, phone, city, payment_terms_days, bank_name, bank_account_masked,
             status, created_by
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'active', $13)`,
          [
            input.organizationId,
            supplierId,
            input.code,
            input.name,
            input.tinNumber,
            input.vatRegistered,
            input.email ?? '',
            input.phone ?? '',
            input.city ?? '',
            input.paymentTermsDays ?? 30,
            input.bankName ?? '',
            input.bankAccountMasked ?? '',
            input.actorId,
          ]
        );
        await this.appendAuditAndOutbox(tx, {
          organizationId: input.organizationId,
          actorId: input.actorId,
          actorName: input.actorName,
          action: 'procurement.supplier.created',
          resourceType: 'Supplier',
          resourceId: supplierId,
          outcome: 'success',
          summary: `Registered supplier '${input.name}' (${input.code}).`,
        });
        return {
          data: { supplierId, code: input.code },
          resourceType: 'Supplier',
          resourceId: supplierId,
        };
      },
    });
  }

  async createPurchaseRequisition(
    input: CreateRequisitionPgInput
  ): Promise<IdempotentResult<{ requisitionId: string; subtotalAmount: string; vatAmount: string; totalAmount: string; status: 'submitted' }>> {
    if (!input.lines.length) {
      throw new ErpDomainError('EMPTY_LINES', 'Purchase requisition requires at least 1 line item.', 422);
    }

    return this.runIdempotentTx({
      organizationId: input.organizationId,
      idempotencyKey: input.idempotencyKey,
      action: 'procurement.create_requisition',
      actorId: input.requesterId,
      requestPayload: input,
      execute: async (tx) => {
        const computedLines = input.lines.map((l) => ({
          ...l,
          lineTotalAmount: multiplyDecimal4(l.quantity, l.unitPrice),
        }));
        const subtotalAmount = sumDecimal4(computedLines.map((l) => l.lineTotalAmount));
        const vatAmount = computeVatDecimal4(subtotalAmount, input.vatRateBps);
        const totalAmount = addDecimal4(subtotalAmount, vatAmount);
        const requisitionId = `pr-${randomUUID()}`;

        await tx.query(
          `INSERT INTO purchase_requisitions (
             organization_id, id, requisition_number, title, justification,
             supplier_id, branch_id, department_id, cost_center_code, currency_code,
             subtotal_amount, vat_rate_bps, vat_amount, total_amount,
             requester_id, requester_name, status, idempotency_key
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, 'submitted', $17)`,
          [
            input.organizationId,
            requisitionId,
            input.requisitionNumber,
            input.title,
            input.justification ?? '',
            input.supplierId,
            input.branchId,
            input.departmentId,
            input.costCenterCode ?? '',
            input.currencyCode,
            subtotalAmount,
            input.vatRateBps,
            vatAmount,
            totalAmount,
            input.requesterId,
            input.requesterName,
            input.idempotencyKey,
          ]
        );

        for (const l of computedLines) {
          await tx.query(
            `INSERT INTO purchase_requisition_lines (
               organization_id, requisition_id, line_id, sku_code, description,
               unit_of_measure, quantity, unit_price, line_total_amount
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [
              input.organizationId,
              requisitionId,
              l.lineId,
              l.skuCode,
              l.description,
              l.unitOfMeasure ?? 'unit',
              l.quantity,
              l.unitPrice,
              l.lineTotalAmount,
            ]
          );
        }

        await this.appendAuditAndOutbox(tx, {
          organizationId: input.organizationId,
          actorId: input.requesterId,
          actorName: input.requesterName,
          action: 'procurement.requisition.submitted',
          resourceType: 'PurchaseRequisition',
          resourceId: requisitionId,
          outcome: 'success',
          summary: `Submitted purchase requisition ${input.requisitionNumber} (${totalAmount} ${input.currencyCode}).`,
        });

        return {
          data: { requisitionId, subtotalAmount, vatAmount, totalAmount, status: 'submitted' },
          resourceType: 'PurchaseRequisition',
          resourceId: requisitionId,
        };
      },
    });
  }

  async approvePurchaseRequisition(
    input: ApproveRequisitionPgInput
  ): Promise<IdempotentResult<{ requisitionId: string; status: 'approved' }>> {
    return this.runIdempotentTx({
      organizationId: input.organizationId,
      idempotencyKey: input.idempotencyKey,
      action: 'procurement.approve_requisition',
      actorId: input.approverId,
      requestPayload: input,
      execute: async (tx) => {
        const res = await tx.query<{
          id: string;
          requisition_number: string;
          requester_id: string;
          total_amount: string;
          status: string;
        }>(
          `SELECT id, requisition_number, requester_id, total_amount, status
             FROM purchase_requisitions
            WHERE organization_id = $1 AND id = $2
            FOR UPDATE`,
          [input.organizationId, input.requisitionId]
        );
        if (res.rows.length === 0) {
          throw new ErpDomainError('REQUISITION_NOT_FOUND', 'Purchase requisition not found.', 404);
        }
        const pr = res.rows[0];
        if (pr.status !== 'submitted') {
          throw new ErpDomainError(
            'INVALID_STATE_TRANSITION',
            `Cannot approve requisition '${pr.requisition_number}' from status '${pr.status}'.`,
            409
          );
        }
        if (pr.requester_id === input.approverId) {
          throw new ErpDomainError(
            'SOD_VIOLATION',
            'Separation of duties violation: requester cannot approve their own purchase requisition.',
            403
          );
        }
        if (
          input.approverLimitAmount !== undefined &&
          compareDecimal4(pr.total_amount, input.approverLimitAmount) > 0
        ) {
          throw new ErpDomainError(
            'APPROVAL_LIMIT_EXCEEDED',
            `Requisition total ${pr.total_amount} exceeds approver limit ${input.approverLimitAmount}.`,
            403
          );
        }

        await tx.query(
          `UPDATE purchase_requisitions
              SET status = 'approved',
                  approved_by = $1,
                  approved_by_name = $2,
                  approved_at = NOW(),
                  decision_reason = $3,
                  updated_at = NOW()
            WHERE organization_id = $4 AND id = $5`,
          [
            input.approverId,
            input.approverName,
            input.decisionReason ?? 'Approved',
            input.organizationId,
            pr.id,
          ]
        );

        await this.appendAuditAndOutbox(tx, {
          organizationId: input.organizationId,
          actorId: input.approverId,
          actorName: input.approverName,
          action: 'procurement.requisition.approved',
          resourceType: 'PurchaseRequisition',
          resourceId: pr.id,
          outcome: 'success',
          summary: `Approved requisition ${pr.requisition_number}.`,
        });

        return {
          data: { requisitionId: pr.id, status: 'approved' },
          resourceType: 'PurchaseRequisition',
          resourceId: pr.id,
        };
      },
    });
  }

  async issuePurchaseOrder(
    input: IssuePurchaseOrderPgInput
  ): Promise<IdempotentResult<{ purchaseOrderId: string; poNumber: string; totalAmount: string }>> {
    return this.runIdempotentTx({
      organizationId: input.organizationId,
      idempotencyKey: input.idempotencyKey,
      action: 'procurement.issue_po',
      actorId: input.actorId,
      requestPayload: input,
      execute: async (tx) => {
        const prRes = await tx.query<{
          id: string;
          requisition_number: string;
          supplier_id: string;
          branch_id: string;
          department_id: string;
          cost_center_code: string;
          currency_code: CurrencyCode;
          subtotal_amount: string;
          vat_rate_bps: number;
          vat_amount: string;
          total_amount: string;
          status: string;
        }>(
          `SELECT id, requisition_number, supplier_id, branch_id, department_id, cost_center_code,
                  currency_code, subtotal_amount, vat_rate_bps, vat_amount, total_amount, status
             FROM purchase_requisitions
            WHERE organization_id = $1 AND id = $2
            FOR UPDATE`,
          [input.organizationId, input.requisitionId]
        );
        if (prRes.rows.length === 0) {
          throw new ErpDomainError('REQUISITION_NOT_FOUND', 'Purchase requisition not found.', 404);
        }
        const pr = prRes.rows[0];
        if (pr.status !== 'approved') {
          throw new ErpDomainError(
            'INVALID_STATE_TRANSITION',
            `Purchase order can only be issued from an approved requisition (current status: '${pr.status}').`,
            409
          );
        }

        const prLines = await tx.query<{
          line_id: string;
          sku_code: string;
          description: string;
          unit_of_measure: string;
          quantity: string;
          unit_price: string;
          line_total_amount: string;
        }>(
          `SELECT line_id, sku_code, description, unit_of_measure, quantity, unit_price, line_total_amount
             FROM purchase_requisition_lines
            WHERE organization_id = $1 AND requisition_id = $2
            ORDER BY line_id ASC`,
          [input.organizationId, pr.id]
        );

        const poId = `po-${randomUUID()}`;
        await tx.query(
          `INSERT INTO purchase_orders (
             organization_id, id, po_number, requisition_id, supplier_id,
             branch_id, department_id, cost_center_code, currency_code,
             subtotal_amount, vat_rate_bps, vat_amount, total_amount,
             status, issued_by, issued_by_name, expected_delivery_date, idempotency_key
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'issued', $14, $15, $16, $17)`,
          [
            input.organizationId,
            poId,
            input.poNumber,
            pr.id,
            pr.supplier_id,
            pr.branch_id,
            pr.department_id,
            pr.cost_center_code,
            pr.currency_code,
            pr.subtotal_amount,
            pr.vat_rate_bps,
            pr.vat_amount,
            pr.total_amount,
            input.actorId,
            input.actorName,
            input.expectedDeliveryDate,
            input.idempotencyKey,
          ]
        );

        for (const l of prLines.rows) {
          await tx.query(
            `INSERT INTO purchase_order_lines (
               organization_id, purchase_order_id, line_id, sku_code, description,
               unit_of_measure, ordered_qty, received_qty, invoiced_qty, unit_price, line_total_amount
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, 0.0000, 0.0000, $8, $9)`,
            [
              input.organizationId,
              poId,
              l.line_id,
              l.sku_code,
              l.description,
              l.unit_of_measure,
              l.quantity,
              l.unit_price,
              l.line_total_amount,
            ]
          );
        }

        await tx.query(
          `UPDATE purchase_requisitions
              SET status = 'converted', updated_at = NOW()
            WHERE organization_id = $1 AND id = $2`,
          [input.organizationId, pr.id]
        );

        await this.appendAuditAndOutbox(tx, {
          organizationId: input.organizationId,
          actorId: input.actorId,
          actorName: input.actorName,
          action: 'procurement.po.issued',
          resourceType: 'PurchaseOrder',
          resourceId: poId,
          outcome: 'success',
          summary: `Issued PO ${input.poNumber} from approved PR ${pr.requisition_number}.`,
        });

        return {
          data: {
            purchaseOrderId: poId,
            poNumber: input.poNumber,
            totalAmount: formatScaledToDecimal4(parseDecimal4ToScaled(pr.total_amount)),
          },
          resourceType: 'PurchaseOrder',
          resourceId: poId,
        };
      },
    });
  }

  async postGoodsReceipt(
    input: PostGoodsReceiptPgInput
  ): Promise<
    IdempotentResult<{
      goodsReceiptId: string;
      grnNumber: string;
      totalReceivedAmount: string;
      poStatus: 'partially_received' | 'received';
      journalEntryId: string;
      stockMovementIds: string[];
    }>
  > {
    return this.runIdempotentTx({
      organizationId: input.organizationId,
      idempotencyKey: input.idempotencyKey,
      action: 'procurement.post_grn',
      actorId: input.actorId,
      requestPayload: input,
      execute: async (tx) => {
        const poRes = await tx.query<{
          id: string;
          po_number: string;
          supplier_id: string;
          branch_id: string;
          currency_code: CurrencyCode;
          status: string;
        }>(
          `SELECT id, po_number, supplier_id, branch_id, currency_code, status
             FROM purchase_orders
            WHERE organization_id = $1 AND id = $2
            FOR UPDATE`,
          [input.organizationId, input.purchaseOrderId]
        );
        if (poRes.rows.length === 0) {
          throw new ErpDomainError('PO_NOT_FOUND', 'Purchase order not found.', 404);
        }
        const po = poRes.rows[0];
        if (po.status !== 'issued' && po.status !== 'partially_received') {
          throw new ErpDomainError(
            'INVALID_STATE_TRANSITION',
            `Cannot post goods receipt against PO '${po.po_number}' in status '${po.status}'.`,
            409
          );
        }

        const poLinesRes = await tx.query<{
          line_id: string;
          sku_code: string;
          description: string;
          unit_of_measure: string;
          ordered_qty: string;
          received_qty: string;
          unit_price: string;
        }>(
          `SELECT line_id, sku_code, description, unit_of_measure, ordered_qty, received_qty, unit_price
             FROM purchase_order_lines
            WHERE organization_id = $1 AND purchase_order_id = $2
            ORDER BY line_id ASC
            FOR UPDATE`,
          [input.organizationId, po.id]
        );
        const poLineMap = new Map(poLinesRes.rows.map((l) => [l.line_id, l]));

        const receiptEntries: Array<{
          poLine: (typeof poLinesRes.rows)[number];
          receivedQty: string;
          lineValue: string;
        }> = [];

        for (const reqLine of input.lines) {
          const poLine = poLineMap.get(reqLine.poLineId);
          if (!poLine) {
            throw new ErpDomainError('PO_LINE_NOT_FOUND', `PO line '${reqLine.poLineId}' not found.`, 404);
          }
          if (compareDecimal4(reqLine.receivedQty, '0.0000') <= 0) {
            throw new ErpDomainError('INVALID_QUANTITY', 'Received quantity must be positive.', 422);
          }
          const nextReceived = addDecimal4(poLine.received_qty, reqLine.receivedQty);
          if (compareDecimal4(nextReceived, poLine.ordered_qty) > 0) {
            throw new ErpDomainError(
              'OVER_RECEIPT_BLOCKED',
              `Over-receipt blocked on ${poLine.sku_code}: received ${nextReceived} exceeds ordered ${poLine.ordered_qty}.`,
              422
            );
          }
          const lineValue = multiplyDecimal4(reqLine.receivedQty, poLine.unit_price);
          receiptEntries.push({ poLine, receivedQty: reqLine.receivedQty, lineValue });
        }

        if (receiptEntries.length === 0) {
          throw new ErpDomainError('EMPTY_RECEIPT', 'Goods receipt requires at least one received line.', 422);
        }

        const totalReceivedAmount = sumDecimal4(receiptEntries.map((r) => r.lineValue));
        const grnId = `grn-${randomUUID()}`;

        // 1. Post balanced GRNI accrual journal (DR 1210 Inventory / CR 2020 GRNI Clearing)
        const journal = await this.postJournalInsideTx(tx, {
          organizationId: input.organizationId,
          fiscalPeriodId: input.fiscalPeriodId,
          entryNumber: input.journalEntryNumber,
          description: `Goods Receipt ${input.grnNumber} against ${po.po_number}`,
          currencyCode: po.currency_code,
          sourceDocType: 'GoodsReceipt',
          sourceDocId: grnId,
          sourceDocRef: input.grnNumber,
          actorId: input.actorId,
          actorName: input.actorName,
          lines: [
            {
              accountCode: '1210',
              debitAmount: totalReceivedAmount,
              creditAmount: '0.0000',
              memo: `Inventory receipt ${input.grnNumber}`,
            },
            {
              accountCode: '2020',
              debitAmount: '0.0000',
              creditAmount: totalReceivedAmount,
              memo: `GRNI accrual ${po.po_number}`,
            },
          ],
        });

        // 2. Insert immutable Goods Receipt header & lines
        await tx.query(
          `INSERT INTO goods_receipts (
             organization_id, id, grn_number, purchase_order_id, supplier_id,
             branch_id, warehouse_id, delivery_note_ref, total_received_amount,
             status, journal_entry_id, received_by, received_by_name, idempotency_key
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'posted', $10, $11, $12, $13)`,
          [
            input.organizationId,
            grnId,
            input.grnNumber,
            po.id,
            po.supplier_id,
            po.branch_id,
            input.warehouseId,
            input.deliveryNoteRef,
            totalReceivedAmount,
            journal.journalEntryId,
            input.actorId,
            input.actorName,
            input.idempotencyKey,
          ]
        );

        const stockMovementIds: string[] = [];
        for (const entry of receiptEntries) {
          await tx.query(
            `INSERT INTO goods_receipt_lines (
               organization_id, goods_receipt_id, po_line_id, sku_code,
               received_qty, unit_cost, line_value_amount
             ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [
              input.organizationId,
              grnId,
              entry.poLine.line_id,
              entry.poLine.sku_code,
              entry.receivedQty,
              entry.poLine.unit_price,
              entry.lineValue,
            ]
          );

          const updatedReceivedQty = addDecimal4(entry.poLine.received_qty, entry.receivedQty);
          await tx.query(
            `UPDATE purchase_order_lines
                SET received_qty = $1
              WHERE organization_id = $2 AND purchase_order_id = $3 AND line_id = $4`,
            [updatedReceivedQty, input.organizationId, po.id, entry.poLine.line_id]
          );
          entry.poLine.received_qty = updatedReceivedQty;

          // 3. Concurrency-safe stock balance update & append-only movement
          const stockRes = await this.receiveStockInsideTx(tx, {
            organizationId: input.organizationId,
            idempotencyKey: `${input.idempotencyKey}:${entry.poLine.line_id}`,
            skuCode: entry.poLine.sku_code,
            name: entry.poLine.description,
            unitOfMeasure: entry.poLine.unit_of_measure,
            branchId: po.branch_id,
            warehouseId: input.warehouseId,
            quantity: entry.receivedQty,
            unitCost: entry.poLine.unit_price,
            sourceDocType: 'GoodsReceipt',
            sourceDocId: grnId,
            sourceDocNumber: input.grnNumber,
            journalEntryId: journal.journalEntryId,
            actorId: input.actorId,
            actorName: input.actorName,
          });
          stockMovementIds.push(stockRes.movementId);
        }

        const allFullyReceived = poLinesRes.rows.every(
          (l) => compareDecimal4(l.received_qty, l.ordered_qty) === 0
        );
        const poStatus: 'partially_received' | 'received' = allFullyReceived
          ? 'received'
          : 'partially_received';

        await tx.query(
          `UPDATE purchase_orders
              SET status = $1, updated_at = NOW()
            WHERE organization_id = $2 AND id = $3`,
          [poStatus, input.organizationId, po.id]
        );

        await this.appendAuditAndOutbox(tx, {
          organizationId: input.organizationId,
          actorId: input.actorId,
          actorName: input.actorName,
          action: 'procurement.grn.posted',
          resourceType: 'GoodsReceipt',
          resourceId: grnId,
          outcome: 'success',
          summary: `Posted GRN ${input.grnNumber} (${totalReceivedAmount} ${po.currency_code}) with ${stockMovementIds.length} stock movements and journal ${journal.entryNumber}.`,
        });

        return {
          data: {
            goodsReceiptId: grnId,
            grnNumber: input.grnNumber,
            totalReceivedAmount,
            poStatus,
            journalEntryId: journal.journalEntryId,
            stockMovementIds,
          },
          resourceType: 'GoodsReceipt',
          resourceId: grnId,
        };
      },
    });
  }

  async createSupplierInvoice(
    input: CreateSupplierInvoicePgInput
  ): Promise<
    IdempotentResult<{
      supplierInvoiceId: string;
      invoiceNumber: string;
      status: 'matched' | 'variance_hold';
      subtotalAmount: string;
      vatAmount: string;
      totalAmount: string;
      threeWayMatch: ThreeWayMatchResult;
    }>
  > {
    return this.runIdempotentTx({
      organizationId: input.organizationId,
      idempotencyKey: input.idempotencyKey,
      action: 'procurement.create_supplier_invoice',
      actorId: input.actorId,
      requestPayload: input,
      execute: async (tx) => {
        const poRes = await tx.query<{
          id: string;
          po_number: string;
          supplier_id: string;
          branch_id: string;
          currency_code: CurrencyCode;
          subtotal_amount: string;
          vat_rate_bps: number;
          status: string;
        }>(
          `SELECT id, po_number, supplier_id, branch_id, currency_code, subtotal_amount, vat_rate_bps, status
             FROM purchase_orders
            WHERE organization_id = $1 AND id = $2
            FOR SHARE`,
          [input.organizationId, input.purchaseOrderId]
        );
        if (poRes.rows.length === 0) {
          throw new ErpDomainError('PO_NOT_FOUND', 'Purchase order not found.', 404);
        }
        const po = poRes.rows[0];

        const poLinesRes = await tx.query<{
          line_id: string;
          sku_code: string;
          description: string;
          ordered_qty: string;
          received_qty: string;
          invoiced_qty: string;
          unit_price: string;
        }>(
          `SELECT line_id, sku_code, description, ordered_qty, received_qty, invoiced_qty, unit_price
             FROM purchase_order_lines
            WHERE organization_id = $1 AND purchase_order_id = $2`,
          [input.organizationId, po.id]
        );
        const poLineMap = new Map(poLinesRes.rows.map((l) => [l.line_id, l]));

        const diagnostics: ThreeWayMatchLineDiagnostic[] = [];
        const reasons: string[] = [];
        const preparedLines: Array<{
          poLineId: string;
          skuCode: string;
          description: string;
          billedQty: string;
          unitPrice: string;
          lineTotalAmount: string;
        }> = [];

        let grnValueSum = '0.0000';

        for (const reqLine of input.lines) {
          const poLine = poLineMap.get(reqLine.poLineId);
          if (!poLine) {
            throw new ErpDomainError('PO_LINE_NOT_FOUND', `PO line '${reqLine.poLineId}' not found.`, 404);
          }
          const lineTotal = multiplyDecimal4(reqLine.billedQty, reqLine.unitPrice);
          const receivedLineVal = multiplyDecimal4(poLine.received_qty, poLine.unit_price);
          grnValueSum = addDecimal4(grnValueSum, receivedLineVal);

          const poUnitPriceScaled = parseDecimal4ToScaled(poLine.unit_price);
          const invUnitPriceScaled = parseDecimal4ToScaled(reqLine.unitPrice);
          const priceDiffAbs =
            invUnitPriceScaled >= poUnitPriceScaled
              ? invUnitPriceScaled - poUnitPriceScaled
              : poUnitPriceScaled - invUnitPriceScaled;
          const priceVarianceBps =
            poUnitPriceScaled > BigInt(0)
              ? Number((priceDiffAbs * BigInt(10000)) / poUnitPriceScaled)
              : 0;

          const remainingUninvoicedReceived = subDecimal4(poLine.received_qty, poLine.invoiced_qty);
          let lineStatus: ThreeWayMatchLineDiagnostic['status'] = 'matched';

          if (compareDecimal4(poLine.received_qty, '0.0000') === 0) {
            lineStatus = 'unreceived';
            reasons.push(`${poLine.sku_code}: no goods receipt posted yet.`);
          } else if (compareDecimal4(reqLine.billedQty, remainingUninvoicedReceived) > 0) {
            lineStatus = 'qty_variance';
            reasons.push(
              `${poLine.sku_code}: billed qty ${reqLine.billedQty} exceeds uninvoiced GRN qty ${remainingUninvoicedReceived}.`
            );
          } else if (priceVarianceBps > PRICE_TOLERANCE_BPS) {
            lineStatus = 'price_variance';
            reasons.push(
              `${poLine.sku_code}: unit price ${reqLine.unitPrice} deviates ${priceVarianceBps} bps from PO price ${poLine.unit_price}.`
            );
          }

          diagnostics.push({
            lineId: poLine.line_id,
            skuCode: poLine.sku_code,
            description: poLine.description,
            poOrderedQty: Number(poLine.ordered_qty),
            grnReceivedQty: Number(poLine.received_qty),
            invoicedQty: Number(reqLine.billedQty),
            poUnitPriceMinor: decimal4ToMinorUnits(poLine.unit_price),
            invoicedUnitPriceMinor: decimal4ToMinorUnits(reqLine.unitPrice),
            qtyVariance: Number(subDecimal4(reqLine.billedQty, remainingUninvoicedReceived)),
            priceVarianceMinor:
              decimal4ToMinorUnits(reqLine.unitPrice) - decimal4ToMinorUnits(poLine.unit_price),
            priceVarianceBps,
            status: lineStatus,
          });

          preparedLines.push({
            poLineId: poLine.line_id,
            skuCode: poLine.sku_code,
            description: poLine.description,
            billedQty: reqLine.billedQty,
            unitPrice: reqLine.unitPrice,
            lineTotalAmount: lineTotal,
          });
        }

        const subtotalAmount = sumDecimal4(preparedLines.map((l) => l.lineTotalAmount));
        const vatAmount = computeVatDecimal4(subtotalAmount, po.vat_rate_bps);
        const totalAmount = addDecimal4(subtotalAmount, vatAmount);
        const matched = reasons.length === 0;
        const status: 'matched' | 'variance_hold' = matched ? 'matched' : 'variance_hold';

        const threeWayMatch: ThreeWayMatchResult = {
          matched,
          status,
          poSubtotalMinor: decimal4ToMinorUnits(po.subtotal_amount),
          grnReceivedValueMinor: decimal4ToMinorUnits(grnValueSum),
          invoiceSubtotalMinor: decimal4ToMinorUnits(subtotalAmount),
          totalVarianceMinor: decimal4ToMinorUnits(subDecimal4(subtotalAmount, grnValueSum)),
          toleranceBps: PRICE_TOLERANCE_BPS,
          reasons,
          lineDiagnostics: diagnostics,
        };

        const invoiceId = `sinv-${randomUUID()}`;
        await tx.query(
          `INSERT INTO supplier_invoices (
             organization_id, id, invoice_number, supplier_invoice_ref, purchase_order_id,
             supplier_id, branch_id, fiscal_period_id, currency_code,
             subtotal_amount, vat_rate_bps, vat_amount, total_amount, paid_amount,
             status, three_way_match_matched, three_way_match_json,
             created_by, created_by_name, idempotency_key
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 0.0000, $14, $15, $16::jsonb, $17, $18, $19)`,
          [
            input.organizationId,
            invoiceId,
            input.invoiceNumber,
            input.supplierInvoiceRef,
            po.id,
            po.supplier_id,
            po.branch_id,
            input.fiscalPeriodId,
            po.currency_code,
            subtotalAmount,
            po.vat_rate_bps,
            vatAmount,
            totalAmount,
            status,
            matched,
            JSON.stringify(threeWayMatch),
            input.actorId,
            input.actorName,
            input.idempotencyKey,
          ]
        );

        for (const l of preparedLines) {
          await tx.query(
            `INSERT INTO supplier_invoice_lines (
               organization_id, supplier_invoice_id, po_line_id, sku_code,
               description, billed_qty, unit_price, line_total_amount
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              input.organizationId,
              invoiceId,
              l.poLineId,
              l.skuCode,
              l.description,
              l.billedQty,
              l.unitPrice,
              l.lineTotalAmount,
            ]
          );
        }

        await this.appendAuditAndOutbox(tx, {
          organizationId: input.organizationId,
          actorId: input.actorId,
          actorName: input.actorName,
          action: matched
            ? 'procurement.invoice.matched'
            : 'procurement.invoice.variance_hold',
          resourceType: 'SupplierInvoice',
          resourceId: invoiceId,
          outcome: 'success',
          summary: `Registered supplier invoice ${input.invoiceNumber} (${status}, ${totalAmount} ${po.currency_code}).`,
        });

        return {
          data: {
            supplierInvoiceId: invoiceId,
            invoiceNumber: input.invoiceNumber,
            status,
            subtotalAmount,
            vatAmount,
            totalAmount,
            threeWayMatch,
          },
          resourceType: 'SupplierInvoice',
          resourceId: invoiceId,
        };
      },
    });
  }

  async approveSupplierInvoice(
    input: ApproveSupplierInvoicePgInput
  ): Promise<IdempotentResult<{ supplierInvoiceId: string; status: 'approved' }>> {
    return this.runIdempotentTx({
      organizationId: input.organizationId,
      idempotencyKey: input.idempotencyKey,
      action: 'procurement.approve_supplier_invoice',
      actorId: input.approverId,
      requestPayload: input,
      execute: async (tx) => {
        const res = await tx.query<{
          id: string;
          invoice_number: string;
          status: string;
          three_way_match_matched: boolean;
          created_by: string;
        }>(
          `SELECT id, invoice_number, status, three_way_match_matched, created_by
             FROM supplier_invoices
            WHERE organization_id = $1 AND id = $2
            FOR UPDATE`,
          [input.organizationId, input.supplierInvoiceId]
        );
        if (res.rows.length === 0) {
          throw new ErpDomainError('INVOICE_NOT_FOUND', 'Supplier invoice not found.', 404);
        }
        const inv = res.rows[0];
        if (!inv.three_way_match_matched || inv.status !== 'matched') {
          throw new ErpDomainError(
            'THREE_WAY_MATCH_REQUIRED',
            `Invoice '${inv.invoice_number}' cannot be approved from status '${inv.status}' without passing 3-way match.`,
            422
          );
        }
        if (inv.created_by === input.approverId) {
          throw new ErpDomainError(
            'SOD_VIOLATION',
            'Separation of duties violation: creator cannot approve their own supplier invoice.',
            403
          );
        }

        await tx.query(
          `UPDATE supplier_invoices
              SET status = 'approved',
                  approved_by = $1,
                  approved_by_name = $2,
                  approved_at = NOW(),
                  updated_at = NOW()
            WHERE organization_id = $3 AND id = $4`,
          [input.approverId, input.approverName, input.organizationId, inv.id]
        );

        await this.appendAuditAndOutbox(tx, {
          organizationId: input.organizationId,
          actorId: input.approverId,
          actorName: input.approverName,
          action: 'procurement.invoice.approved',
          resourceType: 'SupplierInvoice',
          resourceId: inv.id,
          outcome: 'success',
          summary: `Approved matched supplier invoice ${inv.invoice_number}.`,
        });

        return {
          data: { supplierInvoiceId: inv.id, status: 'approved' },
          resourceType: 'SupplierInvoice',
          resourceId: inv.id,
        };
      },
    });
  }

  async postSupplierInvoice(
    input: PostSupplierInvoicePgInput
  ): Promise<IdempotentResult<{ supplierInvoiceId: string; status: 'posted'; journalEntryId: string }>> {
    return this.runIdempotentTx({
      organizationId: input.organizationId,
      idempotencyKey: input.idempotencyKey,
      action: 'procurement.post_supplier_invoice',
      actorId: input.actorId,
      requestPayload: input,
      execute: async (tx) => {
        const res = await tx.query<{
          id: string;
          invoice_number: string;
          purchase_order_id: string;
          fiscal_period_id: string;
          currency_code: CurrencyCode;
          subtotal_amount: string;
          vat_amount: string;
          total_amount: string;
          status: string;
          three_way_match_matched: boolean;
        }>(
          `SELECT id, invoice_number, purchase_order_id, fiscal_period_id, currency_code,
                  subtotal_amount, vat_amount, total_amount, status, three_way_match_matched
             FROM supplier_invoices
            WHERE organization_id = $1 AND id = $2
            FOR UPDATE`,
          [input.organizationId, input.supplierInvoiceId]
        );
        if (res.rows.length === 0) {
          throw new ErpDomainError('INVOICE_NOT_FOUND', 'Supplier invoice not found.', 404);
        }
        const inv = res.rows[0];
        if (inv.status !== 'approved' || !inv.three_way_match_matched) {
          throw new ErpDomainError(
            'INVALID_STATE_TRANSITION',
            `Invoice '${inv.invoice_number}' must be approved and 3-way matched before GL posting.`,
            409
          );
        }

        const lines: DecimalJournalLineInput[] = [
          {
            accountCode: '2020',
            debitAmount: formatScaledToDecimal4(parseDecimal4ToScaled(inv.subtotal_amount)),
            creditAmount: '0.0000',
            memo: `Clear GRNI accrual for ${inv.invoice_number}`,
          },
        ];
        if (compareDecimal4(inv.vat_amount, '0.0000') > 0) {
          lines.push({
            accountCode: '1150',
            debitAmount: formatScaledToDecimal4(parseDecimal4ToScaled(inv.vat_amount)),
            creditAmount: '0.0000',
            memo: `VAT Input Receivable for ${inv.invoice_number}`,
          });
        }
        lines.push({
          accountCode: '2010',
          debitAmount: '0.0000',
          creditAmount: formatScaledToDecimal4(parseDecimal4ToScaled(inv.total_amount)),
          memo: `Trade AP liability ${inv.invoice_number}`,
        });

        const journal = await this.postJournalInsideTx(tx, {
          organizationId: input.organizationId,
          fiscalPeriodId: inv.fiscal_period_id,
          entryNumber: input.journalEntryNumber,
          description: `Post Supplier Invoice ${inv.invoice_number}`,
          currencyCode: inv.currency_code,
          sourceDocType: 'SupplierInvoice',
          sourceDocId: inv.id,
          sourceDocRef: inv.invoice_number,
          actorId: input.actorId,
          actorName: input.actorName,
          lines,
        });

        // Update PO invoiced quantities
        const invLines = await tx.query<{ po_line_id: string; billed_qty: string }>(
          `SELECT po_line_id, billed_qty
             FROM supplier_invoice_lines
            WHERE organization_id = $1 AND supplier_invoice_id = $2`,
          [input.organizationId, inv.id]
        );
        for (const il of invLines.rows) {
          await tx.query(
            `UPDATE purchase_order_lines
                SET invoiced_qty = invoiced_qty + $1
              WHERE organization_id = $2 AND purchase_order_id = $3 AND line_id = $4`,
            [il.billed_qty, input.organizationId, inv.purchase_order_id, il.po_line_id]
          );
        }

        await tx.query(
          `UPDATE supplier_invoices
              SET status = 'posted',
                  posted_by = $1,
                  posted_at = NOW(),
                  journal_entry_id = $2,
                  updated_at = NOW()
            WHERE organization_id = $3 AND id = $4`,
          [input.actorId, journal.journalEntryId, input.organizationId, inv.id]
        );

        return {
          data: {
            supplierInvoiceId: inv.id,
            status: 'posted',
            journalEntryId: journal.journalEntryId,
          },
          resourceType: 'SupplierInvoice',
          resourceId: inv.id,
        };
      },
    });
  }

  async postSupplierPayment(
    input: PostSupplierPaymentPgInput
  ): Promise<
    IdempotentResult<{
      paymentId: string;
      paymentNumber: string;
      invoiceStatus: 'posted' | 'paid';
      poStatus: string;
      journalEntryId: string;
    }>
  > {
    return this.runIdempotentTx({
      organizationId: input.organizationId,
      idempotencyKey: input.idempotencyKey,
      action: 'procurement.post_supplier_payment',
      actorId: input.actorId,
      requestPayload: input,
      execute: async (tx) => {
        const invRes = await tx.query<{
          id: string;
          invoice_number: string;
          purchase_order_id: string;
          supplier_id: string;
          currency_code: CurrencyCode;
          total_amount: string;
          paid_amount: string;
          status: string;
        }>(
          `SELECT id, invoice_number, purchase_order_id, supplier_id, currency_code,
                  total_amount, paid_amount, status
             FROM supplier_invoices
            WHERE organization_id = $1 AND id = $2
            FOR UPDATE`,
          [input.organizationId, input.supplierInvoiceId]
        );
        if (invRes.rows.length === 0) {
          throw new ErpDomainError('INVOICE_NOT_FOUND', 'Supplier invoice not found.', 404);
        }
        const inv = invRes.rows[0];
        if (inv.status !== 'posted') {
          throw new ErpDomainError(
            'INVALID_STATE_TRANSITION',
            `Cannot pay invoice '${inv.invoice_number}' from status '${inv.status}'.`,
            409
          );
        }

        const remaining = subDecimal4(inv.total_amount, inv.paid_amount);
        if (compareDecimal4(input.amount, '0.0000') <= 0 || compareDecimal4(input.amount, remaining) > 0) {
          throw new ErpDomainError(
            'OVERPAYMENT_BLOCKED',
            `Payment amount ${input.amount} exceeds remaining invoice balance ${remaining}.`,
            422
          );
        }

        const paymentId = `spay-${randomUUID()}`;
        const payAmt = formatScaledToDecimal4(parseDecimal4ToScaled(input.amount));

        const journal = await this.postJournalInsideTx(tx, {
          organizationId: input.organizationId,
          fiscalPeriodId: input.fiscalPeriodId,
          entryNumber: input.journalEntryNumber,
          description: `Supplier Payment ${input.paymentNumber} for ${inv.invoice_number}`,
          currencyCode: inv.currency_code,
          sourceDocType: 'SupplierPayment',
          sourceDocId: paymentId,
          sourceDocRef: input.paymentNumber,
          actorId: input.actorId,
          actorName: input.actorName,
          lines: [
            {
              accountCode: '2010',
              debitAmount: payAmt,
              creditAmount: '0.0000',
              memo: `Settle AP ${inv.invoice_number}`,
            },
            {
              accountCode: input.bankAccountCode,
              debitAmount: '0.0000',
              creditAmount: payAmt,
              memo: `Bank disbursement ${input.paymentReference}`,
            },
          ],
        });

        await tx.query(
          `INSERT INTO supplier_payments (
             organization_id, id, payment_number, supplier_invoice_id, purchase_order_id,
             supplier_id, fiscal_period_id, currency_code, amount, payment_method,
             bank_account_code, payment_reference, status, journal_entry_id,
             paid_by, paid_by_name, idempotency_key
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'posted', $13, $14, $15, $16)`,
          [
            input.organizationId,
            paymentId,
            input.paymentNumber,
            inv.id,
            inv.purchase_order_id,
            inv.supplier_id,
            input.fiscalPeriodId,
            inv.currency_code,
            payAmt,
            input.paymentMethod,
            input.bankAccountCode,
            input.paymentReference,
            journal.journalEntryId,
            input.actorId,
            input.actorName,
            input.idempotencyKey,
          ]
        );

        const nextPaid = addDecimal4(inv.paid_amount, payAmt);
        const invoiceStatus: 'posted' | 'paid' =
          compareDecimal4(nextPaid, inv.total_amount) === 0 ? 'paid' : 'posted';

        await tx.query(
          `UPDATE supplier_invoices
              SET paid_amount = $1, status = $2, updated_at = NOW()
            WHERE organization_id = $3 AND id = $4`,
          [nextPaid, invoiceStatus, input.organizationId, inv.id]
        );

        // Auto-close PO if fully received and all ordered qty is invoiced & paid
        const poState = await tx.query<{ status: string }>(
          `SELECT status FROM purchase_orders WHERE organization_id = $1 AND id = $2 FOR UPDATE`,
          [input.organizationId, inv.purchase_order_id]
        );
        let poStatus = poState.rows[0]?.status ?? 'received';

        if (invoiceStatus === 'paid' && poStatus === 'received') {
          const openLineCheck = await tx.query<{ cnt: string }>(
            `SELECT COUNT(*)::text AS cnt
               FROM purchase_order_lines
              WHERE organization_id = $1 AND purchase_order_id = $2
                AND (received_qty < ordered_qty OR invoiced_qty < ordered_qty)`,
            [input.organizationId, inv.purchase_order_id]
          );
          const unpaidInvCheck = await tx.query<{ cnt: string }>(
            `SELECT COUNT(*)::text AS cnt
               FROM supplier_invoices
              WHERE organization_id = $1 AND purchase_order_id = $2 AND status <> 'paid'`,
            [input.organizationId, inv.purchase_order_id]
          );

          if (openLineCheck.rows[0].cnt === '0' && unpaidInvCheck.rows[0].cnt === '0') {
            poStatus = 'closed';
            await tx.query(
              `UPDATE purchase_orders SET status = 'closed', updated_at = NOW()
                WHERE organization_id = $1 AND id = $2`,
              [input.organizationId, inv.purchase_order_id]
            );
          }
        }

        return {
          data: {
            paymentId,
            paymentNumber: input.paymentNumber,
            invoiceStatus,
            poStatus,
            journalEntryId: journal.journalEntryId,
          },
          resourceType: 'SupplierPayment',
          resourceId: paymentId,
        };
      },
    });
  }

  // ==========================================================================
  // 4. Sales Order-to-Cash (O2C) Domain
  // ==========================================================================

  async createCustomer(
    input: CreateCustomerPgInput
  ): Promise<IdempotentResult<{ customerId: string; code: string }>> {
    return this.runIdempotentTx({
      organizationId: input.organizationId,
      idempotencyKey: input.idempotencyKey,
      action: 'sales.create_customer',
      actorId: input.actorId,
      requestPayload: input,
      execute: async (tx) => {
        const customerId = `cust-${randomUUID()}`;
        await tx.query(
          `INSERT INTO customers (
             organization_id, id, code, name, tin_number, vat_registered,
             email, phone, city, credit_limit_amount, payment_terms_days,
             status, created_by
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'active', $12)`,
          [
            input.organizationId,
            customerId,
            input.code,
            input.name,
            input.tinNumber ?? '',
            input.vatRegistered ?? true,
            input.email ?? '',
            input.phone ?? '',
            input.city ?? '',
            formatScaledToDecimal4(parseDecimal4ToScaled(input.creditLimitAmount)),
            input.paymentTermsDays ?? 30,
            input.actorId,
          ]
        );
        await this.appendAuditAndOutbox(tx, {
          organizationId: input.organizationId,
          actorId: input.actorId,
          actorName: input.actorName,
          action: 'sales.customer.created',
          resourceType: 'Customer',
          resourceId: customerId,
          outcome: 'success',
          summary: `Registered customer '${input.name}' (${input.code}).`,
        });
        return {
          data: { customerId, code: input.code },
          resourceType: 'Customer',
          resourceId: customerId,
        };
      },
    });
  }

  async createSalesOrder(
    input: CreateSalesOrderPgInput
  ): Promise<
    IdempotentResult<{
      salesOrderId: string;
      orderNumber: string;
      subtotalAmount: string;
      vatAmount: string;
      totalAmount: string;
      status: 'confirmed';
    }>
  > {
    if (!input.lines.length) {
      throw new ErpDomainError('EMPTY_LINES', 'Sales order requires at least 1 line item.', 422);
    }

    return this.runIdempotentTx({
      organizationId: input.organizationId,
      idempotencyKey: input.idempotencyKey,
      action: 'sales.create_order',
      actorId: input.actorId,
      requestPayload: input,
      execute: async (tx) => {
        const custRes = await tx.query<{
          id: string;
          status: string;
          credit_limit_amount: string;
        }>(
          `SELECT id, status, credit_limit_amount
             FROM customers
            WHERE organization_id = $1 AND id = $2
            FOR SHARE`,
          [input.organizationId, input.customerId]
        );
        if (custRes.rows.length === 0) {
          throw new ErpDomainError('CUSTOMER_NOT_FOUND', 'Customer not found in organization.', 404);
        }
        const customer = custRes.rows[0];
        if (customer.status !== 'active') {
          throw new ErpDomainError('CUSTOMER_ON_HOLD', `Customer is '${customer.status}' and cannot place orders.`, 409);
        }

        // Lock requested stock items in deterministic sorted ID order to prevent deadlocks
        const distinctStockIds = Array.from(new Set(input.lines.map((l) => l.stockItemId))).sort();
        const stockRes = await tx.query<{
          id: string;
          sku_code: string;
          unit_of_measure: string;
          warehouse_id: string;
          on_hand_qty: string;
          reserved_qty: string;
          weighted_avg_cost: string;
        }>(
          `SELECT id, sku_code, unit_of_measure, warehouse_id, on_hand_qty, reserved_qty, weighted_avg_cost
             FROM stock_items
            WHERE organization_id = $1 AND id = ANY($2::varchar[])
            ORDER BY id ASC
            FOR UPDATE`,
          [input.organizationId, distinctStockIds]
        );
        const stockMap = new Map(stockRes.rows.map((s) => [s.id, s]));

        const preparedLines = input.lines.map((l) => {
          const item = stockMap.get(l.stockItemId);
          if (!item || item.warehouse_id !== input.warehouseId) {
            throw new ErpDomainError(
              'STOCK_NOT_FOUND',
              `Stock item '${l.stockItemId}' not found in warehouse '${input.warehouseId}'.`,
              404
            );
          }
          const freeQty = subDecimal4(item.on_hand_qty, item.reserved_qty);
          if (compareDecimal4(l.orderedQty, freeQty) > 0) {
            throw new ErpDomainError(
              'INSUFFICIENT_STOCK',
              `Insufficient unreserved stock for ${item.sku_code}. Ordered ${l.orderedQty}, available ${freeQty}.`,
              409
            );
          }
          item.reserved_qty = addDecimal4(item.reserved_qty, l.orderedQty);
          return {
            ...l,
            skuCode: item.sku_code,
            unitOfMeasure: item.unit_of_measure,
            lineTotalAmount: multiplyDecimal4(l.orderedQty, l.unitPrice),
          };
        });

        const subtotalAmount = sumDecimal4(preparedLines.map((l) => l.lineTotalAmount));
        const vatAmount = computeVatDecimal4(subtotalAmount, input.vatRateBps);
        const totalAmount = addDecimal4(subtotalAmount, vatAmount);

        // Enforce customer credit limit (open AR + new order <= credit limit)
        if (compareDecimal4(customer.credit_limit_amount, '0.0000') > 0) {
          const openArRes = await tx.query<{ open_ar: string }>(
            `SELECT COALESCE(SUM(total_amount - collected_amount), 0)::text AS open_ar
               FROM sales_invoices
              WHERE organization_id = $1 AND customer_id = $2 AND status IN ('posted', 'partially_paid')`,
            [input.organizationId, input.customerId]
          );
          const projectedExposure = addDecimal4(openArRes.rows[0]?.open_ar ?? '0.0000', totalAmount);
          if (compareDecimal4(projectedExposure, customer.credit_limit_amount) > 0) {
            throw new ErpDomainError(
              'CREDIT_LIMIT_EXCEEDED',
              `Projected AR exposure ${projectedExposure} exceeds customer credit limit ${customer.credit_limit_amount}.`,
              422
            );
          }
        }

        const salesOrderId = `so-${randomUUID()}`;
        await tx.query(
          `INSERT INTO sales_orders (
             organization_id, id, order_number, customer_id, branch_id, warehouse_id,
             currency_code, subtotal_amount, vat_rate_bps, vat_amount, total_amount,
             status, created_by, idempotency_key
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'confirmed', $12, $13)`,
          [
            input.organizationId,
            salesOrderId,
            input.orderNumber,
            input.customerId,
            input.branchId,
            input.warehouseId,
            input.currencyCode,
            subtotalAmount,
            input.vatRateBps,
            vatAmount,
            totalAmount,
            input.actorId,
            input.idempotencyKey,
          ]
        );

        for (const l of preparedLines) {
          await tx.query(
            `INSERT INTO sales_order_lines (
               organization_id, sales_order_id, line_id, stock_item_id, sku_code,
               description, unit_of_measure, ordered_qty, reserved_qty,
               delivered_qty, invoiced_qty, unit_price, line_total_amount
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, 0.0000, 0.0000, $9, $10)`,
            [
              input.organizationId,
              salesOrderId,
              l.lineId,
              l.stockItemId,
              l.skuCode,
              l.description,
              l.unitOfMeasure,
              l.orderedQty,
              l.unitPrice,
              l.lineTotalAmount,
            ]
          );
        }

        // Persist stock reservations atomically
        for (const stockId of distinctStockIds) {
          const item = stockMap.get(stockId)!;
          await tx.query(
            `UPDATE stock_items
                SET reserved_qty = $1, version = version + 1, updated_at = NOW()
              WHERE organization_id = $2 AND id = $3`,
            [item.reserved_qty, input.organizationId, item.id]
          );
        }

        await this.appendAuditAndOutbox(tx, {
          organizationId: input.organizationId,
          actorId: input.actorId,
          actorName: input.actorName,
          action: 'sales.order.confirmed',
          resourceType: 'SalesOrder',
          resourceId: salesOrderId,
          outcome: 'success',
          summary: `Confirmed Sales Order ${input.orderNumber} (${totalAmount} ${input.currencyCode}) with atomic stock reservation.`,
        });

        return {
          data: {
            salesOrderId,
            orderNumber: input.orderNumber,
            subtotalAmount,
            vatAmount,
            totalAmount,
            status: 'confirmed',
          },
          resourceType: 'SalesOrder',
          resourceId: salesOrderId,
        };
      },
    });
  }

  async postSalesDelivery(
    input: PostSalesDeliveryPgInput
  ): Promise<
    IdempotentResult<{
      deliveryId: string;
      deliveryNumber: string;
      totalCogsAmount: string;
      orderStatus: 'partially_delivered' | 'delivered';
      cogsJournalEntryId: string;
      stockMovementIds: string[];
    }>
  > {
    return this.runIdempotentTx({
      organizationId: input.organizationId,
      idempotencyKey: input.idempotencyKey,
      action: 'sales.post_delivery',
      actorId: input.actorId,
      requestPayload: input,
      execute: async (tx) => {
        const soRes = await tx.query<{
          id: string;
          order_number: string;
          customer_id: string;
          branch_id: string;
          warehouse_id: string;
          currency_code: CurrencyCode;
          status: string;
        }>(
          `SELECT id, order_number, customer_id, branch_id, warehouse_id, currency_code, status
             FROM sales_orders
            WHERE organization_id = $1 AND id = $2
            FOR UPDATE`,
          [input.organizationId, input.salesOrderId]
        );
        if (soRes.rows.length === 0) {
          throw new ErpDomainError('SALES_ORDER_NOT_FOUND', 'Sales order not found.', 404);
        }
        const so = soRes.rows[0];
        if (so.status !== 'confirmed' && so.status !== 'partially_delivered') {
          throw new ErpDomainError(
            'INVALID_STATE_TRANSITION',
            `Cannot dispatch delivery for sales order '${so.order_number}' in status '${so.status}'.`,
            409
          );
        }

        const soLinesRes = await tx.query<{
          line_id: string;
          stock_item_id: string;
          sku_code: string;
          ordered_qty: string;
          reserved_qty: string;
          delivered_qty: string;
        }>(
          `SELECT line_id, stock_item_id, sku_code, ordered_qty, reserved_qty, delivered_qty
             FROM sales_order_lines
            WHERE organization_id = $1 AND sales_order_id = $2
            ORDER BY line_id ASC
            FOR UPDATE`,
          [input.organizationId, so.id]
        );
        const soLineMap = new Map(soLinesRes.rows.map((l) => [l.line_id, l]));

        const stockIds = Array.from(new Set(soLinesRes.rows.map((l) => l.stock_item_id))).sort();
        const stockRes = await tx.query<{
          id: string;
          sku_code: string;
          on_hand_qty: string;
          reserved_qty: string;
          weighted_avg_cost: string;
          total_value_amount: string;
        }>(
          `SELECT id, sku_code, on_hand_qty, reserved_qty, weighted_avg_cost, total_value_amount
             FROM stock_items
            WHERE organization_id = $1 AND id = ANY($2::varchar[])
            ORDER BY id ASC
            FOR UPDATE`,
          [input.organizationId, stockIds]
        );
        const stockMap = new Map(stockRes.rows.map((s) => [s.id, s]));

        const deliveryEntries: Array<{
          soLine: (typeof soLinesRes.rows)[number];
          stockItem: (typeof stockRes.rows)[number];
          deliveredQty: string;
          unitCost: string;
          cogsAmount: string;
          nextOnHand: string;
        }> = [];

        for (const reqLine of input.lines) {
          const soLine = soLineMap.get(reqLine.soLineId);
          if (!soLine) {
            throw new ErpDomainError('SO_LINE_NOT_FOUND', `Sales order line '${reqLine.soLineId}' not found.`, 404);
          }
          if (compareDecimal4(reqLine.deliveredQty, '0.0000') <= 0) {
            throw new ErpDomainError('INVALID_QUANTITY', 'Delivered quantity must be positive.', 422);
          }
          const nextDelivered = addDecimal4(soLine.delivered_qty, reqLine.deliveredQty);
          if (compareDecimal4(nextDelivered, soLine.ordered_qty) > 0) {
            throw new ErpDomainError(
              'OVER_DELIVERY_BLOCKED',
              `Over-delivery blocked on ${soLine.sku_code}: delivered ${nextDelivered} exceeds ordered ${soLine.ordered_qty}.`,
              422
            );
          }

          const stockItem = stockMap.get(soLine.stock_item_id)!;
          if (compareDecimal4(reqLine.deliveredQty, stockItem.on_hand_qty) > 0) {
            throw new ErpDomainError(
              'INSUFFICIENT_STOCK',
              `Insufficient on-hand stock for ${stockItem.sku_code} during dispatch.`,
              409
            );
          }

          const unitCost = formatScaledToDecimal4(parseDecimal4ToScaled(stockItem.weighted_avg_cost));
          const cogsAmount = multiplyDecimal4(reqLine.deliveredQty, unitCost);
          const nextOnHand = subDecimal4(stockItem.on_hand_qty, reqLine.deliveredQty);
          const releaseReserved =
            compareDecimal4(reqLine.deliveredQty, stockItem.reserved_qty) <= 0
              ? reqLine.deliveredQty
              : stockItem.reserved_qty;
          const nextReserved = subDecimal4(stockItem.reserved_qty, releaseReserved);
          const nextTotalVal =
            compareDecimal4(nextOnHand, '0.0000') === 0
              ? '0.0000'
              : subDecimal4(stockItem.total_value_amount, cogsAmount);

          stockItem.on_hand_qty = nextOnHand;
          stockItem.reserved_qty = nextReserved;
          stockItem.total_value_amount = nextTotalVal;
          soLine.delivered_qty = nextDelivered;
          soLine.reserved_qty = subDecimal4(
            soLine.reserved_qty,
            compareDecimal4(reqLine.deliveredQty, soLine.reserved_qty) <= 0
              ? reqLine.deliveredQty
              : soLine.reserved_qty
          );

          deliveryEntries.push({
            soLine,
            stockItem,
            deliveredQty: reqLine.deliveredQty,
            unitCost,
            cogsAmount,
            nextOnHand,
          });
        }

        const totalCogsAmount = sumDecimal4(deliveryEntries.map((d) => d.cogsAmount));
        const deliveryId = `del-${randomUUID()}`;

        // 1. Post balanced COGS journal (DR 5020 COGS / CR 1210 Inventory)
        const cogsJournal = await this.postJournalInsideTx(tx, {
          organizationId: input.organizationId,
          fiscalPeriodId: input.fiscalPeriodId,
          entryNumber: input.cogsJournalEntryNumber,
          description: `COGS Dispatch ${input.deliveryNumber} for ${so.order_number}`,
          currencyCode: so.currency_code,
          sourceDocType: 'SalesDelivery',
          sourceDocId: deliveryId,
          sourceDocRef: input.deliveryNumber,
          actorId: input.actorId,
          actorName: input.actorName,
          lines: [
            {
              accountCode: '5020',
              debitAmount: totalCogsAmount,
              creditAmount: '0.0000',
              memo: `COGS recognition ${input.deliveryNumber}`,
            },
            {
              accountCode: '1210',
              debitAmount: '0.0000',
              creditAmount: totalCogsAmount,
              memo: `Inventory issue ${input.deliveryNumber}`,
            },
          ],
        });

        // 2. Insert Sales Delivery header
        await tx.query(
          `INSERT INTO sales_deliveries (
             organization_id, id, delivery_number, sales_order_id, customer_id,
             warehouse_id, total_cogs_amount, status, cogs_journal_entry_id,
             dispatched_by, idempotency_key
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'posted', $8, $9, $10)`,
          [
            input.organizationId,
            deliveryId,
            input.deliveryNumber,
            so.id,
            so.customer_id,
            so.warehouse_id,
            totalCogsAmount,
            cogsJournal.journalEntryId,
            input.actorId,
            input.idempotencyKey,
          ]
        );

        const stockMovementIds: string[] = [];
        for (const entry of deliveryEntries) {
          await tx.query(
            `INSERT INTO sales_delivery_lines (
               organization_id, sales_delivery_id, so_line_id, stock_item_id,
               sku_code, delivered_qty, unit_cost, cogs_total_amount
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              input.organizationId,
              deliveryId,
              entry.soLine.line_id,
              entry.stockItem.id,
              entry.stockItem.sku_code,
              entry.deliveredQty,
              entry.unitCost,
              entry.cogsAmount,
            ]
          );

          await tx.query(
            `UPDATE sales_order_lines
                SET delivered_qty = $1, reserved_qty = $2
              WHERE organization_id = $3 AND sales_order_id = $4 AND line_id = $5`,
            [
              entry.soLine.delivered_qty,
              entry.soLine.reserved_qty,
              input.organizationId,
              so.id,
              entry.soLine.line_id,
            ]
          );

          await tx.query(
            `UPDATE stock_items
                SET on_hand_qty = $1,
                    reserved_qty = $2,
                    total_value_amount = $3,
                    version = version + 1,
                    updated_at = NOW()
              WHERE organization_id = $4 AND id = $5`,
            [
              entry.stockItem.on_hand_qty,
              entry.stockItem.reserved_qty,
              entry.stockItem.total_value_amount,
              input.organizationId,
              entry.stockItem.id,
            ]
          );

          const movId = `mov-${randomUUID()}`;
          await tx.query(
            `INSERT INTO stock_movements (
               organization_id, id, movement_number, stock_item_id, sku_code,
               branch_id, warehouse_id, movement_type, quantity_delta, unit_cost,
               total_value_amount, balance_after_qty, source_doc_type, source_doc_id,
               source_doc_number, journal_entry_id, actor_id, actor_name, idempotency_key
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'issue', $8, $9, $10, $11, 'SalesDelivery', $12, $13, $14, $15, $16, $17)`,
            [
              input.organizationId,
              movId,
              `MOV-ISS-${randomUUID().slice(0, 8).toUpperCase()}`,
              entry.stockItem.id,
              entry.stockItem.sku_code,
              so.branch_id,
              so.warehouse_id,
              formatScaledToDecimal4(-parseDecimal4ToScaled(entry.deliveredQty)),
              entry.unitCost,
              formatScaledToDecimal4(-parseDecimal4ToScaled(entry.cogsAmount)),
              entry.nextOnHand,
              deliveryId,
              input.deliveryNumber,
              cogsJournal.journalEntryId,
              input.actorId,
              input.actorName,
              input.idempotencyKey,
            ]
          );
          stockMovementIds.push(movId);
        }

        const fullyDelivered = soLinesRes.rows.every(
          (l) => compareDecimal4(l.delivered_qty, l.ordered_qty) === 0
        );
        const orderStatus: 'partially_delivered' | 'delivered' = fullyDelivered
          ? 'delivered'
          : 'partially_delivered';

        await tx.query(
          `UPDATE sales_orders SET status = $1, updated_at = NOW()
            WHERE organization_id = $2 AND id = $3`,
          [orderStatus, input.organizationId, so.id]
        );

        await this.appendAuditAndOutbox(tx, {
          organizationId: input.organizationId,
          actorId: input.actorId,
          actorName: input.actorName,
          action: 'sales.delivery.posted',
          resourceType: 'SalesDelivery',
          resourceId: deliveryId,
          outcome: 'success',
          summary: `Dispatched delivery ${input.deliveryNumber} (COGS ${totalCogsAmount} ${so.currency_code}).`,
        });

        return {
          data: {
            deliveryId,
            deliveryNumber: input.deliveryNumber,
            totalCogsAmount,
            orderStatus,
            cogsJournalEntryId: cogsJournal.journalEntryId,
            stockMovementIds,
          },
          resourceType: 'SalesDelivery',
          resourceId: deliveryId,
        };
      },
    });
  }

  async postSalesInvoice(
    input: PostSalesInvoicePgInput
  ): Promise<
    IdempotentResult<{
      salesInvoiceId: string;
      invoiceNumber: string;
      subtotalAmount: string;
      vatAmount: string;
      totalAmount: string;
      journalEntryId: string;
    }>
  > {
    return this.runIdempotentTx({
      organizationId: input.organizationId,
      idempotencyKey: input.idempotencyKey,
      action: 'sales.post_invoice',
      actorId: input.actorId,
      requestPayload: input,
      execute: async (tx) => {
        const soRes = await tx.query<{
          id: string;
          order_number: string;
          customer_id: string;
          branch_id: string;
          currency_code: CurrencyCode;
          vat_rate_bps: number;
          status: string;
        }>(
          `SELECT id, order_number, customer_id, branch_id, currency_code, vat_rate_bps, status
             FROM sales_orders
            WHERE organization_id = $1 AND id = $2
            FOR UPDATE`,
          [input.organizationId, input.salesOrderId]
        );
        if (soRes.rows.length === 0) {
          throw new ErpDomainError('SALES_ORDER_NOT_FOUND', 'Sales order not found.', 404);
        }
        const so = soRes.rows[0];
        if (so.status !== 'partially_delivered' && so.status !== 'delivered') {
          throw new ErpDomainError(
            'INVALID_STATE_TRANSITION',
            `Sales order '${so.order_number}' must be delivered before invoicing (status: '${so.status}').`,
            409
          );
        }

        const linesRes = await tx.query<{
          line_id: string;
          delivered_qty: string;
          invoiced_qty: string;
          unit_price: string;
        }>(
          `SELECT line_id, delivered_qty, invoiced_qty, unit_price
             FROM sales_order_lines
            WHERE organization_id = $1 AND sales_order_id = $2
            ORDER BY line_id ASC
            FOR UPDATE`,
          [input.organizationId, so.id]
        );

        const billableLines = linesRes.rows
          .map((l) => ({
            lineId: l.line_id,
            billQty: subDecimal4(l.delivered_qty, l.invoiced_qty),
            unitPrice: l.unit_price,
            deliveredQty: l.delivered_qty,
          }))
          .filter((l) => compareDecimal4(l.billQty, '0.0000') > 0);

        if (billableLines.length === 0) {
          throw new ErpDomainError(
            'NOTHING_TO_INVOICE',
            `All delivered quantities on sales order '${so.order_number}' have already been invoiced.`,
            409
          );
        }

        const subtotalAmount = sumDecimal4(
          billableLines.map((l) => multiplyDecimal4(l.billQty, l.unitPrice))
        );
        const vatAmount = computeVatDecimal4(subtotalAmount, so.vat_rate_bps);
        const totalAmount = addDecimal4(subtotalAmount, vatAmount);
        const salesInvoiceId = `arinv-${randomUUID()}`;

        const journalLines: DecimalJournalLineInput[] = [
          {
            accountCode: '1110',
            debitAmount: totalAmount,
            creditAmount: '0.0000',
            memo: `Trade AR ${input.invoiceNumber}`,
          },
          {
            accountCode: '4010',
            debitAmount: '0.0000',
            creditAmount: subtotalAmount,
            memo: `Sales revenue ${input.invoiceNumber}`,
          },
        ];
        if (compareDecimal4(vatAmount, '0.0000') > 0) {
          journalLines.push({
            accountCode: '2150',
            debitAmount: '0.0000',
            creditAmount: vatAmount,
            memo: `VAT Output Payable ${input.invoiceNumber}`,
          });
        }

        const journal = await this.postJournalInsideTx(tx, {
          organizationId: input.organizationId,
          fiscalPeriodId: input.fiscalPeriodId,
          entryNumber: input.journalEntryNumber,
          description: `Sales Invoice ${input.invoiceNumber} for ${so.order_number}`,
          currencyCode: so.currency_code,
          sourceDocType: 'SalesInvoice',
          sourceDocId: salesInvoiceId,
          sourceDocRef: input.invoiceNumber,
          actorId: input.actorId,
          actorName: input.actorName,
          lines: journalLines,
        });

        await tx.query(
          `INSERT INTO sales_invoices (
             organization_id, id, invoice_number, sales_order_id, customer_id,
             branch_id, fiscal_period_id, currency_code, subtotal_amount,
             vat_rate_bps, vat_amount, total_amount, collected_amount,
             status, journal_entry_id, created_by, idempotency_key
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 0.0000, 'posted', $13, $14, $15)`,
          [
            input.organizationId,
            salesInvoiceId,
            input.invoiceNumber,
            so.id,
            so.customer_id,
            so.branch_id,
            input.fiscalPeriodId,
            so.currency_code,
            subtotalAmount,
            so.vat_rate_bps,
            vatAmount,
            totalAmount,
            journal.journalEntryId,
            input.actorId,
            input.idempotencyKey,
          ]
        );

        for (const bl of billableLines) {
          await tx.query(
            `UPDATE sales_order_lines
                SET invoiced_qty = $1
              WHERE organization_id = $2 AND sales_order_id = $3 AND line_id = $4`,
            [bl.deliveredQty, input.organizationId, so.id, bl.lineId]
          );
        }

        if (so.status === 'delivered') {
          await tx.query(
            `UPDATE sales_orders SET status = 'invoiced', updated_at = NOW()
              WHERE organization_id = $1 AND id = $2`,
            [input.organizationId, so.id]
          );
        }

        return {
          data: {
            salesInvoiceId,
            invoiceNumber: input.invoiceNumber,
            subtotalAmount,
            vatAmount,
            totalAmount,
            journalEntryId: journal.journalEntryId,
          },
          resourceType: 'SalesInvoice',
          resourceId: salesInvoiceId,
        };
      },
    });
  }

  async postCustomerPayment(
    input: PostCustomerPaymentPgInput
  ): Promise<
    IdempotentResult<{
      receiptId: string;
      receiptNumber: string;
      invoiceStatus: 'partially_paid' | 'paid';
      orderStatus: string;
      journalEntryId: string;
    }>
  > {
    return this.runIdempotentTx({
      organizationId: input.organizationId,
      idempotencyKey: input.idempotencyKey,
      action: 'sales.post_customer_payment',
      actorId: input.actorId,
      requestPayload: input,
      execute: async (tx) => {
        const invRes = await tx.query<{
          id: string;
          invoice_number: string;
          sales_order_id: string;
          customer_id: string;
          currency_code: CurrencyCode;
          total_amount: string;
          collected_amount: string;
          status: string;
        }>(
          `SELECT id, invoice_number, sales_order_id, customer_id, currency_code,
                  total_amount, collected_amount, status
             FROM sales_invoices
            WHERE organization_id = $1 AND id = $2
            FOR UPDATE`,
          [input.organizationId, input.salesInvoiceId]
        );
        if (invRes.rows.length === 0) {
          throw new ErpDomainError('SALES_INVOICE_NOT_FOUND', 'Sales invoice not found.', 404);
        }
        const inv = invRes.rows[0];
        if (inv.status !== 'posted' && inv.status !== 'partially_paid') {
          throw new ErpDomainError(
            'INVALID_STATE_TRANSITION',
            `Cannot record receipt for sales invoice '${inv.invoice_number}' in status '${inv.status}'.`,
            409
          );
        }

        const remaining = subDecimal4(inv.total_amount, inv.collected_amount);
        if (compareDecimal4(input.amount, '0.0000') <= 0 || compareDecimal4(input.amount, remaining) > 0) {
          throw new ErpDomainError(
            'OVERPAYMENT_BLOCKED',
            `Receipt amount ${input.amount} exceeds remaining receivable balance ${remaining}.`,
            422
          );
        }

        const receiptId = `rcpt-${randomUUID()}`;
        const payAmt = formatScaledToDecimal4(parseDecimal4ToScaled(input.amount));

        const journal = await this.postJournalInsideTx(tx, {
          organizationId: input.organizationId,
          fiscalPeriodId: input.fiscalPeriodId,
          entryNumber: input.journalEntryNumber,
          description: `Customer Receipt ${input.receiptNumber} for ${inv.invoice_number}`,
          currencyCode: inv.currency_code,
          sourceDocType: 'CustomerPayment',
          sourceDocId: receiptId,
          sourceDocRef: input.receiptNumber,
          actorId: input.actorId,
          actorName: input.actorName,
          lines: [
            {
              accountCode: input.bankAccountCode,
              debitAmount: payAmt,
              creditAmount: '0.0000',
              memo: `Customer collection ${input.paymentReference}`,
            },
            {
              accountCode: '1110',
              debitAmount: '0.0000',
              creditAmount: payAmt,
              memo: `Clear AR ${inv.invoice_number}`,
            },
          ],
        });

        await tx.query(
          `INSERT INTO customer_payments (
             organization_id, id, receipt_number, sales_invoice_id, sales_order_id,
             customer_id, fiscal_period_id, currency_code, amount, payment_method,
             bank_account_code, payment_reference, status, journal_entry_id,
             received_by, idempotency_key
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'posted', $13, $14, $15)`,
          [
            input.organizationId,
            receiptId,
            input.receiptNumber,
            inv.id,
            inv.sales_order_id,
            inv.customer_id,
            input.fiscalPeriodId,
            inv.currency_code,
            payAmt,
            input.paymentMethod,
            input.bankAccountCode,
            input.paymentReference,
            journal.journalEntryId,
            input.actorId,
            input.idempotencyKey,
          ]
        );

        const nextCollected = addDecimal4(inv.collected_amount, payAmt);
        const invoiceStatus: 'partially_paid' | 'paid' =
          compareDecimal4(nextCollected, inv.total_amount) === 0 ? 'paid' : 'partially_paid';

        await tx.query(
          `UPDATE sales_invoices
              SET collected_amount = $1, status = $2, updated_at = NOW()
            WHERE organization_id = $3 AND id = $4`,
          [nextCollected, invoiceStatus, input.organizationId, inv.id]
        );

        const soState = await tx.query<{ status: string }>(
          `SELECT status FROM sales_orders WHERE organization_id = $1 AND id = $2 FOR UPDATE`,
          [input.organizationId, inv.sales_order_id]
        );
        let orderStatus = soState.rows[0]?.status ?? 'invoiced';

        if (invoiceStatus === 'paid' && orderStatus === 'invoiced') {
          const unpaidCheck = await tx.query<{ cnt: string }>(
            `SELECT COUNT(*)::text AS cnt
               FROM sales_invoices
              WHERE organization_id = $1 AND sales_order_id = $2 AND status <> 'paid'`,
            [input.organizationId, inv.sales_order_id]
          );
          if (unpaidCheck.rows[0].cnt === '0') {
            orderStatus = 'closed';
            await tx.query(
              `UPDATE sales_orders SET status = 'closed', updated_at = NOW()
                WHERE organization_id = $1 AND id = $2`,
              [input.organizationId, inv.sales_order_id]
            );
          }
        }

        return {
          data: {
            receiptId,
            receiptNumber: input.receiptNumber,
            invoiceStatus,
            orderStatus,
            journalEntryId: journal.journalEntryId,
          },
          resourceType: 'CustomerPayment',
          resourceId: receiptId,
        };
      },
    });
  }

  // ==========================================================================
  // 5. Audit Chain Verification (Tamper-Evidence Check)
  // ==========================================================================

  async verifyAuditHashChain(
    organizationId: string
  ): Promise<{ valid: boolean; checkedCount: number; brokenAtEventId?: string }> {
    return this.db.withTenantTransaction(organizationId, async (tx) => {
      const res = await tx.query<{
        id: string;
        actor_id: string;
        action: string;
        resource_type: string;
        resource_id: string;
        outcome: string;
        summary: string;
        prev_hash: string;
        event_hash: string;
      }>(
        `SELECT id, actor_id, action, resource_type, resource_id, outcome, summary, prev_hash, event_hash
           FROM audit_events
          WHERE organization_id = $1
          ORDER BY event_seq ASC`,
        [organizationId]
      );

      let expectedPrev = GENESIS_HASH;
      for (const row of res.rows) {
        if (row.prev_hash !== expectedPrev) {
          return { valid: false, checkedCount: res.rows.length, brokenAtEventId: row.id };
        }
        const computed = sha256Hex(
          [
            row.prev_hash,
            organizationId,
            row.id,
            row.actor_id,
            row.action,
            row.resource_type,
            row.resource_id,
            row.outcome,
            row.summary,
          ].join('|')
        );
        if (computed !== row.event_hash) {
          return { valid: false, checkedCount: res.rows.length, brokenAtEventId: row.id };
        }
        expectedPrev = row.event_hash;
      }

      return { valid: true, checkedCount: res.rows.length };
    });
  }
}
