import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDemoSeedData } from './demo-data';
import {
  applyJournalEntryToAccounts,
  canTransitionPurchaseOrder,
  canTransitionRequisition,
  canTransitionSupplierInvoice,
  computePurchaseTotals,
  evaluateThreeWayMatch,
  executeP2PAction,
  type P2PActionExecutionResult,
  type P2PWorkspaceState,
} from './procurement';
import type { AuthActorContext } from './authorization';
import type { AccountDefinition } from './types';

function makeHarness() {
  const seed = buildDemoSeedData();
  const org = seed['org-abyssinia-demo'];
  const orgId = org.organization.id;

  const state: P2PWorkspaceState = {
    organizationId: orgId,
    branches: [...org.branches],
    departments: [...org.departments],
    fiscalPeriods: [...org.fiscalPeriods],
    suppliers: [...org.suppliers],
    purchaseRequisitions: [...org.purchaseRequisitions],
    purchaseOrders: [...org.purchaseOrders],
    goodsReceipts: [...org.goodsReceipts],
    stockItems: [...org.stockItems],
    stockMovements: [...org.stockMovements],
    supplierInvoices: [...org.supplierInvoices],
    supplierPayments: [...org.supplierPayments],
    workflowInstances: [...org.workflowInstances],
    processedIdempotencyKeys: new Set(org.idempotencyKeys),
  };

  let accounts: AccountDefinition[] = org.accounts.map((a) => ({ ...a }));

  const actorFor = (userId: string): { actor: AuthActorContext; actorName: string } => {
    const mem = org.memberships.find((m) => m.userId === userId);
    assert.ok(mem, `Missing demo membership for ${userId}`);
    return {
      actorName: mem.displayName,
      actor: {
        userId: mem.userId,
        emailVerified: true,
        isPlatformAdmin: false,
        memberships: [mem],
        rolesByOrg: { [orgId]: org.roles },
      },
    };
  };

  const applyResult = (res: P2PActionExecutionResult) => {
    assert.equal(res.ok, true, `Expected ok result, got: ${res.error}`);
    state.processedIdempotencyKeys = new Set([...state.processedIdempotencyKeys, res.idempotencyKey]);
    if (res.createdSupplier) {
      state.suppliers = [res.createdSupplier, ...state.suppliers];
    }
    if (res.requisition) {
      const exists = state.purchaseRequisitions.some((r) => r.id === res.requisition!.id);
      state.purchaseRequisitions = exists
        ? state.purchaseRequisitions.map((r) => (r.id === res.requisition!.id ? res.requisition! : r))
        : [res.requisition, ...state.purchaseRequisitions];
    }
    if (res.workflowInstance) {
      const exists = state.workflowInstances.some((w) => w.id === res.workflowInstance!.id);
      state.workflowInstances = exists
        ? state.workflowInstances.map((w) => (w.id === res.workflowInstance!.id ? res.workflowInstance! : w))
        : [res.workflowInstance, ...state.workflowInstances];
    }
    if (res.purchaseOrder) {
      const exists = state.purchaseOrders.some((p) => p.id === res.purchaseOrder!.id);
      state.purchaseOrders = exists
        ? state.purchaseOrders.map((p) => (p.id === res.purchaseOrder!.id ? res.purchaseOrder! : p))
        : [res.purchaseOrder, ...state.purchaseOrders];
    }
    if (res.goodsReceipt) {
      state.goodsReceipts = [res.goodsReceipt, ...state.goodsReceipts];
    }
    if (res.updatedStockItems) {
      const map = new Map(state.stockItems.map((s) => [s.id, s]));
      for (const s of res.updatedStockItems) map.set(s.id, s);
      state.stockItems = Array.from(map.values());
    }
    if (res.createdStockMovements) {
      state.stockMovements = [...res.createdStockMovements, ...state.stockMovements];
    }
    if (res.supplierInvoice) {
      const exists = state.supplierInvoices.some((i) => i.id === res.supplierInvoice!.id);
      state.supplierInvoices = exists
        ? state.supplierInvoices.map((i) => (i.id === res.supplierInvoice!.id ? res.supplierInvoice! : i))
        : [res.supplierInvoice, ...state.supplierInvoices];
    }
    if (res.supplierPayment) {
      state.supplierPayments = [res.supplierPayment, ...state.supplierPayments];
    }
    if (res.journalEntry) {
      accounts = applyJournalEntryToAccounts(accounts, res.journalEntry);
    }
  };

  return { orgId, state, actorFor, applyResult, getAccounts: () => accounts };
}

test('State transition guards validate allowed and disallowed PR, PO, and Invoice transitions', () => {
  assert.equal(canTransitionRequisition('draft', 'submitted'), true);
  assert.equal(canTransitionRequisition('submitted', 'approved'), true);
  assert.equal(canTransitionRequisition('approved', 'converted'), true);
  assert.equal(canTransitionRequisition('draft', 'converted'), false);
  assert.equal(canTransitionRequisition('converted', 'approved'), false);

  assert.equal(canTransitionPurchaseOrder('issued', 'partially_received'), true);
  assert.equal(canTransitionPurchaseOrder('partially_received', 'received'), true);
  assert.equal(canTransitionPurchaseOrder('received', 'closed'), true);
  assert.equal(canTransitionPurchaseOrder('closed', 'received'), false);
  assert.equal(canTransitionPurchaseOrder('issued', 'closed'), false);

  assert.equal(canTransitionSupplierInvoice('variance_hold', 'matched'), true);
  assert.equal(canTransitionSupplierInvoice('variance_hold', 'approved'), false);
  assert.equal(canTransitionSupplierInvoice('matched', 'approved'), true);
  assert.equal(canTransitionSupplierInvoice('approved', 'posted'), true);
  assert.equal(canTransitionSupplierInvoice('posted', 'paid'), true);
  assert.equal(canTransitionSupplierInvoice('paid', 'posted'), false);
});

test('Full End-to-End P2P Workflow: Supplier -> PR -> Approval -> PO -> Partial & Full GRN -> Stock -> 3-Way Match Variance & Resolution -> GL Post -> Payment -> PO Closed', () => {
  const { orgId, state, actorFor, applyResult, getAccounts } = makeHarness();
  const proc = actorFor('demo-procurement-03');
  const owner = actorFor('demo-owner-01');
  const warehouse = actorFor('demo-warehouse-05'); // scoped to br-adama-plant
  const finance = actorFor('demo-finance-02');

  const initialInvBal = getAccounts().find((a) => a.code === '1210')!.balanceMinor;
  const initialGrniBal = getAccounts().find((a) => a.code === '2020')!.balanceMinor;
  const initialApBal = getAccounts().find((a) => a.code === '2010')!.balanceMinor;
  const initialBankBal = getAccounts().find((a) => a.code === '1020')!.balanceMinor;
  const initialVatBal = getAccounts().find((a) => a.code === '1150')!.balanceMinor;

  // 1. Register new supplier
  const supRes = executeP2PAction({
    ...proc,
    organizationId: orgId,
    action: 'create_supplier',
    idempotencyKey: 'test-sup-001',
    payload: {
      code: 'SUP-TEST-01',
      name: 'Bishoftu Poly Packaging PLC',
      tinNumber: '0098765432',
      vatRegistered: true,
      email: 'sales@bishoftupoly.et',
      phone: '+251114330011',
      city: 'Bishoftu',
      paymentTermsDays: 30,
      bankName: 'Commercial Bank of Ethiopia',
      bankAccountMasked: '1000••••4421',
    },
    state,
  });
  applyResult(supRes);
  assert.ok(supRes.createdSupplier);
  assert.equal(supRes.auditEvent.outcome, 'success');

  // 2. Create & submit Purchase Requisition (Adama Plant branch)
  const prRes = executeP2PAction({
    ...proc,
    organizationId: orgId,
    action: 'create_requisition',
    idempotencyKey: 'test-pr-001',
    payload: {
      title: 'Food-Grade Shrink Film Roll Order',
      justification: 'Adama packaging line replenishment',
      supplierId: supRes.createdSupplier!.id,
      branchId: 'br-adama-plant',
      departmentId: 'dept-proc',
      currencyCode: 'ETB',
      vatRateBps: 1500,
      submitImmediately: true,
      lines: [
        {
          skuCode: 'SKU-SHRINK-500',
          description: 'Shrink Film Roll 500mm',
          unitOfMeasure: 'Rolls',
          quantity: 100,
          unitPriceMinor: 1000_00, // ETB 1,000.00 each -> subtotal ETB 100,000, VAT 15,000, total 115,000
        },
      ],
    },
    state,
  });
  applyResult(prRes);
  const pr = prRes.requisition!;
  assert.equal(pr.status, 'submitted');
  assert.equal(pr.subtotalMinor, 10_000_000);
  assert.equal(pr.vatMinor, 1_500_000);
  assert.equal(pr.totalMinor, 11_500_000);
  assert.ok(prRes.workflowInstance, 'Submitting PR must synchronize a WorkflowInstance');

  // 3. Owner approves PR (SoD satisfied: requester demo-procurement-03 !== approver demo-owner-01)
  const approvePrRes = executeP2PAction({
    ...owner,
    organizationId: orgId,
    action: 'approve_requisition',
    idempotencyKey: 'test-pr-approve-001',
    payload: { requisitionId: pr.id, reason: 'Approved for Q4 run' },
    state,
  });
  applyResult(approvePrRes);
  assert.equal(approvePrRes.requisition!.status, 'approved');
  assert.equal(approvePrRes.workflowInstance!.status, 'approved');

  // 4. Procurement Officer issues PO from approved PR
  const poRes = executeP2PAction({
    ...proc,
    organizationId: orgId,
    action: 'issue_purchase_order',
    idempotencyKey: 'test-po-001',
    payload: { requisitionId: pr.id, expectedDeliveryDate: '2026-12-10' },
    state,
  });
  applyResult(poRes);
  const po = poRes.purchaseOrder!;
  assert.equal(po.status, 'issued');
  assert.equal(poRes.requisition!.status, 'converted');
  assert.equal(poRes.requisition!.convertedPoId, po.id);

  // 5. Partial Goods Receipt (60 of 100 rolls) by Warehouse Officer at Adama Plant
  const grn1Res = executeP2PAction({
    ...warehouse,
    organizationId: orgId,
    action: 'post_goods_receipt',
    idempotencyKey: 'test-grn-001',
    payload: {
      purchaseOrderId: po.id,
      warehouseName: 'Adama Main Warehouse',
      deliveryNoteRef: 'DN-ADAMA-01',
      fiscalPeriodId: 'fp-2019-p05',
      lines: [{ lineId: po.lines[0].lineId, receivedQty: 60 }],
    },
    state,
  });
  applyResult(grn1Res);
  assert.equal(grn1Res.purchaseOrder!.status, 'partially_received');
  assert.equal(grn1Res.purchaseOrder!.lines[0].receivedQty, 60);
  assert.equal(grn1Res.updatedStockItems![0].onHandQty, 60);
  assert.equal(grn1Res.updatedStockItems![0].weightedAvgCostMinor, 1000_00);
  assert.equal(grn1Res.createdStockMovements!.length, 1);
  assert.equal(grn1Res.journalEntry!.totalDebitMinor, 6_000_000);
  assert.equal(grn1Res.journalEntry!.totalCreditMinor, 6_000_000);

  // 6. Final Goods Receipt (remaining 40 of 100 rolls) -> PO transitions to 'received'
  const grn2Res = executeP2PAction({
    ...warehouse,
    organizationId: orgId,
    action: 'post_goods_receipt',
    idempotencyKey: 'test-grn-002',
    payload: {
      purchaseOrderId: po.id,
      warehouseName: 'Adama Main Warehouse',
      deliveryNoteRef: 'DN-ADAMA-02',
      fiscalPeriodId: 'fp-2019-p05',
      lines: [{ lineId: po.lines[0].lineId, receivedQty: 40 }],
    },
    state,
  });
  applyResult(grn2Res);
  assert.equal(grn2Res.purchaseOrder!.status, 'received');
  assert.equal(grn2Res.updatedStockItems![0].onHandQty, 100);
  assert.equal(grn2Res.updatedStockItems![0].totalValueMinor, 10_000_000);

  // 7. Finance Manager registers Supplier Invoice with 5% price overcharge -> triggers 'variance_hold'
  const invHoldRes = executeP2PAction({
    ...finance,
    organizationId: orgId,
    action: 'create_supplier_invoice',
    idempotencyKey: 'test-inv-001',
    payload: {
      purchaseOrderId: po.id,
      supplierInvoiceRef: 'SUP-INV-9001',
      fiscalPeriodId: 'fp-2019-p05',
      vatRateBps: 1500,
      lines: [
        {
          lineId: po.lines[0].lineId,
          skuCode: 'SKU-SHRINK-500',
          description: 'Shrink Film Roll 500mm',
          billedQty: 100,
          unitPriceMinor: 1050_00, // +5% > 0.50% tolerance!
        },
      ],
    },
    state,
  });
  applyResult(invHoldRes);
  const inv = invHoldRes.supplierInvoice!;
  assert.equal(inv.status, 'variance_hold');
  assert.equal(inv.threeWayMatch.matched, false);

  // Negative check: Approving a held invoice MUST be blocked
  const blockedApproveHeld = executeP2PAction({
    ...owner,
    organizationId: orgId,
    action: 'approve_supplier_invoice',
    idempotencyKey: 'test-inv-approve-held',
    payload: { invoiceId: inv.id },
    state,
  });
  assert.equal(blockedApproveHeld.ok, false);
  assert.equal(blockedApproveHeld.status, 422);

  // 8. Correct invoice unit price back to PO price -> Re-Match passes ('matched')
  const rematchRes = executeP2PAction({
    ...finance,
    organizationId: orgId,
    action: 'update_supplier_invoice_lines',
    idempotencyKey: 'test-inv-rematch-001',
    payload: {
      invoiceId: inv.id,
      lines: [
        {
          lineId: po.lines[0].lineId,
          skuCode: 'SKU-SHRINK-500',
          description: 'Shrink Film Roll 500mm',
          billedQty: 100,
          unitPriceMinor: 1000_00,
        },
      ],
    },
    state,
  });
  applyResult(rematchRes);
  assert.equal(rematchRes.supplierInvoice!.status, 'matched');
  assert.equal(rematchRes.supplierInvoice!.threeWayMatch.matched, true);

  // 9. Owner approves matched invoice (SoD: createdBy finance !== approver owner)
  const approveInvRes = executeP2PAction({
    ...owner,
    organizationId: orgId,
    action: 'approve_supplier_invoice',
    idempotencyKey: 'test-inv-approve-001',
    payload: { invoiceId: inv.id },
    state,
  });
  applyResult(approveInvRes);
  assert.equal(approveInvRes.supplierInvoice!.status, 'approved');

  // 10. Finance Manager posts approved invoice to GL (DR 2020 GRNI + DR 1150 VAT / CR 2010 AP)
  const postInvRes = executeP2PAction({
    ...finance,
    organizationId: orgId,
    action: 'post_supplier_invoice',
    idempotencyKey: 'test-inv-post-001',
    payload: { invoiceId: inv.id, fiscalPeriodId: 'fp-2019-p05' },
    state,
  });
  applyResult(postInvRes);
  assert.equal(postInvRes.supplierInvoice!.status, 'posted');
  assert.ok(postInvRes.journalEntry);
  assert.equal(postInvRes.journalEntry!.totalDebitMinor, 11_500_000);
  assert.equal(postInvRes.journalEntry!.totalCreditMinor, 11_500_000);

  // 11. Finance Manager executes full supplier payment -> Invoice 'paid', PO auto-'closed'
  const payRes = executeP2PAction({
    ...finance,
    organizationId: orgId,
    action: 'post_supplier_payment',
    idempotencyKey: 'test-pay-001',
    payload: {
      invoiceId: inv.id,
      fiscalPeriodId: 'fp-2019-p05',
      amountMinor: 11_500_000,
      paymentMethod: 'bank_transfer_rtgs',
      bankAccountCode: '1020',
      paymentReference: 'RTGS-CBE-998811',
    },
    state,
  });
  applyResult(payRes);
  assert.equal(payRes.supplierInvoice!.status, 'paid');
  assert.equal(payRes.supplierInvoice!.paidMinor, 11_500_000);
  assert.equal(payRes.purchaseOrder!.status, 'closed');
  assert.equal(payRes.journalEntry!.totalDebitMinor, 11_500_000);

  // Verify Accounting Equation Reconciliation across entire lifecycle:
  // Inventory (1210) increased by +10,000,000; VAT Input (1150) increased by +1,500,000;
  // GRNI Clearing (2020) netted back to initial balance (accrued +10M then reversed -10M);
  // Accounts Payable (2010) netted back to initial balance (+11.5M then paid -11.5M);
  // Bank (1020) decreased by -11,500,000.
  const finalAccts = getAccounts();
  assert.equal(finalAccts.find((a) => a.code === '1210')!.balanceMinor - initialInvBal, 10_000_000);
  assert.equal(finalAccts.find((a) => a.code === '1150')!.balanceMinor - initialVatBal, 1_500_000);
  assert.equal(finalAccts.find((a) => a.code === '2020')!.balanceMinor - initialGrniBal, 0);
  assert.equal(finalAccts.find((a) => a.code === '2010')!.balanceMinor - initialApBal, 0);
  assert.equal(finalAccts.find((a) => a.code === '1020')!.balanceMinor - initialBankBal, -11_500_000);
});

test('Negative Controls: SoD self-approval, branch scope isolation, over-receipt, closed fiscal period, overpayment, and idempotency conflict', () => {
  const { orgId, state, actorFor, applyResult } = makeHarness();
  const proc = actorFor('demo-procurement-03');
  const owner = actorFor('demo-owner-01');
  const finance = actorFor('demo-finance-02');
  const warehouse = actorFor('demo-warehouse-05'); // branch-scoped to br-adama-plant

  // 1. Self-approval PR denied (even for Company Owner)
  const ownerPr = executeP2PAction({
    ...owner,
    organizationId: orgId,
    action: 'create_requisition',
    idempotencyKey: 'neg-pr-owner',
    payload: {
      title: 'HQ Servers',
      justification: 'Addis HQ network upgrade',
      supplierId: state.suppliers[0].id,
      branchId: 'br-addis-hq',
      departmentId: 'dept-fin',
      currencyCode: 'ETB',
      vatRateBps: 1500,
      submitImmediately: true,
      lines: [
        { skuCode: 'IT-SRV-01', description: 'Rack Server', unitOfMeasure: 'Units', quantity: 2, unitPriceMinor: 50_000_00 },
      ],
    },
    state,
  });
  applyResult(ownerPr);

  const selfApprove = executeP2PAction({
    ...owner,
    organizationId: orgId,
    action: 'approve_requisition',
    idempotencyKey: 'neg-self-approve-pr',
    payload: { requisitionId: ownerPr.requisition!.id },
    state,
  });
  assert.equal(selfApprove.ok, false);
  assert.equal(selfApprove.status, 403);
  assert.match(selfApprove.error ?? '', /Separation[- ]of[- ]Duties/i);

  // 2. Issuing PO from unapproved PR denied
  const earlyPo = executeP2PAction({
    ...proc,
    organizationId: orgId,
    action: 'issue_purchase_order',
    idempotencyKey: 'neg-early-po',
    payload: { requisitionId: ownerPr.requisition!.id },
    state,
  });
  assert.equal(earlyPo.ok, false);
  assert.equal(earlyPo.status, 422);

  // 3. Idempotency replay returns 409 IDEMPOTENCY_CONFLICT
  const replay = executeP2PAction({
    ...owner,
    organizationId: orgId,
    action: 'create_requisition',
    idempotencyKey: 'neg-pr-owner',
    payload: { title: 'Duplicate' },
    state,
  });
  assert.equal(replay.ok, false);
  assert.equal(replay.status, 409);
  assert.equal(replay.code, 'IDEMPOTENCY_CONFLICT');

  // Approve HQ PR by Finance Manager, then issue HQ PO
  const finApprove = executeP2PAction({
    ...finance,
    organizationId: orgId,
    action: 'approve_requisition',
    idempotencyKey: 'neg-fin-approve-hq',
    payload: { requisitionId: ownerPr.requisition!.id },
    state,
  });
  applyResult(finApprove);

  const hqPoRes = executeP2PAction({
    ...proc,
    organizationId: orgId,
    action: 'issue_purchase_order',
    idempotencyKey: 'neg-hq-po',
    payload: { requisitionId: ownerPr.requisition!.id },
    state,
  });
  applyResult(hqPoRes);
  const hqPo = hqPoRes.purchaseOrder!;

  // 4. Duplicate PO conversion of already-converted PR denied
  const dupPo = executeP2PAction({
    ...proc,
    organizationId: orgId,
    action: 'issue_purchase_order',
    idempotencyKey: 'neg-dup-po',
    payload: { requisitionId: ownerPr.requisition!.id },
    state,
  });
  assert.equal(dupPo.ok, false);
  assert.equal(dupPo.status, 422);

  // 5. Branch-scoped Warehouse Officer (br-adama-plant) DENIED receiving an Addis HQ PO!
  const crossBranchGrn = executeP2PAction({
    ...warehouse,
    organizationId: orgId,
    action: 'post_goods_receipt',
    idempotencyKey: 'neg-cross-branch-grn',
    payload: {
      purchaseOrderId: hqPo.id,
      warehouseName: 'Addis HQ Store',
      deliveryNoteRef: 'DN-HQ-01',
      fiscalPeriodId: 'fp-2019-p05',
      lines: [{ lineId: hqPo.lines[0].lineId, receivedQty: 1 }],
    },
    state,
  });
  assert.equal(crossBranchGrn.ok, false);
  assert.equal(crossBranchGrn.status, 403);

  // 6. Over-receipt (> ordered quantity) denied
  const overReceipt = executeP2PAction({
    ...owner,
    organizationId: orgId,
    action: 'post_goods_receipt',
    idempotencyKey: 'neg-over-receipt',
    payload: {
      purchaseOrderId: hqPo.id,
      warehouseName: 'Addis HQ Store',
      deliveryNoteRef: 'DN-HQ-OVER',
      fiscalPeriodId: 'fp-2019-p05',
      lines: [{ lineId: hqPo.lines[0].lineId, receivedQty: 5 }],
    },
    state,
  });
  assert.equal(overReceipt.ok, false);
  assert.equal(overReceipt.status, 422);
  assert.match(overReceipt.error ?? '', /over-receipt|exceeds/i);

  // 7. Closed fiscal period ('fp-2019-p04') denied for GRN posting
  const closedPeriodGrn = executeP2PAction({
    ...owner,
    organizationId: orgId,
    action: 'post_goods_receipt',
    idempotencyKey: 'neg-closed-period-grn',
    payload: {
      purchaseOrderId: hqPo.id,
      warehouseName: 'Addis HQ Store',
      deliveryNoteRef: 'DN-HQ-CLOSED',
      fiscalPeriodId: 'fp-2019-p04',
      lines: [{ lineId: hqPo.lines[0].lineId, receivedQty: 2 }],
    },
    state,
  });
  assert.equal(closedPeriodGrn.ok, false);
  assert.equal(closedPeriodGrn.status, 422);
  assert.match(closedPeriodGrn.error ?? '', /closed|locked/i);

  // 8. 3-Way Match quantity over-billing check (> received qty)
  const matchCheck = evaluateThreeWayMatch({
    po: hqPo,
    goodsReceipts: [], // 0 received!
    existingInvoicesForPo: [],
    invoiceLines: [
      {
        lineId: hqPo.lines[0].lineId,
        skuCode: 'IT-SRV-01',
        description: 'Rack Server',
        billedQty: 2,
        unitPriceMinor: 50_000_00,
        lineTotalMinor: 100_000_00,
      },
    ],
  });
  assert.equal(matchCheck.matched, false);
  assert.equal(matchCheck.status, 'variance_hold');

  // Receive HQ PO cleanly, create & approve & post invoice, then verify self-approval & overpayment denials
  const okGrn = executeP2PAction({
    ...owner,
    organizationId: orgId,
    action: 'post_goods_receipt',
    idempotencyKey: 'neg-ok-grn',
    payload: {
      purchaseOrderId: hqPo.id,
      warehouseName: 'Addis HQ Store',
      deliveryNoteRef: 'DN-HQ-OK',
      fiscalPeriodId: 'fp-2019-p05',
      lines: [{ lineId: hqPo.lines[0].lineId, receivedQty: 2 }],
    },
    state,
  });
  applyResult(okGrn);

  const invRes = executeP2PAction({
    ...finance,
    organizationId: orgId,
    action: 'create_supplier_invoice',
    idempotencyKey: 'neg-ok-inv',
    payload: {
      purchaseOrderId: hqPo.id,
      supplierInvoiceRef: 'SUP-HQ-01',
      fiscalPeriodId: 'fp-2019-p05',
      vatRateBps: 1500,
      lines: [
        {
          lineId: hqPo.lines[0].lineId,
          skuCode: 'IT-SRV-01',
          description: 'Rack Server',
          billedQty: 2,
          unitPriceMinor: 50_000_00,
        },
      ],
    },
    state,
  });
  applyResult(invRes);

  // Finance Manager self-approval of own Supplier Invoice denied
  const selfApproveInv = executeP2PAction({
    ...finance,
    organizationId: orgId,
    action: 'approve_supplier_invoice',
    idempotencyKey: 'neg-self-approve-inv',
    payload: { invoiceId: invRes.supplierInvoice!.id },
    state,
  });
  assert.equal(selfApproveInv.ok, false);
  assert.equal(selfApproveInv.status, 403);
  assert.match(selfApproveInv.error ?? '', /Separation[- ]of[- ]Duties/i);

  // Owner approves, Finance posts, then attempts overpayment
  applyResult(
    executeP2PAction({
      ...owner,
      organizationId: orgId,
      action: 'approve_supplier_invoice',
      idempotencyKey: 'neg-owner-approve-inv',
      payload: { invoiceId: invRes.supplierInvoice!.id },
      state,
    })
  );
  applyResult(
    executeP2PAction({
      ...finance,
      organizationId: orgId,
      action: 'post_supplier_invoice',
      idempotencyKey: 'neg-post-inv',
      payload: { invoiceId: invRes.supplierInvoice!.id, fiscalPeriodId: 'fp-2019-p05' },
      state,
    })
  );

  const overpay = executeP2PAction({
    ...finance,
    organizationId: orgId,
    action: 'post_supplier_payment',
    idempotencyKey: 'neg-overpay',
    payload: {
      invoiceId: invRes.supplierInvoice!.id,
      fiscalPeriodId: 'fp-2019-p05',
      amountMinor: invRes.supplierInvoice!.totalMinor + 100,
      paymentMethod: 'bank_transfer_rtgs',
      bankAccountCode: '1020',
      paymentReference: 'RTGS-OVERPAY',
    },
    state,
  });
  assert.equal(overpay.ok, false);
  assert.equal(overpay.status, 422);
  assert.match(overpay.error ?? '', /exceeds remaining/i);

  // Verify exact totals helper
  const totals = computePurchaseTotals([{ quantity: 3, unitPriceMinor: 3333 }], 1500);
  assert.equal(totals.subtotalMinor, 9999);
  assert.equal(totals.vatMinor, 1500);
  assert.equal(totals.totalMinor, 11499);
});
