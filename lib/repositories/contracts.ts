import type { CurrencyCode } from '../erp/types';

export type ErpStorageDriver = 'firebase' | 'postgres';

export interface IdempotentResult<T> {
  data: T;
  replayed: boolean;
  idempotencyKey: string;
}

export interface DecimalJournalLineInput {
  accountCode: string;
  costCenterCode?: string;
  /** Exact decimal string matching PostgreSQL NUMERIC(19,4), e.g. "1250.5000" */
  debitAmount: string;
  /** Exact decimal string matching PostgreSQL NUMERIC(19,4), e.g. "0.0000" */
  creditAmount: string;
  memo?: string;
}

export interface PostJournalInput {
  organizationId: string;
  idempotencyKey: string;
  fiscalPeriodId: string;
  entryNumber: string;
  description: string;
  currencyCode: CurrencyCode;
  exchangeRate?: string;
  sourceDocType?: string;
  sourceDocId?: string;
  sourceDocRef: string;
  actorId: string;
  actorName: string;
  lines: DecimalJournalLineInput[];
}

export interface PostedJournalResult {
  journalEntryId: string;
  entryNumber: string;
  ledgerSeq: string;
  totalDebitAmount: string;
  totalCreditAmount: string;
  status: 'posted';
  auditEventId: string;
  outboxEventId: string;
}

export interface ReverseJournalInput {
  organizationId: string;
  idempotencyKey: string;
  originalJournalEntryId: string;
  reversalEntryNumber: string;
  openFiscalPeriodId: string;
  reason: string;
  actorId: string;
  actorName: string;
}

export interface AccountBalanceRow {
  code: string;
  name: string;
  category: 'Asset' | 'Liability' | 'Equity' | 'Revenue' | 'Expense';
  normalBalance: 'debit' | 'credit';
  balanceAmount: string;
}

export interface StockTransferInput {
  organizationId: string;
  idempotencyKey: string;
  skuCode: string;
  sourceWarehouseId: string;
  targetWarehouseId: string;
  quantity: string;
  referenceNumber: string;
  actorId: string;
  actorName: string;
}

export interface StockTransferResult {
  transferOutMovementId: string;
  transferInMovementId: string;
  sourceRemainingQty: string;
  targetNewQty: string;
  unitCost: string;
  totalValueAmount: string;
}

export interface StockReceiptInput {
  organizationId: string;
  idempotencyKey: string;
  stockItemId?: string;
  skuCode: string;
  name: string;
  category?: string;
  unitOfMeasure?: string;
  branchId: string;
  warehouseId: string;
  quantity: string;
  unitCost: string;
  sourceDocType: string;
  sourceDocId: string;
  sourceDocNumber: string;
  actorId: string;
  actorName: string;
}

export interface StockReceiptResult {
  stockItemId: string;
  movementId: string;
  newOnHandQty: string;
  newWeightedAvgCost: string;
  newTotalValueAmount: string;
}

export interface FinanceDomainRepository {
  postBalancedJournalEntry(input: PostJournalInput): Promise<IdempotentResult<PostedJournalResult>>;
  reverseJournalEntry(input: ReverseJournalInput): Promise<IdempotentResult<PostedJournalResult>>;
  getAccountBalances(organizationId: string): Promise<AccountBalanceRow[]>;
  getTrialBalance(organizationId: string): Promise<{
    totalDebits: string;
    totalCredits: string;
    balanced: boolean;
    accounts: AccountBalanceRow[];
  }>;
}

export interface InventoryDomainRepository {
  receiveStock(input: StockReceiptInput): Promise<IdempotentResult<StockReceiptResult>>;
  executeAtomicStockTransfer(input: StockTransferInput): Promise<IdempotentResult<StockTransferResult>>;
  getStockItemBalance(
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
  } | null>;
}

/**
 * Replaceable storage-agnostic ERP domain adapter contract.
 * Implemented by:
 *   1. PostgresErpRepository (ACID PostgreSQL production adapter)
 *   2. FirebaseErpDomainBridge (preserves the Cloud Firestore prototype adapter)
 */
export interface ErpDomainAdapter {
  readonly driver: ErpStorageDriver;
  readonly supportsNativeRls: boolean;
  readonly supportsRowLocking: boolean;
  readonly finance: FinanceDomainRepository;
  readonly inventory: InventoryDomainRepository;
}
