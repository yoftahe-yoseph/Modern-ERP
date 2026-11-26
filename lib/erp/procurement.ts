import { evaluateAuthorization, type AuthActorContext } from './authorization';
import { validateJournalDraft } from './finance';
import type {
  AccountDefinition,
  AuditEvent,
  Branch,
  CurrencyCode,
  Department,
  FiscalPeriod,
  GoodsReceipt,
  GoodsReceiptLine,
  JournalEntry,
  JournalLine,
  P2PActionType,
  PurchaseLineItem,
  PurchaseOrder,
  PurchaseOrderStatus,
  PurchaseRequisition,
  PurchaseRequisitionStatus,
  StockItem,
  StockMovement,
  Supplier,
  SupplierInvoice,
  SupplierInvoiceLine,
  SupplierInvoiceStatus,
  SupplierPayment,
  ThreeWayMatchLineDiagnostic,
  ThreeWayMatchResult,
  WorkflowInstance,
} from './types';

export const DEFAULT_THREE_WAY_PRICE_TOLERANCE_BPS = 50; // 0.50% unit-price variance tolerance

export const PR_VALID_TRANSITIONS: Record<PurchaseRequisitionStatus, PurchaseRequisitionStatus[]> = {
  draft: ['submitted', 'cancelled'],
  submitted: ['approved', 'rejected', 'cancelled'],
  approved: ['converted'],
  rejected: [],
  converted: [],
  cancelled: [],
};

export const PO_VALID_TRANSITIONS: Record<PurchaseOrderStatus, PurchaseOrderStatus[]> = {
  issued: ['partially_received', 'received', 'cancelled'],
  partially_received: ['partially_received', 'received'],
  received: ['closed'],
  closed: [],
  cancelled: [],
};

export const INVOICE_VALID_TRANSITIONS: Record<SupplierInvoiceStatus, SupplierInvoiceStatus[]> = {
  draft: ['matched', 'variance_hold', 'rejected'],
  variance_hold: ['matched', 'variance_hold', 'rejected'],
  matched: ['approved', 'rejected'],
  approved: ['posted', 'rejected'],
  posted: ['paid'],
  paid: [],
  rejected: [],
};

export function canTransitionRequisition(
  from: PurchaseRequisitionStatus,
  to: PurchaseRequisitionStatus
): boolean {
  return PR_VALID_TRANSITIONS[from]?.includes(to) ?? false;
}

export function canTransitionPurchaseOrder(
  from: PurchaseOrderStatus,
  to: PurchaseOrderStatus
): boolean {
  return PO_VALID_TRANSITIONS[from]?.includes(to) ?? false;
}

export function canTransitionSupplierInvoice(
  from: SupplierInvoiceStatus,
  to: SupplierInvoiceStatus
): boolean {
  return INVOICE_VALID_TRANSITIONS[from]?.includes(to) ?? false;
}

export function computePurchaseTotals(
  lines: Array<{ quantity: number; unitPriceMinor: number }>,
  vatRateBps: number
): { subtotalMinor: number; vatMinor: number; totalMinor: number } {
  const subtotalMinor = lines.reduce((sum, l) => sum + l.quantity * l.unitPriceMinor, 0);
  const vatMinor = Math.round((subtotalMinor * vatRateBps) / 10_000);
  return {
    subtotalMinor,
    vatMinor,
    totalMinor: subtotalMinor + vatMinor,
  };
}

/**
 * Deterministic 3-Way Matching Engine comparing:
 *   1) Purchase Order (ordered qty & contracted unit price)
 *   2) Cumulative Posted Goods Receipts (received qty)
 *   3) Supplier Invoice (billed qty & billed unit price)
 */
export function evaluateThreeWayMatch(input: {
  po: PurchaseOrder;
  goodsReceipts: GoodsReceipt[];
  existingInvoicesForPo: SupplierInvoice[];
  invoiceLines: SupplierInvoiceLine[];
  currentInvoiceId?: string;
  priceToleranceBps?: number;
}): ThreeWayMatchResult {
  const toleranceBps = input.priceToleranceBps ?? DEFAULT_THREE_WAY_PRICE_TOLERANCE_BPS;
  const reasons: string[] = [];
  const lineDiagnostics: ThreeWayMatchLineDiagnostic[] = [];

  // Aggregate posted GRN quantities by lineId
  const grnQtyByLine = new Map<string, number>();
  let grnReceivedValueMinor = 0;
  for (const grn of input.goodsReceipts) {
    if (grn.purchaseOrderId !== input.po.id || grn.status !== 'posted') continue;
    for (const line of grn.lines) {
      grnQtyByLine.set(line.lineId, (grnQtyByLine.get(line.lineId) ?? 0) + line.receivedQty);
      grnReceivedValueMinor += line.lineValueMinor;
    }
  }

  // Aggregate already-invoiced quantities from OTHER non-rejected invoices on this PO
  const otherInvoicedQtyByLine = new Map<string, number>();
  for (const inv of input.existingInvoicesForPo) {
    if (inv.purchaseOrderId !== input.po.id) continue;
    if (inv.id === input.currentInvoiceId) continue;
    if (inv.status === 'rejected') continue;
    for (const line of inv.lines) {
      otherInvoicedQtyByLine.set(
        line.lineId,
        (otherInvoicedQtyByLine.get(line.lineId) ?? 0) + line.billedQty
      );
    }
  }

  const poLineMap = new Map(input.po.lines.map((l) => [l.lineId, l]));
  let invoiceSubtotalMinor = 0;

  for (const invLine of input.invoiceLines) {
    invoiceSubtotalMinor += invLine.billedQty * invLine.unitPriceMinor;
    const poLine = poLineMap.get(invLine.lineId);

    if (!poLine) {
      reasons.push(`Line '${invLine.lineId}' (${invLine.skuCode}) does not exist on Purchase Order ${input.po.poNumber}.`);
      lineDiagnostics.push({
        lineId: invLine.lineId,
        skuCode: invLine.skuCode,
        description: invLine.description,
        poOrderedQty: 0,
        grnReceivedQty: 0,
        invoicedQty: invLine.billedQty,
        poUnitPriceMinor: 0,
        invoicedUnitPriceMinor: invLine.unitPriceMinor,
        qtyVariance: invLine.billedQty,
        priceVarianceMinor: invLine.unitPriceMinor,
        priceVarianceBps: 10_000,
        status: 'qty_variance',
      });
      continue;
    }

    const totalGrnQty = grnQtyByLine.get(poLine.lineId) ?? 0;
    const previouslyInvoicedQty = otherInvoicedQtyByLine.get(poLine.lineId) ?? 0;
    const availableUnbilledGrnQty = Math.max(0, totalGrnQty - previouslyInvoicedQty);
    const qtyVariance = invLine.billedQty - availableUnbilledGrnQty;
    const priceVarianceMinor = invLine.unitPriceMinor - poLine.unitPriceMinor;
    const priceVarianceBps =
      poLine.unitPriceMinor > 0
        ? Math.round((Math.abs(priceVarianceMinor) * 10_000) / poLine.unitPriceMinor)
        : 10_000;

    let status: ThreeWayMatchLineDiagnostic['status'] = 'matched';
    if (totalGrnQty === 0) {
      status = 'unreceived';
      reasons.push(
        `SKU ${poLine.skuCode}: no posted Goods Receipt found on ${input.po.poNumber}. Goods must be received before invoice matching.`
      );
    } else if (invLine.billedQty > availableUnbilledGrnQty) {
      status = 'qty_variance';
      reasons.push(
        `SKU ${poLine.skuCode}: billed qty (${invLine.billedQty}) exceeds available received qty (${availableUnbilledGrnQty}).`
      );
    } else if (priceVarianceBps > toleranceBps) {
      status = 'price_variance';
      reasons.push(
        `SKU ${poLine.skuCode}: unit price variance (${(priceVarianceBps / 100).toFixed(2)}%) exceeds ${(toleranceBps / 100).toFixed(2)}% tolerance (PO ${(poLine.unitPriceMinor / 100).toFixed(2)} vs Invoice ${(invLine.unitPriceMinor / 100).toFixed(2)}).`
      );
    }

    lineDiagnostics.push({
      lineId: poLine.lineId,
      skuCode: poLine.skuCode,
      description: poLine.description,
      poOrderedQty: poLine.quantity,
      grnReceivedQty: availableUnbilledGrnQty,
      invoicedQty: invLine.billedQty,
      poUnitPriceMinor: poLine.unitPriceMinor,
      invoicedUnitPriceMinor: invLine.unitPriceMinor,
      qtyVariance,
      priceVarianceMinor,
      priceVarianceBps,
      status,
    });
  }

  const matched = reasons.length === 0 && lineDiagnostics.length > 0;
  return {
    matched,
    status: matched ? 'matched' : 'variance_hold',
    poSubtotalMinor: input.po.subtotalMinor,
    grnReceivedValueMinor,
    invoiceSubtotalMinor,
    totalVarianceMinor: invoiceSubtotalMinor - grnReceivedValueMinor,
    toleranceBps,
    reasons,
    lineDiagnostics,
  };
}

/**
 * Applies a posted Goods Receipt to the inventory stock catalog using weighted average cost
 * and returns both updated StockItems and append-only StockMovements.
 */
export function applyGoodsReceiptToInventory(input: {
  organizationId: string;
  grn: GoodsReceipt;
  existingStockItems: StockItem[];
  journalEntryNumber: string;
  actorId: string;
  actorName: string;
  nowIso: string;
  idSeed: string;
}): { updatedStockItems: StockItem[]; createdMovements: StockMovement[] } {
  const stockByKey = new Map<string, StockItem>();
  for (const item of input.existingStockItems) {
    stockByKey.set(`${item.skuCode}::${item.branchId}`, { ...item });
  }

  const updatedStockItems: StockItem[] = [];
  const createdMovements: StockMovement[] = [];

  input.grn.lines.forEach((line, idx) => {
    if (line.receivedQty <= 0) return;
    const key = `${line.skuCode}::${input.grn.branchId}`;
    const existing = stockByKey.get(key);

    const prevQty = existing?.onHandQty ?? 0;
    const prevValue = existing?.totalValueMinor ?? 0;
    const nextQty = prevQty + line.receivedQty;
    const nextValue = prevValue + line.lineValueMinor;
    const nextAvgCost = nextQty > 0 ? Math.round(nextValue / nextQty) : line.unitCostMinor;

    const skuId =
      existing?.id ??
      `sku-${line.skuCode.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${input.grn.branchId.slice(-6)}`;

    const nextItem: StockItem = existing
      ? {
          ...existing,
          onHandQty: nextQty,
          weightedAvgCostMinor: nextAvgCost,
          totalValueMinor: nextValue,
          warehouseName: input.grn.warehouseName,
          updatedAt: input.nowIso,
        }
      : {
          id: skuId,
          organizationId: input.organizationId,
          skuCode: line.skuCode,
          name: line.description,
          category: 'Procured Materials',
          unitOfMeasure: line.unitOfMeasure,
          branchId: input.grn.branchId,
          warehouseName: input.grn.warehouseName,
          onHandQty: nextQty,
          reservedQty: 0,
          reorderPointQty: Math.max(5, Math.round(line.orderedQty * 0.25)),
          weightedAvgCostMinor: nextAvgCost,
          totalValueMinor: nextValue,
          updatedAt: input.nowIso,
        };

    stockByKey.set(key, nextItem);
    updatedStockItems.push(nextItem);

    createdMovements.push({
      id: `mov-${input.idSeed}-${idx + 1}`,
      organizationId: input.organizationId,
      movementNumber: `MOV-${input.grn.grnNumber.replace(/^GRN-/, '')}-${idx + 1}`,
      skuId: nextItem.id,
      skuCode: line.skuCode,
      itemName: line.description,
      branchId: input.grn.branchId,
      warehouseName: input.grn.warehouseName,
      movementType: 'receipt',
      quantityDelta: line.receivedQty,
      unitCostMinor: line.unitCostMinor,
      totalValueMinor: line.lineValueMinor,
      balanceAfterQty: nextQty,
      sourceDocType: 'GoodsReceipt',
      sourceDocId: input.grn.id,
      sourceDocNumber: input.grn.grnNumber,
      accountingJournalRef: input.journalEntryNumber,
      actorId: input.actorId,
      actorName: input.actorName,
      idempotencyKey: `${input.grn.idempotencyKey}:mov:${idx + 1}`,
      createdAt: input.nowIso,
    });
  });

  return { updatedStockItems, createdMovements };
}

/**
 * Applies a posted double-entry JournalEntry to account balances respecting normal debit/credit sign.
 */
export function applyJournalEntryToAccounts(
  accounts: AccountDefinition[],
  entry: JournalEntry
): AccountDefinition[] {
  const byCode = new Map(accounts.map((a) => [a.code, { ...a }]));
  for (const line of entry.lines) {
    const acct = byCode.get(line.accountCode);
    if (!acct) continue;
    const delta =
      acct.normalBalance === 'debit'
        ? line.debitMinor - line.creditMinor
        : line.creditMinor - line.debitMinor;
    acct.balanceMinor += delta;
  }
  return Array.from(byCode.values());
}

function buildJournalEntryOrError(input: {
  id: string;
  organizationId: string;
  fiscalPeriodId: string;
  entryNumber: string;
  description: string;
  currencyCode: CurrencyCode;
  sourceDocRef: string;
  idempotencyKey: string;
  lines: JournalLine[];
  actorId: string;
  nowIso: string;
  fiscalPeriods: FiscalPeriod[];
}): { ok: true; entry: JournalEntry } | { ok: false; error: string } {
  const validation = validateJournalDraft(
    {
      fiscalPeriodId: input.fiscalPeriodId,
      description: input.description,
      currencyCode: input.currencyCode,
      exchangeRate: 1,
      lines: input.lines,
      sourceDocRef: input.sourceDocRef,
      idempotencyKey: input.idempotencyKey,
    },
    input.fiscalPeriods
  );

  if (!validation.valid) {
    return { ok: false, error: validation.errors[0] || 'Accounting journal invariant validation failed.' };
  }

  return {
    ok: true,
    entry: {
      id: input.id,
      organizationId: input.organizationId,
      fiscalPeriodId: input.fiscalPeriodId,
      entryNumber: input.entryNumber,
      description: input.description,
      currencyCode: input.currencyCode,
      exchangeRate: 1,
      lines: input.lines,
      totalDebitMinor: validation.totalDebitMinor,
      totalCreditMinor: validation.totalCreditMinor,
      status: 'posted',
      sourceDocRef: input.sourceDocRef,
      idempotencyKey: input.idempotencyKey,
      createdBy: input.actorId,
      createdAt: input.nowIso,
      updatedAt: input.nowIso,
    },
  };
}

export interface P2PWorkspaceState {
  organizationId: string;
  branches: Branch[];
  departments: Department[];
  fiscalPeriods: FiscalPeriod[];
  suppliers: Supplier[];
  purchaseRequisitions: PurchaseRequisition[];
  purchaseOrders: PurchaseOrder[];
  goodsReceipts: GoodsReceipt[];
  stockItems: StockItem[];
  stockMovements: StockMovement[];
  supplierInvoices: SupplierInvoice[];
  supplierPayments: SupplierPayment[];
  workflowInstances: WorkflowInstance[];
  processedIdempotencyKeys: ReadonlySet<string>;
}

export interface P2PActionExecutionResult {
  ok: boolean;
  status: 200 | 400 | 403 | 404 | 409 | 422;
  code: string;
  error?: string;
  idempotencyKey: string;
  action: P2PActionType;
  auditEvent: AuditEvent;
  createdSupplier?: Supplier;
  requisition?: PurchaseRequisition;
  workflowInstance?: WorkflowInstance;
  purchaseOrder?: PurchaseOrder;
  goodsReceipt?: GoodsReceipt;
  updatedStockItems?: StockItem[];
  createdStockMovements?: StockMovement[];
  supplierInvoice?: SupplierInvoice;
  supplierPayment?: SupplierPayment;
  journalEntry?: JournalEntry;
}

function makeAudit(input: {
  organizationId: string;
  actorId: string;
  actorName: string;
  action: string;
  resourceType: string;
  resourceId: string;
  outcome: AuditEvent['outcome'];
  summary: string;
  nowIso: string;
  idSeed: string;
  changeSummary?: Record<string, { before: unknown; after: unknown }>;
}): AuditEvent {
  return {
    id: `evt-p2p-${input.idSeed}`,
    organizationId: input.organizationId,
    actorId: input.actorId,
    actorName: input.actorName,
    action: input.action,
    resourceType: input.resourceType,
    resourceId: input.resourceId,
    outcome: input.outcome,
    correlationId: `corr-${input.idSeed}`,
    summary: input.summary,
    changeSummary: input.changeSummary,
    createdAt: input.nowIso,
  };
}

/**
 * Pure, authoritative Procurement-to-Pay transition engine.
 * Executed on the server API route (and unit-tested directly) with zero UI state coupling.
 */
export function executeP2PAction(input: {
  actor: AuthActorContext;
  actorName: string;
  organizationId: string;
  action: P2PActionType;
  idempotencyKey: string;
  payload: Record<string, unknown>;
  state: P2PWorkspaceState;
  nowIso?: string;
  idSeed?: string;
}): P2PActionExecutionResult {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const idSeed = input.idSeed ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const { actor, actorName, organizationId, action, idempotencyKey, payload, state } = input;

  const deny = (
    status: 400 | 403 | 404 | 409 | 422,
    code: string,
    error: string,
    resourceType: string,
    resourceId: string
  ): P2PActionExecutionResult => ({
    ok: false,
    status,
    code,
    error,
    idempotencyKey,
    action,
    auditEvent: makeAudit({
      organizationId,
      actorId: actor.userId,
      actorName,
      action: `procurement.${action}`,
      resourceType,
      resourceId,
      outcome: status === 403 ? 'denied' : 'failure',
      summary: error,
      nowIso,
      idSeed,
    }),
  });

  // 1. Idempotency Guard
  if (state.processedIdempotencyKeys.has(idempotencyKey)) {
    return deny(
      409,
      'IDEMPOTENCY_CONFLICT',
      `Duplicate transaction blocked: idempotency key '${idempotencyKey}' has already been committed.`,
      'IdempotencyKey',
      idempotencyKey
    );
  }

  // 2. Action-specific RBAC, state transition, inventory, and accounting invariants
  switch (action) {
    case 'create_supplier': {
      const authz = evaluateAuthorization(actor, {
        organizationId,
        permission: 'procurement.purchase.create',
      });
      if (!authz.allowed) {
        return deny(403, authz.code, authz.reason, 'Supplier', String(payload.code ?? 'new'));
      }
      const code = String(payload.code ?? '').trim().toUpperCase();
      if (state.suppliers.some((s) => s.code.toUpperCase() === code)) {
        return deny(409, 'DUPLICATE_SUPPLIER_CODE', `Supplier code '${code}' already exists in this organization.`, 'Supplier', code);
      }
      const supplier: Supplier = {
        id: `sup-${code.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${idSeed.slice(-4)}`,
        organizationId,
        code,
        name: String(payload.name ?? '').trim(),
        tinNumber: String(payload.tinNumber ?? '').trim(),
        vatRegistered: Boolean(payload.vatRegistered ?? true),
        email: String(payload.email ?? '').trim(),
        phone: String(payload.phone ?? '').trim(),
        city: String(payload.city ?? '').trim(),
        paymentTermsDays: Number(payload.paymentTermsDays ?? 30),
        bankName: String(payload.bankName ?? '').trim(),
        bankAccountMasked: String(payload.bankAccountMasked ?? '').trim(),
        status: 'active',
        createdBy: actor.userId,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      return {
        ok: true,
        status: 200,
        code: 'SUPPLIER_CREATED',
        idempotencyKey,
        action,
        createdSupplier: supplier,
        auditEvent: makeAudit({
          organizationId,
          actorId: actor.userId,
          actorName,
          action: 'procurement.supplier.created',
          resourceType: 'Supplier',
          resourceId: supplier.id,
          outcome: 'success',
          summary: `Onboarded supplier '${supplier.name}' (${supplier.code}, TIN ${supplier.tinNumber}).`,
          nowIso,
          idSeed,
        }),
      };
    }

    case 'create_requisition': {
      const authz = evaluateAuthorization(actor, {
        organizationId,
        permission: 'procurement.purchase.create',
      });
      if (!authz.allowed) {
        return deny(403, authz.code, authz.reason, 'PurchaseRequisition', 'new');
      }
      const supplierId = String(payload.supplierId ?? '');
      const supplier = state.suppliers.find((s) => s.id === supplierId && s.organizationId === organizationId);
      if (!supplier || supplier.status !== 'active') {
        return deny(422, 'INVALID_SUPPLIER', 'An active supplier within this organization is required.', 'Supplier', supplierId || 'none');
      }
      const branchId = String(payload.branchId ?? '');
      const branch = state.branches.find((b) => b.id === branchId && b.organizationId === organizationId);
      if (!branch) {
        return deny(422, 'INVALID_BRANCH', 'Selected branch was not found in this organization.', 'Branch', branchId || 'none');
      }
      const departmentId = String(payload.departmentId ?? '');
      const dept = state.departments.find((d) => d.id === departmentId && d.organizationId === organizationId);
      if (!dept) {
        return deny(422, 'INVALID_DEPARTMENT', 'Selected department was not found in this organization.', 'Department', departmentId || 'none');
      }

      const rawLines = Array.isArray(payload.lines) ? (payload.lines as Array<Record<string, unknown>>) : [];
      if (rawLines.length === 0) {
        return deny(422, 'EMPTY_LINES', 'Purchase requisition requires at least one line item.', 'PurchaseRequisition', 'new');
      }

      const lines: PurchaseLineItem[] = rawLines.map((l, idx) => {
        const qty = Math.trunc(Number(l.quantity ?? 0));
        const unitPriceMinor = Math.trunc(Number(l.unitPriceMinor ?? 0));
        return {
          lineId: String(l.lineId || `ln-${idx + 1}`),
          skuCode: String(l.skuCode ?? '').trim().toUpperCase(),
          description: String(l.description ?? '').trim(),
          unitOfMeasure: String(l.unitOfMeasure || 'Units').trim(),
          quantity: qty,
          unitPriceMinor,
          lineTotalMinor: qty * unitPriceMinor,
          receivedQty: 0,
          invoicedQty: 0,
        };
      });

      if (lines.some((l) => l.quantity <= 0 || l.unitPriceMinor <= 0)) {
        return deny(422, 'INVALID_LINE_AMOUNTS', 'Every requisition line must have positive integer quantity and unit price.', 'PurchaseRequisition', 'new');
      }

      const vatRateBps = supplier.vatRegistered ? Number(payload.vatRateBps ?? 1500) : 0;
      const totals = computePurchaseTotals(lines, vatRateBps);
      const submitImmediately = Boolean(payload.submitImmediately ?? true);
      const seqNum = String(state.purchaseRequisitions.length + 43).padStart(3, '0');
      const reqNumber = `PR-2026-${seqNum}`;
      const reqId = `pr-${idSeed}`;
      const wfId = submitImmediately ? `wfi-${reqNumber.toLowerCase()}-${idSeed.slice(-4)}` : undefined;

      const requisition: PurchaseRequisition = {
        id: reqId,
        organizationId,
        requisitionNumber: reqNumber,
        title: String(payload.title ?? '').trim(),
        justification: String(payload.justification ?? '').trim(),
        supplierId: supplier.id,
        supplierName: supplier.name,
        branchId: branch.id,
        departmentId: dept.id,
        costCenterCode: dept.costCenterCode,
        currencyCode: (payload.currencyCode as CurrencyCode) || 'ETB',
        lines,
        subtotalMinor: totals.subtotalMinor,
        vatRateBps,
        vatMinor: totals.vatMinor,
        totalMinor: totals.totalMinor,
        requesterId: actor.userId,
        requesterName: actorName,
        status: submitImmediately ? 'submitted' : 'draft',
        workflowInstanceId: wfId,
        idempotencyKey,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const workflowInstance: WorkflowInstance | undefined = submitImmediately
        ? {
            id: wfId!,
            organizationId,
            workflowDefinitionId: 'wfd-pr-capex',
            module: 'procurement',
            resourceType: 'PurchaseRequisition',
            resourceId: requisition.requisitionNumber,
            title: requisition.title,
            requesterId: actor.userId,
            requesterName: actorName,
            branchId: branch.id,
            departmentId: dept.id,
            amountMinor: requisition.totalMinor,
            currencyCode: requisition.currencyCode,
            status: 'submitted',
            currentStep: 1,
            history: [
              {
                id: `act-${idSeed}`,
                actorId: actor.userId,
                actorName,
                action: 'submit',
                fromStatus: 'draft',
                toStatus: 'submitted',
                timestamp: nowIso,
              },
            ],
            createdAt: nowIso,
            updatedAt: nowIso,
          }
        : undefined;

      return {
        ok: true,
        status: 200,
        code: submitImmediately ? 'REQUISITION_SUBMITTED' : 'REQUISITION_CREATED',
        idempotencyKey,
        action,
        requisition,
        workflowInstance,
        auditEvent: makeAudit({
          organizationId,
          actorId: actor.userId,
          actorName,
          action: submitImmediately ? 'procurement.requisition.submitted' : 'procurement.requisition.created',
          resourceType: 'PurchaseRequisition',
          resourceId: requisition.requisitionNumber,
          outcome: 'success',
          summary: `${submitImmediately ? 'Created and submitted' : 'Saved draft'} ${requisition.requisitionNumber} for ${supplier.name} (${(requisition.totalMinor / 100).toFixed(2)} ${requisition.currencyCode}).`,
          nowIso,
          idSeed,
        }),
      };
    }

    case 'submit_requisition': {
      const reqId = String(payload.requisitionId ?? '');
      const existing = state.purchaseRequisitions.find((r) => r.id === reqId && r.organizationId === organizationId);
      if (!existing) {
        return deny(404, 'REQUISITION_NOT_FOUND', `Purchase requisition '${reqId}' was not found.`, 'PurchaseRequisition', reqId);
      }
      const authz = evaluateAuthorization(actor, {
        organizationId,
        permission: 'procurement.purchase.create',
      });
      if (!authz.allowed) {
        return deny(403, authz.code, authz.reason, 'PurchaseRequisition', existing.requisitionNumber);
      }
      if (existing.requesterId !== actor.userId && !actor.isPlatformAdmin) {
        return deny(403, 'NOT_REQUESTER', 'Only the original requester may submit a draft purchase requisition.', 'PurchaseRequisition', existing.requisitionNumber);
      }
      if (!canTransitionRequisition(existing.status, 'submitted')) {
        return deny(422, 'INVALID_STATE_TRANSITION', `Cannot submit requisition in '${existing.status}' state.`, 'PurchaseRequisition', existing.requisitionNumber);
      }
      const wfId = existing.workflowInstanceId || `wfi-${existing.requisitionNumber.toLowerCase()}-${idSeed.slice(-4)}`;
      const updated: PurchaseRequisition = {
        ...existing,
        status: 'submitted',
        workflowInstanceId: wfId,
        updatedAt: nowIso,
      };
      const wf: WorkflowInstance = {
        id: wfId,
        organizationId,
        workflowDefinitionId: 'wfd-pr-capex',
        module: 'procurement',
        resourceType: 'PurchaseRequisition',
        resourceId: existing.requisitionNumber,
        title: existing.title,
        requesterId: existing.requesterId,
        requesterName: existing.requesterName,
        branchId: existing.branchId,
        departmentId: existing.departmentId,
        amountMinor: existing.totalMinor,
        currencyCode: existing.currencyCode,
        status: 'submitted',
        currentStep: 1,
        history: [
          {
            id: `act-${idSeed}`,
            actorId: actor.userId,
            actorName,
            action: 'submit',
            fromStatus: 'draft',
            toStatus: 'submitted',
            timestamp: nowIso,
          },
        ],
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      return {
        ok: true,
        status: 200,
        code: 'REQUISITION_SUBMITTED',
        idempotencyKey,
        action,
        requisition: updated,
        workflowInstance: wf,
        auditEvent: makeAudit({
          organizationId,
          actorId: actor.userId,
          actorName,
          action: 'procurement.requisition.submitted',
          resourceType: 'PurchaseRequisition',
          resourceId: existing.requisitionNumber,
          outcome: 'success',
          summary: `Submitted draft requisition ${existing.requisitionNumber} for approval.`,
          changeSummary: { status: { before: existing.status, after: 'submitted' } },
          nowIso,
          idSeed,
        }),
      };
    }

    case 'approve_requisition':
    case 'reject_requisition': {
      const reqId = String(payload.requisitionId ?? '');
      const reason = String(payload.reason ?? '').trim();
      const existing = state.purchaseRequisitions.find((r) => r.id === reqId && r.organizationId === organizationId);
      if (!existing) {
        return deny(404, 'REQUISITION_NOT_FOUND', `Purchase requisition '${reqId}' was not found.`, 'PurchaseRequisition', reqId);
      }

      const targetStatus: PurchaseRequisitionStatus = action === 'approve_requisition' ? 'approved' : 'rejected';
      if (!canTransitionRequisition(existing.status, targetStatus)) {
        return deny(
          422,
          'INVALID_STATE_TRANSITION',
          `Cannot ${action === 'approve_requisition' ? 'approve' : 'reject'} requisition ${existing.requisitionNumber} from '${existing.status}' state.`,
          'PurchaseRequisition',
          existing.requisitionNumber
        );
      }

      if (action === 'reject_requisition' && reason.length < 3) {
        return deny(422, 'REASON_REQUIRED', 'A rejection reason of at least 3 characters is required.', 'PurchaseRequisition', existing.requisitionNumber);
      }

      // Enforce BOTH procurement.purchase.approve AND workflow.request.approve + SoD + monetary cap
      const procAuthz = evaluateAuthorization(actor, {
        organizationId,
        permission: 'procurement.purchase.approve',
        amountMinor: action === 'approve_requisition' ? existing.totalMinor : undefined,
        requesterId: existing.requesterId,
        requireSeparationOfDuties: true,
      });
      if (!procAuthz.allowed) {
        return deny(403, procAuthz.code, procAuthz.reason, 'PurchaseRequisition', existing.requisitionNumber);
      }

      const wfAuthz = evaluateAuthorization(actor, {
        organizationId,
        permission: 'workflow.request.approve',
        amountMinor: action === 'approve_requisition' ? existing.totalMinor : undefined,
        requesterId: existing.requesterId,
        requireSeparationOfDuties: true,
      });
      if (!wfAuthz.allowed) {
        return deny(403, wfAuthz.code, wfAuthz.reason, 'PurchaseRequisition', existing.requisitionNumber);
      }

      const updatedReq: PurchaseRequisition = {
        ...existing,
        status: targetStatus,
        approvedBy: actor.userId,
        approvedByName: actorName,
        approvedAt: nowIso,
        decisionReason: reason || (targetStatus === 'approved' ? 'Approved within budget and spending authority.' : undefined),
        updatedAt: nowIso,
      };

      const linkedWf = existing.workflowInstanceId
        ? state.workflowInstances.find((w) => w.id === existing.workflowInstanceId)
        : undefined;
      const updatedWf: WorkflowInstance | undefined = linkedWf
        ? {
            ...linkedWf,
            status: targetStatus,
            decisionBy: actor.userId,
            decisionReason: updatedReq.decisionReason,
            updatedAt: nowIso,
            history: [
              ...linkedWf.history,
              {
                id: `act-${idSeed}`,
                actorId: actor.userId,
                actorName,
                action: targetStatus === 'approved' ? 'approve' : 'reject',
                fromStatus: linkedWf.status,
                toStatus: targetStatus,
                reason: updatedReq.decisionReason,
                timestamp: nowIso,
              },
            ],
          }
        : undefined;

      return {
        ok: true,
        status: 200,
        code: targetStatus === 'approved' ? 'REQUISITION_APPROVED' : 'REQUISITION_REJECTED',
        idempotencyKey,
        action,
        requisition: updatedReq,
        workflowInstance: updatedWf,
        auditEvent: makeAudit({
          organizationId,
          actorId: actor.userId,
          actorName,
          action: `procurement.requisition.${targetStatus}`,
          resourceType: 'PurchaseRequisition',
          resourceId: existing.requisitionNumber,
          outcome: 'success',
          summary: `${actorName} ${targetStatus} ${existing.requisitionNumber} (${(existing.totalMinor / 100).toFixed(2)} ${existing.currencyCode}).`,
          changeSummary: { status: { before: existing.status, after: targetStatus } },
          nowIso,
          idSeed,
        }),
      };
    }

    case 'issue_purchase_order': {
      const reqId = String(payload.requisitionId ?? '');
      const expectedDeliveryDate = String(payload.expectedDeliveryDate ?? '2026-12-10').trim();
      const existingReq = state.purchaseRequisitions.find(
        (r) => r.id === reqId && r.organizationId === organizationId
      );
      if (!existingReq) {
        return deny(404, 'REQUISITION_NOT_FOUND', `Purchase requisition '${reqId}' was not found.`, 'PurchaseRequisition', reqId);
      }

      const authz = evaluateAuthorization(actor, {
        organizationId,
        permission: 'procurement.purchase.create',
      });
      if (!authz.allowed) {
        return deny(403, authz.code, authz.reason, 'PurchaseOrder', existingReq.requisitionNumber);
      }

      if (existingReq.status !== 'approved' || !canTransitionRequisition(existingReq.status, 'converted')) {
        return deny(
          422,
          'REQUISITION_NOT_APPROVED',
          `Purchase Order can only be issued from an approved requisition. Current status of ${existingReq.requisitionNumber} is '${existingReq.status}'.`,
          'PurchaseRequisition',
          existingReq.requisitionNumber
        );
      }

      if (existingReq.convertedPoId || state.purchaseOrders.some((p) => p.requisitionId === existingReq.id)) {
        return deny(
          409,
          'REQUISITION_ALREADY_CONVERTED',
          `Requisition ${existingReq.requisitionNumber} has already been converted to a Purchase Order.`,
          'PurchaseRequisition',
          existingReq.requisitionNumber
        );
      }

      const seqNum = String(state.purchaseOrders.length + 102).padStart(3, '0');
      const poNumber = `PO-2026-${seqNum}`;
      const poId = `po-${idSeed}`;

      const po: PurchaseOrder = {
        id: poId,
        organizationId,
        poNumber,
        requisitionId: existingReq.id,
        requisitionNumber: existingReq.requisitionNumber,
        supplierId: existingReq.supplierId,
        supplierName: existingReq.supplierName,
        branchId: existingReq.branchId,
        departmentId: existingReq.departmentId,
        costCenterCode: existingReq.costCenterCode,
        currencyCode: existingReq.currencyCode,
        lines: existingReq.lines.map((l) => ({ ...l, receivedQty: 0, invoicedQty: 0 })),
        subtotalMinor: existingReq.subtotalMinor,
        vatRateBps: existingReq.vatRateBps,
        vatMinor: existingReq.vatMinor,
        totalMinor: existingReq.totalMinor,
        status: 'issued',
        issuedBy: actor.userId,
        issuedByName: actorName,
        issuedAt: nowIso,
        expectedDeliveryDate,
        grnIds: [],
        invoiceIds: [],
        idempotencyKey,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const updatedReq: PurchaseRequisition = {
        ...existingReq,
        status: 'converted',
        convertedPoId: po.id,
        updatedAt: nowIso,
      };

      return {
        ok: true,
        status: 200,
        code: 'PURCHASE_ORDER_ISSUED',
        idempotencyKey,
        action,
        requisition: updatedReq,
        purchaseOrder: po,
        auditEvent: makeAudit({
          organizationId,
          actorId: actor.userId,
          actorName,
          action: 'procurement.po.issued',
          resourceType: 'PurchaseOrder',
          resourceId: po.poNumber,
          outcome: 'success',
          summary: `Issued ${po.poNumber} from approved ${existingReq.requisitionNumber} to ${po.supplierName} (${(po.totalMinor / 100).toFixed(2)} ${po.currencyCode}).`,
          changeSummary: {
            requisitionStatus: { before: 'approved', after: 'converted' },
            poStatus: { before: null, after: 'issued' },
          },
          nowIso,
          idSeed,
        }),
      };
    }

    case 'post_goods_receipt': {
      const poId = String(payload.purchaseOrderId ?? '');
      const warehouseName = String(payload.warehouseName ?? '').trim();
      const deliveryNoteRef = String(payload.deliveryNoteRef ?? '').trim();
      const fiscalPeriodId = String(payload.fiscalPeriodId ?? '');
      const rawLines = Array.isArray(payload.lines)
        ? (payload.lines as Array<{ lineId: string; receivedQty: number }>)
        : [];

      const po = state.purchaseOrders.find((p) => p.id === poId && p.organizationId === organizationId);
      if (!po) {
        return deny(404, 'PO_NOT_FOUND', `Purchase Order '${poId}' was not found.`, 'PurchaseOrder', poId);
      }

      // Authorize warehouse receipt via inventory.stock.transfer OR inventory.stock.adjust OR procurement.purchase.create
      // Enforce branch ABAC scope against po.branchId!
      const transferAuthz = evaluateAuthorization(actor, {
        organizationId,
        permission: 'inventory.stock.transfer',
        targetScopeType: 'branch',
        targetScopeId: po.branchId,
      });
      const adjustAuthz = evaluateAuthorization(actor, {
        organizationId,
        permission: 'inventory.stock.adjust',
        targetScopeType: 'branch',
        targetScopeId: po.branchId,
      });
      const procAuthz = evaluateAuthorization(actor, {
        organizationId,
        permission: 'procurement.purchase.create',
        targetScopeType: 'branch',
        targetScopeId: po.branchId,
      });

      if (!transferAuthz.allowed && !adjustAuthz.allowed && !procAuthz.allowed) {
        const primaryDenial = transferAuthz.code === 'SCOPE_MISMATCH' ? transferAuthz : transferAuthz;
        return deny(403, primaryDenial.code, primaryDenial.reason, 'GoodsReceipt', po.poNumber);
      }

      if (po.status !== 'issued' && po.status !== 'partially_received') {
        return deny(
          422,
          'INVALID_PO_STATUS',
          `Cannot record Goods Receipt for ${po.poNumber} because its status is '${po.status}'.`,
          'PurchaseOrder',
          po.poNumber
        );
      }

      const poLineMap = new Map(po.lines.map((l) => [l.lineId, l]));
      const grnLines: GoodsReceiptLine[] = [];
      let totalReceivedMinor = 0;

      for (const reqLine of rawLines) {
        const receivedQty = Math.trunc(Number(reqLine.receivedQty ?? 0));
        if (receivedQty < 0) {
          return deny(422, 'NEGATIVE_RECEIPT_QTY', 'Received quantity cannot be negative.', 'GoodsReceipt', po.poNumber);
        }
        if (receivedQty === 0) continue;
        const poLine = poLineMap.get(reqLine.lineId);
        if (!poLine) {
          return deny(422, 'UNKNOWN_PO_LINE', `Line '${reqLine.lineId}' does not exist on ${po.poNumber}.`, 'GoodsReceipt', po.poNumber);
        }
        const remainingQty = poLine.quantity - poLine.receivedQty;
        if (receivedQty > remainingQty) {
          return deny(
            422,
            'OVER_RECEIPT_BLOCKED',
            `Over-receipt blocked for ${poLine.skuCode}: attempted ${receivedQty}, remaining open quantity is ${remainingQty}.`,
            'GoodsReceipt',
            po.poNumber
          );
        }
        const lineValueMinor = receivedQty * poLine.unitPriceMinor;
        totalReceivedMinor += lineValueMinor;
        grnLines.push({
          lineId: poLine.lineId,
          skuCode: poLine.skuCode,
          description: poLine.description,
          unitOfMeasure: poLine.unitOfMeasure,
          orderedQty: poLine.quantity,
          previouslyReceivedQty: poLine.receivedQty,
          receivedQty,
          unitCostMinor: poLine.unitPriceMinor,
          lineValueMinor,
        });
      }

      if (grnLines.length === 0 || totalReceivedMinor <= 0) {
        return deny(422, 'EMPTY_RECEIPT', 'At least one line must have a positive received quantity.', 'GoodsReceipt', po.poNumber);
      }

      const seqNum = String(state.goodsReceipts.length + 202).padStart(3, '0');
      const grnNumber = `GRN-2026-${seqNum}`;
      const grnId = `grn-${idSeed}`;
      const jeNumber = `JV-GRNI-${seqNum}`;
      const jeId = `je-grn-${idSeed}`;

      // Build balanced GRNI accrual accounting reference (DR 1210 Inventory / CR 2020 GRNI Clearing)
      const jeResult = buildJournalEntryOrError({
        id: jeId,
        organizationId,
        fiscalPeriodId,
        entryNumber: jeNumber,
        description: `Goods receipt inventory accrual (${grnNumber} / ${po.poNumber}) — ${po.supplierName}`,
        currencyCode: po.currencyCode,
        sourceDocRef: grnNumber,
        idempotencyKey: `${idempotencyKey}:je`,
        lines: [
          {
            accountCode: '1210',
            accountName: 'Raw Materials & Packaging Inventory',
            costCenterCode: po.costCenterCode,
            debitMinor: totalReceivedMinor,
            creditMinor: 0,
            memo: `Inventory receipt ${grnNumber} (${deliveryNoteRef})`,
          },
          {
            accountCode: '2020',
            accountName: 'Goods Received Not Invoiced (GRNI Clearing)',
            costCenterCode: po.costCenterCode,
            debitMinor: 0,
            creditMinor: totalReceivedMinor,
            memo: `GRNI accrual pending invoice for ${po.poNumber}`,
          },
        ],
        actorId: actor.userId,
        nowIso,
        fiscalPeriods: state.fiscalPeriods,
      });

      if (!jeResult.ok) {
        return deny(422, 'ACCOUNTING_VALIDATION_FAILED', jeResult.error, 'GoodsReceipt', po.poNumber);
      }

      // Compute updated PO lines & status
      const receivedByLine = new Map(grnLines.map((l) => [l.lineId, l.receivedQty]));
      const nextPoLines = po.lines.map((l) => ({
        ...l,
        receivedQty: l.receivedQty + (receivedByLine.get(l.lineId) ?? 0),
      }));
      const fullyReceived = nextPoLines.every((l) => l.receivedQty >= l.quantity);
      const nextPoStatus: PurchaseOrderStatus = fullyReceived ? 'received' : 'partially_received';
      if (!canTransitionPurchaseOrder(po.status, nextPoStatus)) {
        return deny(422, 'INVALID_STATE_TRANSITION', `Cannot transition ${po.poNumber} from '${po.status}' to '${nextPoStatus}'.`, 'PurchaseOrder', po.poNumber);
      }

      const grn: GoodsReceipt = {
        id: grnId,
        organizationId,
        grnNumber,
        purchaseOrderId: po.id,
        poNumber: po.poNumber,
        supplierId: po.supplierId,
        supplierName: po.supplierName,
        branchId: po.branchId,
        warehouseName,
        deliveryNoteRef,
        lines: grnLines,
        totalReceivedMinor,
        status: 'posted',
        stockMovementIds: [],
        journalEntryId: jeResult.entry.id,
        journalEntryNumber: jeResult.entry.entryNumber,
        receivedBy: actor.userId,
        receivedByName: actorName,
        idempotencyKey,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const { updatedStockItems, createdMovements } = applyGoodsReceiptToInventory({
        organizationId,
        grn,
        existingStockItems: state.stockItems,
        journalEntryNumber: jeResult.entry.entryNumber,
        actorId: actor.userId,
        actorName,
        nowIso,
        idSeed,
      });
      grn.stockMovementIds = createdMovements.map((m) => m.id);

      const updatedPo: PurchaseOrder = {
        ...po,
        lines: nextPoLines,
        status: nextPoStatus,
        grnIds: [...po.grnIds, grn.id],
        updatedAt: nowIso,
      };

      return {
        ok: true,
        status: 200,
        code: 'GOODS_RECEIPT_POSTED',
        idempotencyKey,
        action,
        purchaseOrder: updatedPo,
        goodsReceipt: grn,
        updatedStockItems,
        createdStockMovements: createdMovements,
        journalEntry: jeResult.entry,
        auditEvent: makeAudit({
          organizationId,
          actorId: actor.userId,
          actorName,
          action: 'procurement.grn.posted',
          resourceType: 'GoodsReceipt',
          resourceId: grn.grnNumber,
          outcome: 'success',
          summary: `Posted ${grn.grnNumber} against ${po.poNumber} (${grnLines.length} lines, ${(totalReceivedMinor / 100).toFixed(2)} ${po.currencyCode}), generated ${createdMovements.length} stock movement(s) and GRNI accrual ${jeResult.entry.entryNumber}.`,
          changeSummary: {
            poStatus: { before: po.status, after: nextPoStatus },
            journalEntry: { before: null, after: jeResult.entry.entryNumber },
          },
          nowIso,
          idSeed,
        }),
      };
    }

    case 'create_supplier_invoice': {
      const authz = evaluateAuthorization(actor, {
        organizationId,
        permission: 'finance.invoice.create',
      });
      if (!authz.allowed) {
        return deny(403, authz.code, authz.reason, 'SupplierInvoice', 'new');
      }

      const poId = String(payload.purchaseOrderId ?? '');
      const supplierInvoiceRef = String(payload.supplierInvoiceRef ?? '').trim();
      const fiscalPeriodId = String(payload.fiscalPeriodId ?? '');
      const po = state.purchaseOrders.find((p) => p.id === poId && p.organizationId === organizationId);
      if (!po) {
        return deny(404, 'PO_NOT_FOUND', `Purchase Order '${poId}' was not found.`, 'PurchaseOrder', poId);
      }

      if (
        state.supplierInvoices.some(
          (inv) =>
            inv.supplierId === po.supplierId &&
            inv.supplierInvoiceRef.toLowerCase() === supplierInvoiceRef.toLowerCase() &&
            inv.status !== 'rejected'
        )
      ) {
        return deny(
          409,
          'DUPLICATE_SUPPLIER_INVOICE_REF',
          `Duplicate supplier invoice detected: reference '${supplierInvoiceRef}' already exists for ${po.supplierName}.`,
          'SupplierInvoice',
          supplierInvoiceRef
        );
      }

      const rawLines = Array.isArray(payload.lines) ? (payload.lines as Array<Record<string, unknown>>) : [];
      if (rawLines.length === 0) {
        return deny(422, 'EMPTY_INVOICE_LINES', 'Supplier invoice requires at least one billed line.', 'SupplierInvoice', supplierInvoiceRef);
      }

      const lines: SupplierInvoiceLine[] = rawLines.map((l) => {
        const billedQty = Math.trunc(Number(l.billedQty ?? 0));
        const unitPriceMinor = Math.trunc(Number(l.unitPriceMinor ?? 0));
        return {
          lineId: String(l.lineId ?? ''),
          skuCode: String(l.skuCode ?? '').trim().toUpperCase(),
          description: String(l.description ?? '').trim(),
          billedQty,
          unitPriceMinor,
          lineTotalMinor: billedQty * unitPriceMinor,
        };
      });

      const matchResult = evaluateThreeWayMatch({
        po,
        goodsReceipts: state.goodsReceipts,
        existingInvoicesForPo: state.supplierInvoices,
        invoiceLines: lines,
      });

      const vatRateBps = Number(payload.vatRateBps ?? po.vatRateBps);
      const subtotalMinor = lines.reduce((sum, l) => sum + l.lineTotalMinor, 0);
      const vatMinor = Math.round((subtotalMinor * vatRateBps) / 10_000);
      const totalMinor = subtotalMinor + vatMinor;

      const seqNum = String(state.supplierInvoices.length + 402).padStart(3, '0');
      const invoiceNumber = `APINV-2026-${seqNum}`;
      const invId = `apinv-${idSeed}`;
      const linkedGrnIds = state.goodsReceipts
        .filter((g) => g.purchaseOrderId === po.id && g.status === 'posted')
        .map((g) => g.id);

      const invoice: SupplierInvoice = {
        id: invId,
        organizationId,
        invoiceNumber,
        supplierInvoiceRef,
        purchaseOrderId: po.id,
        poNumber: po.poNumber,
        grnIds: linkedGrnIds,
        supplierId: po.supplierId,
        supplierName: po.supplierName,
        branchId: po.branchId,
        currencyCode: po.currencyCode,
        fiscalPeriodId,
        lines,
        subtotalMinor,
        vatRateBps,
        vatMinor,
        totalMinor,
        paidMinor: 0,
        status: matchResult.matched ? 'matched' : 'variance_hold',
        threeWayMatch: matchResult,
        createdBy: actor.userId,
        createdByName: actorName,
        paymentIds: [],
        idempotencyKey,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const updatedPo: PurchaseOrder = {
        ...po,
        invoiceIds: [...po.invoiceIds, invoice.id],
        updatedAt: nowIso,
      };

      return {
        ok: true,
        status: 200,
        code: matchResult.matched ? 'INVOICE_MATCHED' : 'INVOICE_VARIANCE_HOLD',
        idempotencyKey,
        action,
        purchaseOrder: updatedPo,
        supplierInvoice: invoice,
        auditEvent: makeAudit({
          organizationId,
          actorId: actor.userId,
          actorName,
          action: matchResult.matched ? 'procurement.invoice.matched' : 'procurement.invoice.variance_hold',
          resourceType: 'SupplierInvoice',
          resourceId: invoice.invoiceNumber,
          outcome: 'success',
          summary: matchResult.matched
            ? `Recorded ${invoice.invoiceNumber} (Supplier Ref ${supplierInvoiceRef}) against ${po.poNumber}: 3-Way Match PASSED (${(totalMinor / 100).toFixed(2)} ${po.currencyCode}).`
            : `Recorded ${invoice.invoiceNumber} (Supplier Ref ${supplierInvoiceRef}) on VARIANCE HOLD: ${matchResult.reasons[0] ?? 'PO/GRN mismatch detected.'}`,
          nowIso,
          idSeed,
        }),
      };
    }

    case 'update_supplier_invoice_lines': {
      const authz = evaluateAuthorization(actor, {
        organizationId,
        permission: 'finance.invoice.edit',
      });
      if (!authz.allowed) {
        return deny(403, authz.code, authz.reason, 'SupplierInvoice', String(payload.invoiceId ?? 'unknown'));
      }
      const invoiceId = String(payload.invoiceId ?? '');
      const existing = state.supplierInvoices.find((i) => i.id === invoiceId && i.organizationId === organizationId);
      if (!existing) {
        return deny(404, 'INVOICE_NOT_FOUND', `Supplier invoice '${invoiceId}' was not found.`, 'SupplierInvoice', invoiceId);
      }
      if (existing.status !== 'variance_hold' && existing.status !== 'draft') {
        return deny(
          422,
          'INVOICE_LOCKED',
          `Cannot modify lines on invoice ${existing.invoiceNumber} in '${existing.status}' state.`,
          'SupplierInvoice',
          existing.invoiceNumber
        );
      }
      const po = state.purchaseOrders.find((p) => p.id === existing.purchaseOrderId);
      if (!po) {
        return deny(404, 'PO_NOT_FOUND', `Linked Purchase Order '${existing.purchaseOrderId}' not found.`, 'PurchaseOrder', existing.purchaseOrderId);
      }

      const rawLines = Array.isArray(payload.lines) ? (payload.lines as Array<Record<string, unknown>>) : [];
      const lines: SupplierInvoiceLine[] = rawLines.map((l) => {
        const billedQty = Math.trunc(Number(l.billedQty ?? 0));
        const unitPriceMinor = Math.trunc(Number(l.unitPriceMinor ?? 0));
        return {
          lineId: String(l.lineId ?? ''),
          skuCode: String(l.skuCode ?? '').trim().toUpperCase(),
          description: String(l.description ?? '').trim(),
          billedQty,
          unitPriceMinor,
          lineTotalMinor: billedQty * unitPriceMinor,
        };
      });

      const matchResult = evaluateThreeWayMatch({
        po,
        goodsReceipts: state.goodsReceipts,
        existingInvoicesForPo: state.supplierInvoices,
        invoiceLines: lines,
        currentInvoiceId: existing.id,
      });

      const subtotalMinor = lines.reduce((sum, l) => sum + l.lineTotalMinor, 0);
      const vatMinor = Math.round((subtotalMinor * existing.vatRateBps) / 10_000);
      const totalMinor = subtotalMinor + vatMinor;
      const nextStatus: SupplierInvoiceStatus = matchResult.matched ? 'matched' : 'variance_hold';

      const updated: SupplierInvoice = {
        ...existing,
        lines,
        subtotalMinor,
        vatMinor,
        totalMinor,
        status: nextStatus,
        threeWayMatch: matchResult,
        updatedAt: nowIso,
      };

      return {
        ok: true,
        status: 200,
        code: matchResult.matched ? 'INVOICE_MATCHED' : 'INVOICE_VARIANCE_HOLD',
        idempotencyKey,
        action,
        supplierInvoice: updated,
        auditEvent: makeAudit({
          organizationId,
          actorId: actor.userId,
          actorName,
          action: 'procurement.invoice.rematched',
          resourceType: 'SupplierInvoice',
          resourceId: existing.invoiceNumber,
          outcome: 'success',
          summary: `Re-evaluated 3-way match on ${existing.invoiceNumber}: status transitioned ${existing.status} -> ${nextStatus}.`,
          changeSummary: { status: { before: existing.status, after: nextStatus } },
          nowIso,
          idSeed,
        }),
      };
    }

    case 'approve_supplier_invoice': {
      const invoiceId = String(payload.invoiceId ?? '');
      const existing = state.supplierInvoices.find((i) => i.id === invoiceId && i.organizationId === organizationId);
      if (!existing) {
        return deny(404, 'INVOICE_NOT_FOUND', `Supplier invoice '${invoiceId}' was not found.`, 'SupplierInvoice', invoiceId);
      }

      if (existing.status === 'variance_hold' || !existing.threeWayMatch.matched) {
        return deny(
          422,
          'THREE_WAY_MATCH_REQUIRED',
          `Cannot approve ${existing.invoiceNumber}: invoice is on variance hold. Resolve PO/GRN discrepancies first.`,
          'SupplierInvoice',
          existing.invoiceNumber
        );
      }

      if (!canTransitionSupplierInvoice(existing.status, 'approved')) {
        return deny(
          422,
          'INVALID_STATE_TRANSITION',
          `Cannot approve ${existing.invoiceNumber} from '${existing.status}' state.`,
          'SupplierInvoice',
          existing.invoiceNumber
        );
      }

      // Enforce finance.invoice.approve + Separation of Duties (creator cannot self-approve) + monetary limit
      const authz = evaluateAuthorization(actor, {
        organizationId,
        permission: 'finance.invoice.approve',
        amountMinor: existing.totalMinor,
        requesterId: existing.createdBy,
        requireSeparationOfDuties: true,
      });
      if (!authz.allowed) {
        return deny(403, authz.code, authz.reason, 'SupplierInvoice', existing.invoiceNumber);
      }

      const updated: SupplierInvoice = {
        ...existing,
        status: 'approved',
        approvedBy: actor.userId,
        approvedByName: actorName,
        approvedAt: nowIso,
        updatedAt: nowIso,
      };

      return {
        ok: true,
        status: 200,
        code: 'INVOICE_APPROVED',
        idempotencyKey,
        action,
        supplierInvoice: updated,
        auditEvent: makeAudit({
          organizationId,
          actorId: actor.userId,
          actorName,
          action: 'procurement.invoice.approved',
          resourceType: 'SupplierInvoice',
          resourceId: existing.invoiceNumber,
          outcome: 'success',
          summary: `${actorName} approved 3-way matched supplier invoice ${existing.invoiceNumber} (${(existing.totalMinor / 100).toFixed(2)} ${existing.currencyCode}).`,
          changeSummary: { status: { before: existing.status, after: 'approved' } },
          nowIso,
          idSeed,
        }),
      };
    }

    case 'post_supplier_invoice': {
      const invoiceId = String(payload.invoiceId ?? '');
      const existing = state.supplierInvoices.find((i) => i.id === invoiceId && i.organizationId === organizationId);
      if (!existing) {
        return deny(404, 'INVOICE_NOT_FOUND', `Supplier invoice '${invoiceId}' was not found.`, 'SupplierInvoice', invoiceId);
      }

      const authz = evaluateAuthorization(actor, {
        organizationId,
        permission: 'finance.journal.post',
      });
      if (!authz.allowed) {
        return deny(403, authz.code, authz.reason, 'SupplierInvoice', existing.invoiceNumber);
      }

      if (existing.status !== 'approved' || !existing.threeWayMatch.matched || !canTransitionSupplierInvoice(existing.status, 'posted')) {
        return deny(
          422,
          'INVOICE_NOT_APPROVED_FOR_POSTING',
          `Supplier invoice ${existing.invoiceNumber} must be 3-way matched and approved before GL posting (current status: '${existing.status}').`,
          'SupplierInvoice',
          existing.invoiceNumber
        );
      }

      const po = state.purchaseOrders.find((p) => p.id === existing.purchaseOrderId);
      if (!po) {
        return deny(404, 'PO_NOT_FOUND', `Linked Purchase Order '${existing.purchaseOrderId}' was not found.`, 'PurchaseOrder', existing.purchaseOrderId);
      }

      const fiscalPeriodId = String(payload.fiscalPeriodId || existing.fiscalPeriodId);
      const jeNumber = `JV-AP-${existing.invoiceNumber.replace(/^APINV-/, '')}`;
      const jeId = `je-ap-${idSeed}`;

      const jeLines: JournalLine[] = [
        {
          accountCode: '2020',
          accountName: 'Goods Received Not Invoiced (GRNI Clearing)',
          costCenterCode: po.costCenterCode,
          debitMinor: existing.subtotalMinor,
          creditMinor: 0,
          memo: `Clear GRNI for ${existing.poNumber} / ${existing.supplierInvoiceRef}`,
        },
      ];
      if (existing.vatMinor > 0) {
        jeLines.push({
          accountCode: '1150',
          accountName: 'VAT Input Receivable (15% Configurable)',
          costCenterCode: po.costCenterCode,
          debitMinor: existing.vatMinor,
          creditMinor: 0,
          memo: `Input VAT on ${existing.supplierInvoiceRef}`,
        });
      }
      jeLines.push({
        accountCode: '2010',
        accountName: 'Accounts Payable — Local Suppliers',
        costCenterCode: po.costCenterCode,
        debitMinor: 0,
        creditMinor: existing.totalMinor,
        memo: `AP liability — ${existing.supplierName} (${existing.supplierInvoiceRef})`,
      });

      const jeResult = buildJournalEntryOrError({
        id: jeId,
        organizationId,
        fiscalPeriodId,
        entryNumber: jeNumber,
        description: `Supplier invoice AP posting (${existing.invoiceNumber} / ${existing.supplierInvoiceRef}) — ${existing.supplierName}`,
        currencyCode: existing.currencyCode,
        sourceDocRef: existing.invoiceNumber,
        idempotencyKey: `${idempotencyKey}:je`,
        lines: jeLines,
        actorId: actor.userId,
        nowIso,
        fiscalPeriods: state.fiscalPeriods,
      });

      if (!jeResult.ok) {
        return deny(422, 'ACCOUNTING_VALIDATION_FAILED', jeResult.error, 'SupplierInvoice', existing.invoiceNumber);
      }

      // Update PO invoicedQty per line
      const billedByLine = new Map(existing.lines.map((l) => [l.lineId, l.billedQty]));
      const updatedPo: PurchaseOrder = {
        ...po,
        lines: po.lines.map((l) => ({
          ...l,
          invoicedQty: l.invoicedQty + (billedByLine.get(l.lineId) ?? 0),
        })),
        updatedAt: nowIso,
      };

      const updatedInvoice: SupplierInvoice = {
        ...existing,
        fiscalPeriodId,
        status: 'posted',
        postedBy: actor.userId,
        postedAt: nowIso,
        journalEntryId: jeResult.entry.id,
        journalEntryNumber: jeResult.entry.entryNumber,
        updatedAt: nowIso,
      };

      return {
        ok: true,
        status: 200,
        code: 'INVOICE_POSTED',
        idempotencyKey,
        action,
        purchaseOrder: updatedPo,
        supplierInvoice: updatedInvoice,
        journalEntry: jeResult.entry,
        auditEvent: makeAudit({
          organizationId,
          actorId: actor.userId,
          actorName,
          action: 'procurement.invoice.posted',
          resourceType: 'SupplierInvoice',
          resourceId: existing.invoiceNumber,
          outcome: 'success',
          summary: `Posted ${existing.invoiceNumber} to General Ledger via ${jeResult.entry.entryNumber} (DR GRNI + VAT / CR Accounts Payable ${(existing.totalMinor / 100).toFixed(2)} ${existing.currencyCode}).`,
          changeSummary: {
            status: { before: 'approved', after: 'posted' },
            journalEntry: { before: null, after: jeResult.entry.entryNumber },
          },
          nowIso,
          idSeed,
        }),
      };
    }

    case 'post_supplier_payment': {
      const invoiceId = String(payload.invoiceId ?? '');
      const fiscalPeriodId = String(payload.fiscalPeriodId ?? '');
      const amountMinor = Math.trunc(Number(payload.amountMinor ?? 0));
      const paymentMethod = (payload.paymentMethod as SupplierPayment['paymentMethod']) || 'bank_transfer_rtgs';
      const bankAccountCode = String(payload.bankAccountCode || '1020');
      const paymentReference = String(payload.paymentReference ?? '').trim();

      const authz = evaluateAuthorization(actor, {
        organizationId,
        permission: 'finance.journal.post',
        amountMinor,
      });
      if (!authz.allowed) {
        return deny(403, authz.code, authz.reason, 'SupplierPayment', invoiceId);
      }

      const invoice = state.supplierInvoices.find((i) => i.id === invoiceId && i.organizationId === organizationId);
      if (!invoice) {
        return deny(404, 'INVOICE_NOT_FOUND', `Supplier invoice '${invoiceId}' was not found.`, 'SupplierInvoice', invoiceId);
      }
      if (invoice.status !== 'posted') {
        return deny(
          422,
          'INVOICE_NOT_POSTED',
          `Cannot pay invoice ${invoice.invoiceNumber} in '${invoice.status}' state. Only posted invoices can be settled.`,
          'SupplierInvoice',
          invoice.invoiceNumber
        );
      }

      const remainingDueMinor = invoice.totalMinor - invoice.paidMinor;
      if (amountMinor <= 0 || amountMinor > remainingDueMinor) {
        return deny(
          422,
          'OVERPAYMENT_BLOCKED',
          `Payment amount (${(amountMinor / 100).toFixed(2)}) exceeds remaining payable balance (${(remainingDueMinor / 100).toFixed(2)} ${invoice.currencyCode}).`,
          'SupplierPayment',
          invoice.invoiceNumber
        );
      }

      const seqNum = String(state.supplierPayments.length + 502).padStart(3, '0');
      const paymentNumber = `PAY-2026-${seqNum}`;
      const paymentId = `pay-${idSeed}`;
      const jeNumber = `JV-PAY-${seqNum}`;
      const jeId = `je-pay-${idSeed}`;

      const jeResult = buildJournalEntryOrError({
        id: jeId,
        organizationId,
        fiscalPeriodId,
        entryNumber: jeNumber,
        description: `Supplier disbursement (${paymentNumber} / ${paymentReference}) settling ${invoice.invoiceNumber} — ${invoice.supplierName}`,
        currencyCode: invoice.currencyCode,
        sourceDocRef: paymentNumber,
        idempotencyKey: `${idempotencyKey}:je`,
        lines: [
          {
            accountCode: '2010',
            accountName: 'Accounts Payable — Local Suppliers',
            debitMinor: amountMinor,
            creditMinor: 0,
            memo: `Settle ${invoice.invoiceNumber} (${invoice.supplierInvoiceRef})`,
          },
          {
            accountCode: bankAccountCode,
            accountName:
              bankAccountCode === '1010'
                ? 'Cash on Hand — ETB'
                : 'Commercial Bank of Ethiopia — Operating',
            debitMinor: 0,
            creditMinor: amountMinor,
            memo: `${paymentMethod.toUpperCase()} Ref ${paymentReference}`,
          },
        ],
        actorId: actor.userId,
        nowIso,
        fiscalPeriods: state.fiscalPeriods,
      });

      if (!jeResult.ok) {
        return deny(422, 'ACCOUNTING_VALIDATION_FAILED', jeResult.error, 'SupplierPayment', invoice.invoiceNumber);
      }

      const payment: SupplierPayment = {
        id: paymentId,
        organizationId,
        paymentNumber,
        supplierInvoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        purchaseOrderId: invoice.purchaseOrderId,
        poNumber: invoice.poNumber,
        supplierId: invoice.supplierId,
        supplierName: invoice.supplierName,
        currencyCode: invoice.currencyCode,
        fiscalPeriodId,
        amountMinor,
        paymentMethod,
        bankAccountCode,
        paymentReference,
        status: 'posted',
        journalEntryId: jeResult.entry.id,
        journalEntryNumber: jeResult.entry.entryNumber,
        paidBy: actor.userId,
        paidByName: actorName,
        idempotencyKey,
        createdAt: nowIso,
      };

      const nextPaidMinor = invoice.paidMinor + amountMinor;
      const isFullyPaid = nextPaidMinor >= invoice.totalMinor;
      const updatedInvoice: SupplierInvoice = {
        ...invoice,
        paidMinor: nextPaidMinor,
        status: isFullyPaid ? 'paid' : 'posted',
        paymentIds: [...invoice.paymentIds, payment.id],
        updatedAt: nowIso,
      };

      // Close PO if fully received AND all PO lines are invoiced AND this payment settles the invoice
      const po = state.purchaseOrders.find((p) => p.id === invoice.purchaseOrderId);
      let updatedPo: PurchaseOrder | undefined;
      if (po && po.status === 'received' && isFullyPaid) {
        const allLinesBilled = po.lines.every((l) => l.invoicedQty >= l.quantity);
        if (allLinesBilled && canTransitionPurchaseOrder(po.status, 'closed')) {
          updatedPo = {
            ...po,
            status: 'closed',
            updatedAt: nowIso,
          };
        }
      }

      return {
        ok: true,
        status: 200,
        code: 'SUPPLIER_PAYMENT_POSTED',
        idempotencyKey,
        action,
        purchaseOrder: updatedPo,
        supplierInvoice: updatedInvoice,
        supplierPayment: payment,
        journalEntry: jeResult.entry,
        auditEvent: makeAudit({
          organizationId,
          actorId: actor.userId,
          actorName,
          action: 'procurement.payment.posted',
          resourceType: 'SupplierPayment',
          resourceId: payment.paymentNumber,
          outcome: 'success',
          summary: `Executed ${payment.paymentNumber} (${(amountMinor / 100).toFixed(2)} ${invoice.currencyCode}, ref ${paymentReference}) settling ${invoice.invoiceNumber} via ${jeResult.entry.entryNumber}${updatedPo ? ` and closed ${updatedPo.poNumber}` : ''}.`,
          changeSummary: {
            invoiceStatus: { before: invoice.status, after: updatedInvoice.status },
            poStatus: updatedPo ? { before: po?.status, after: 'closed' } : { before: po?.status, after: po?.status },
          },
          nowIso,
          idSeed,
        }),
      };
    }

    default:
      return deny(400, 'UNSUPPORTED_ACTION', `Unsupported procurement action '${String(action)}'.`, 'Procurement', 'unknown');
  }
}
