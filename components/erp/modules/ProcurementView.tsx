'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  CreditCard,
  FileCheck2,
  FileSpreadsheet,
  Landmark,
  Package,
  Plus,
  RefreshCw,
  ScrollText,
  ShieldAlert,
  ShoppingCart,
  Truck,
  XCircle,
} from 'lucide-react';
import { useErp } from '../ErpProvider';
import { parseDecimalToMinorUnits } from '@/lib/erp/finance';
import { formatErpDate, formatMinorCurrency } from '@/lib/erp/localization';
import type { PurchaseOrder, SupplierInvoice, SupplierPayment } from '@/lib/erp/types';

type P2PTab = 'requisitions' | 'orders' | 'receipts' | 'invoices' | 'suppliers';

function statusBadgeClass(status: string): string {
  switch (status) {
    case 'approved':
    case 'matched':
    case 'received':
    case 'paid':
    case 'closed':
    case 'posted':
    case 'active':
    case 'converted':
      return 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300';
    case 'variance_hold':
    case 'partially_received':
    case 'submitted':
      return 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-300';
    case 'rejected':
    case 'cancelled':
    case 'on_hold':
      return 'border-red-200 bg-red-50 text-red-800 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300';
    default:
      return 'border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300';
  }
}

export function ProcurementView() {
  const {
    activeDataset,
    activeUser,
    calendarMode,
    locale,
    selectedBranchId,
    setActiveModule,
    executeP2PWorkflowAction,
  } = useErp();

  const [activeTab, setActiveTab] = useState<P2PTab>('requisitions');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [lastActionError, setLastActionError] = useState<string | null>(null);
  const [refSeq, setRefSeq] = useState(1);

  // Create Requisition state
  const [showNewPr, setShowNewPr] = useState(false);
  const [prTitle, setPrTitle] = useState('Industrial Packaging Film & Cartons — Q4 Batch');
  const [prJustification, setPrJustification] = useState(
    'Replenish packaging line inventory for Adama production run.'
  );
  const [prSupplierId, setPrSupplierId] = useState('');
  const [prBranchId, setPrBranchId] = useState('');
  const [prDeptId, setPrDeptId] = useState('');
  const [prSku, setPrSku] = useState('PKG-FILM-400');
  const [prDesc, setPrDesc] = useState('LLDPE Shrink Wrap Film Rolls (400mm)');
  const [prUom, setPrUom] = useState('Rolls');
  const [prQty, setPrQty] = useState('40');
  const [prUnitPriceMajor, setPrUnitPriceMajor] = useState('1250.00');
  const [prSubmitNow, setPrSubmitNow] = useState(true);

  // Reject PR inline reason state
  const [rejectingPrId, setRejectingPrId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Goods Receipt (GRN) form state
  const [grnPoId, setGrnPoId] = useState('');
  const [grnWarehouse, setGrnWarehouse] = useState('Adama Main Warehouse');
  const [grnDeliveryNote, setGrnDeliveryNote] = useState('DN-2026-4412');
  const [grnPeriodId, setGrnPeriodId] = useState('');
  const [grnQtyMap, setGrnQtyMap] = useState<Record<string, string>>({});

  // Supplier Invoice form state
  const [invPoId, setInvPoId] = useState('');
  const [invSupplierRef, setInvSupplierRef] = useState('SUP-INV-2026-8841');
  const [invPeriodId, setInvPeriodId] = useState('');
  const [invLineEdits, setInvLineEdits] = useState<
    Record<string, { billedQty: string; unitPriceMajor: string }>
  >({});

  // Variance Hold Rematch editor state
  const [rematchInvoiceId, setRematchInvoiceId] = useState<string | null>(null);
  const [rematchLines, setRematchLines] = useState<
    Record<string, { billedQty: string; unitPriceMajor: string }>
  >({});

  // Invoice GL Posting & Payment state
  const [postPeriodByInv, setPostPeriodByInv] = useState<Record<string, string>>({});
  const [payingInvoiceId, setPayingInvoiceId] = useState<string | null>(null);
  const [payAmountMajor, setPayAmountMajor] = useState('');
  const [payMethod, setPayMethod] = useState<SupplierPayment['paymentMethod']>('bank_transfer_rtgs');
  const [payBankCode, setPayBankCode] = useState('1020');
  const [payReference, setPayReference] = useState('RTGS-CBE-2026-99412');
  const [payPeriodId, setPayPeriodId] = useState('');

  // Create Supplier state
  const [showNewSupplier, setShowNewSupplier] = useState(false);
  const [supCode, setSupCode] = useState('SUP-ET-09');
  const [supName, setSupName] = useState('Hawassa Industrial Packaging PLC');
  const [supTin, setSupTin] = useState('0049182736');
  const [supVat, setSupVat] = useState(true);
  const [supEmail, setSupEmail] = useState('orders@hawassapack.et');
  const [supPhone, setSupPhone] = useState('+251462201188');
  const [supCity, setSupCity] = useState('Hawassa');
  const [supTerms, setSupTerms] = useState('30');
  const [supBank, setSupBank] = useState('Commercial Bank of Ethiopia');
  const [supAcct, setSupAcct] = useState('1000••••7731');

  const currencyCode = activeDataset?.organization.currencyCode ?? 'ETB';
  const defaultOpenPeriodId =
    activeDataset?.fiscalPeriods.find((p) => p.status === 'open')?.id ??
    activeDataset?.fiscalPeriods[0]?.id ??
    '';

  const branchFilteredReqs = useMemo(() => {
    if (!activeDataset) return [];
    if (selectedBranchId === 'all') return activeDataset.purchaseRequisitions;
    return activeDataset.purchaseRequisitions.filter((r) => r.branchId === selectedBranchId);
  }, [activeDataset, selectedBranchId]);

  const branchFilteredOrders = useMemo(() => {
    if (!activeDataset) return [];
    if (selectedBranchId === 'all') return activeDataset.purchaseOrders;
    return activeDataset.purchaseOrders.filter((p) => p.branchId === selectedBranchId);
  }, [activeDataset, selectedBranchId]);

  const branchFilteredGrns = useMemo(() => {
    if (!activeDataset) return [];
    if (selectedBranchId === 'all') return activeDataset.goodsReceipts;
    return activeDataset.goodsReceipts.filter((g) => g.branchId === selectedBranchId);
  }, [activeDataset, selectedBranchId]);

  const branchFilteredInvoices = useMemo(() => {
    if (!activeDataset) return [];
    if (selectedBranchId === 'all') return activeDataset.supplierInvoices;
    return activeDataset.supplierInvoices.filter((inv) => inv.branchId === selectedBranchId);
  }, [activeDataset, selectedBranchId]);

  const receivableOrders = useMemo(
    () =>
      (activeDataset?.purchaseOrders ?? []).filter(
        (po) => po.status === 'issued' || po.status === 'partially_received'
      ),
    [activeDataset]
  );

  const invoiceableOrders = useMemo(
    () =>
      (activeDataset?.purchaseOrders ?? []).filter(
        (po) =>
          po.status === 'partially_received' ||
          po.status === 'received' ||
          po.status === 'issued'
      ),
    [activeDataset]
  );

  const selectedGrnPo: PurchaseOrder | undefined = useMemo(() => {
    const id = grnPoId || receivableOrders[0]?.id;
    return receivableOrders.find((p) => p.id === id);
  }, [grnPoId, receivableOrders]);

  const selectedInvPo: PurchaseOrder | undefined = useMemo(() => {
    const id = invPoId || invoiceableOrders[0]?.id;
    return invoiceableOrders.find((p) => p.id === id);
  }, [invPoId, invoiceableOrders]);

  if (!activeDataset || !activeUser) return null;

  const {
    suppliers,
    branches,
    departments,
    fiscalPeriods,
    purchaseRequisitions,
    purchaseOrders,
    goodsReceipts,
    supplierInvoices,
    supplierPayments,
  } = activeDataset;

  const effectiveSupplierId = prSupplierId || suppliers[0]?.id || '';
  const effectiveBranchId =
    prBranchId ||
    (selectedBranchId !== 'all' ? selectedBranchId : branches[0]?.id) ||
    '';
  const effectiveDeptId =
    prDeptId ||
    departments.find((d) => d.branchId === effectiveBranchId)?.id ||
    departments[0]?.id ||
    '';

  const openPrCount = purchaseRequisitions.filter(
    (r) => r.status === 'draft' || r.status === 'submitted' || r.status === 'approved'
  ).length;
  const activePoCommitmentMinor = purchaseOrders
    .filter((p) => p.status !== 'cancelled' && p.status !== 'closed')
    .reduce((sum, p) => sum + p.totalMinor, 0);
  const totalGrnValueMinor = goodsReceipts.reduce((sum, g) => sum + g.totalReceivedMinor, 0);
  const totalPaidMinor = supplierPayments.reduce((sum, p) => sum + p.amountMinor, 0);
  const openPayablesMinor = supplierInvoices
    .filter((i) => i.status === 'posted')
    .reduce((sum, i) => sum + (i.totalMinor - i.paidMinor), 0);

  const runAction = async (
    key: string,
    action: Parameters<typeof executeP2PWorkflowAction>[0],
    payload: Record<string, unknown>
  ) => {
    setBusyKey(key);
    setLastActionError(null);
    try {
      const res = await executeP2PWorkflowAction(action, payload);
      if (!res.ok) {
        setLastActionError(res.error ?? 'Backend rejected the operation.');
      }
      return res;
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await runAction('create_supplier', 'create_supplier', {
      code: supCode,
      name: supName,
      tinNumber: supTin,
      vatRegistered: supVat,
      email: supEmail,
      phone: supPhone,
      city: supCity,
      paymentTermsDays: Number(supTerms) || 30,
      bankName: supBank,
      bankAccountMasked: supAcct,
    });
    if (res.ok) {
      setShowNewSupplier(false);
      setRefSeq((n) => n + 1);
      setSupCode(`SUP-ET-${10 + refSeq}`);
    }
  };

  const handleCreateRequisition = async (e: React.FormEvent) => {
    e.preventDefault();
    const unitPriceMinor = parseDecimalToMinorUnits(prUnitPriceMajor);
    const qtyNum = Number.parseInt(prQty, 10);
    if (Number.isNaN(unitPriceMinor) || unitPriceMinor <= 0 || Number.isNaN(qtyNum) || qtyNum <= 0) {
      setLastActionError('Enter a valid positive quantity and unit price (up to 2 decimal places).');
      return;
    }
    const res = await runAction('create_requisition', 'create_requisition', {
      title: prTitle,
      justification: prJustification,
      supplierId: effectiveSupplierId,
      branchId: effectiveBranchId,
      departmentId: effectiveDeptId,
      currencyCode,
      vatRateBps: 1500,
      submitImmediately: prSubmitNow,
      lines: [
        {
          skuCode: prSku,
          description: prDesc,
          unitOfMeasure: prUom,
          quantity: qtyNum,
          unitPriceMinor,
        },
      ],
    });
    if (res.ok) {
      setShowNewPr(false);
    }
  };

  const openGrnTabForPo = (po: PurchaseOrder) => {
    setGrnPoId(po.id);
    const branch = branches.find((b) => b.id === po.branchId);
    setGrnWarehouse(
      branch?.city.toLowerCase().includes('adama')
        ? 'Adama Main Warehouse'
        : `${branch?.name ?? 'Addis HQ'} Central Store`
    );
    const initialQtys: Record<string, string> = {};
    for (const l of po.lines) {
      const rem = Math.max(0, l.quantity - l.receivedQty);
      initialQtys[`${po.id}:${l.lineId}`] = String(rem);
    }
    setGrnQtyMap(initialQtys);
    setRefSeq((n) => n + 1);
    setGrnDeliveryNote(`DN-2026-${4420 + refSeq}`);
    setActiveTab('receipts');
  };

  const openInvoiceTabForPo = (po: PurchaseOrder) => {
    setInvPoId(po.id);
    const initEdits: Record<string, { billedQty: string; unitPriceMajor: string }> = {};
    for (const l of po.lines) {
      const qtyToBill = Math.max(1, l.receivedQty > 0 ? l.receivedQty - l.invoicedQty : l.quantity);
      initEdits[`${po.id}:${l.lineId}`] = {
        billedQty: String(qtyToBill),
        unitPriceMajor: (l.unitPriceMinor / 100).toFixed(2),
      };
    }
    setInvLineEdits(initEdits);
    setRefSeq((n) => n + 1);
    setInvSupplierRef(`SUP-INV-${88500 + refSeq}`);
    setActiveTab('invoices');
  };

  const handlePostGrn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGrnPo) return;
    const lines = selectedGrnPo.lines.map((l) => {
      const raw =
        grnQtyMap[`${selectedGrnPo.id}:${l.lineId}`] ?? String(Math.max(0, l.quantity - l.receivedQty));
      return {
        lineId: l.lineId,
        receivedQty: Number.parseInt(raw, 10) || 0,
      };
    });

    const res = await runAction(`grn-${selectedGrnPo.id}`, 'post_goods_receipt', {
      purchaseOrderId: selectedGrnPo.id,
      warehouseName: grnWarehouse,
      deliveryNoteRef: grnDeliveryNote,
      fiscalPeriodId: grnPeriodId || defaultOpenPeriodId,
      lines,
    });
    if (res.ok) {
      setGrnQtyMap({});
      setRefSeq((n) => n + 1);
      setGrnDeliveryNote(`DN-2026-${4450 + refSeq}`);
    }
  };

  const handleCreateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedInvPo) return;

    const lines = [];
    for (const l of selectedInvPo.lines) {
      const edit = invLineEdits[`${selectedInvPo.id}:${l.lineId}`];
      const billedQty = Number.parseInt(
        edit?.billedQty ?? String(Math.max(1, l.receivedQty > 0 ? l.receivedQty - l.invoicedQty : l.quantity)),
        10
      );
      const unitPriceMinor = parseDecimalToMinorUnits(
        edit?.unitPriceMajor ?? (l.unitPriceMinor / 100).toFixed(2)
      );
      if (Number.isNaN(billedQty) || billedQty <= 0 || Number.isNaN(unitPriceMinor) || unitPriceMinor <= 0) {
        setLastActionError(`Invalid invoice quantity or unit price for ${l.skuCode}.`);
        return;
      }
      lines.push({
        lineId: l.lineId,
        skuCode: l.skuCode,
        description: l.description,
        billedQty,
        unitPriceMinor,
      });
    }

    const res = await runAction(`inv-create-${selectedInvPo.id}`, 'create_supplier_invoice', {
      purchaseOrderId: selectedInvPo.id,
      supplierInvoiceRef: invSupplierRef,
      fiscalPeriodId: invPeriodId || defaultOpenPeriodId,
      vatRateBps: selectedInvPo.vatRateBps,
      lines,
    });
    if (res.ok) {
      setRefSeq((n) => n + 1);
      setInvSupplierRef(`SUP-INV-${88600 + refSeq}`);
    }
  };

  const openRematchEditor = (inv: SupplierInvoice) => {
    const po = purchaseOrders.find((p) => p.id === inv.purchaseOrderId);
    const initial: Record<string, { billedQty: string; unitPriceMajor: string }> = {};
    for (const line of inv.lines) {
      const diag = inv.threeWayMatch.lineDiagnostics.find((d) => d.lineId === line.lineId);
      const poLine = po?.lines.find((l) => l.lineId === line.lineId);
      // Pre-fill with matched GRN qty and PO contracted unit price for quick remediation
      const suggestedQty = diag && diag.grnReceivedQty > 0 ? diag.grnReceivedQty : line.billedQty;
      const suggestedPriceMinor = poLine?.unitPriceMinor ?? line.unitPriceMinor;
      initial[line.lineId] = {
        billedQty: String(suggestedQty),
        unitPriceMajor: (suggestedPriceMinor / 100).toFixed(2),
      };
    }
    setRematchLines(initial);
    setRematchInvoiceId(inv.id);
  };

  const handleSubmitRematch = async (inv: SupplierInvoice) => {
    const updatedLines = [];
    for (const l of inv.lines) {
      const edit = rematchLines[l.lineId];
      const billedQty = Number.parseInt(edit?.billedQty ?? String(l.billedQty), 10);
      const unitPriceMinor = parseDecimalToMinorUnits(
        edit?.unitPriceMajor ?? (l.unitPriceMinor / 100).toFixed(2)
      );
      if (Number.isNaN(billedQty) || billedQty <= 0 || Number.isNaN(unitPriceMinor) || unitPriceMinor <= 0) {
        setLastActionError(`Invalid rematch quantity or unit price for ${l.skuCode}.`);
        return;
      }
      updatedLines.push({
        lineId: l.lineId,
        skuCode: l.skuCode,
        description: l.description,
        billedQty,
        unitPriceMinor,
      });
    }
    const res = await runAction(`inv-rematch-${inv.id}`, 'update_supplier_invoice_lines', {
      invoiceId: inv.id,
      lines: updatedLines,
    });
    if (res.ok) {
      setRematchInvoiceId(null);
    }
  };

  const openPaymentForm = (inv: SupplierInvoice) => {
    const remainingMinor = Math.max(0, inv.totalMinor - inv.paidMinor);
    setPayingInvoiceId(inv.id);
    setPayAmountMajor((remainingMinor / 100).toFixed(2));
    setPayPeriodId(defaultOpenPeriodId);
    setRefSeq((n) => n + 1);
    setPayReference(`RTGS-CBE-${994100 + refSeq}`);
  };

  const handleSubmitPayment = async (e: React.FormEvent, inv: SupplierInvoice) => {
    e.preventDefault();
    const amountMinor = parseDecimalToMinorUnits(payAmountMajor);
    if (Number.isNaN(amountMinor) || amountMinor <= 0) {
      setLastActionError('Enter a valid payment amount.');
      return;
    }
    const res = await runAction(`pay-${inv.id}`, 'post_supplier_payment', {
      invoiceId: inv.id,
      fiscalPeriodId: payPeriodId || defaultOpenPeriodId,
      amountMinor,
      paymentMethod: payMethod,
      bankAccountCode: payBankCode,
      paymentReference: payReference,
    });
    if (res.ok) {
      setPayingInvoiceId(null);
    }
  };

  const prPreviewSubtotalMinor =
    (Number.parseInt(prQty, 10) || 0) * (parseDecimalToMinorUnits(prUnitPriceMajor) || 0);
  const prPreviewVatMinor = Math.round((prPreviewSubtotalMinor * 1500) / 10_000);
  const prPreviewTotalMinor = prPreviewSubtotalMinor + prPreviewVatMinor;

  const tabs: Array<{ id: P2PTab; label: string; count: number; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'requisitions', label: 'Requisitions (PR)', count: branchFilteredReqs.length, icon: ClipboardCheck },
    { id: 'orders', label: 'Purchase Orders (PO)', count: branchFilteredOrders.length, icon: ShoppingCart },
    { id: 'receipts', label: 'Goods Receipts (GRN)', count: branchFilteredGrns.length, icon: Truck },
    { id: 'invoices', label: 'Invoices & 3-Way Match', count: branchFilteredInvoices.length, icon: FileCheck2 },
    { id: 'suppliers', label: 'Suppliers', count: suppliers.length, icon: Building2 },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Procurement-to-Pay (P2P)
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            End-to-end controlled purchasing: Requisitions, SoD Approvals, Purchase Orders, Goods Receipts, Stock Movements, 3-Way Invoice Matching, GL Accruals, and Supplier Payments.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveModule('inventory')}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Package className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            Inventory Ledger
          </button>
          <button
            type="button"
            onClick={() => setActiveModule('finance')}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Landmark className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            General Ledger
          </button>
          <button
            type="button"
            onClick={() => setActiveModule('audit')}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <ScrollText className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            Audit Trail
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">Open Requisitions</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums dark:text-slate-100">
            {openPrCount}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            {purchaseRequisitions.filter((r) => r.status === 'submitted').length} awaiting SoD approval
          </p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">Active PO Commitments</p>
          <p className="mt-1.5 font-mono text-xl font-semibold text-slate-900 tabular-nums dark:text-slate-100">
            {formatMinorCurrency(activePoCommitmentMinor, currencyCode, locale)}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            {purchaseOrders.length} total POs · {purchaseOrders.filter((p) => p.status === 'closed').length} closed
          </p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">Goods Received (GRNI)</p>
          <p className="mt-1.5 font-mono text-xl font-semibold text-slate-900 tabular-nums dark:text-slate-100">
            {formatMinorCurrency(totalGrnValueMinor, currencyCode, locale)}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            {goodsReceipts.length} posted GRNs · {activeDataset.stockMovements.length} stock movements
          </p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">Open Payables / Settled</p>
          <p className="mt-1.5 font-mono text-xl font-semibold text-slate-900 tabular-nums dark:text-slate-100">
            {formatMinorCurrency(openPayablesMinor, currencyCode, locale)}
          </p>
          <p className="mt-1 text-[11px] text-emerald-700 dark:text-emerald-400">
            Paid: {formatMinorCurrency(totalPaidMinor, currencyCode, locale)} ({supplierPayments.length})
          </p>
        </div>
      </div>

      {/* End-to-End Traceability Pipeline Bar */}
      <div className="rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <button
            type="button"
            onClick={() => setActiveTab('requisitions')}
            className="flex items-center gap-1.5 rounded px-2 py-1 font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <span className="font-mono text-blue-700 dark:text-blue-400">1</span> Requisition ({purchaseRequisitions.length})
          </button>
          <ArrowRight className="h-3.5 w-3.5 text-slate-300 dark:text-slate-700" />
          <button
            type="button"
            onClick={() => setActiveTab('orders')}
            className="flex items-center gap-1.5 rounded px-2 py-1 font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <span className="font-mono text-blue-700 dark:text-blue-400">2</span> Purchase Order ({purchaseOrders.length})
          </button>
          <ArrowRight className="h-3.5 w-3.5 text-slate-300 dark:text-slate-700" />
          <button
            type="button"
            onClick={() => setActiveTab('receipts')}
            className="flex items-center gap-1.5 rounded px-2 py-1 font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <span className="font-mono text-blue-700 dark:text-blue-400">3</span> GRN &amp; Stock ({goodsReceipts.length})
          </button>
          <ArrowRight className="h-3.5 w-3.5 text-slate-300 dark:text-slate-700" />
          <button
            type="button"
            onClick={() => setActiveTab('invoices')}
            className="flex items-center gap-1.5 rounded px-2 py-1 font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <span className="font-mono text-blue-700 dark:text-blue-400">4</span> 3-Way Match Invoice ({supplierInvoices.length})
          </button>
          <ArrowRight className="h-3.5 w-3.5 text-slate-300 dark:text-slate-700" />
          <button
            type="button"
            onClick={() => setActiveModule('finance')}
            className="flex items-center gap-1.5 rounded px-2 py-1 font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <span className="font-mono text-blue-700 dark:text-blue-400">5</span> GL &amp; Payment ({supplierPayments.length})
          </button>
        </div>
      </div>

      {/* Inline Backend Rejection Callout (Zero-False-Completion Visibility) */}
      {lastActionError && (
        <div
          role="alert"
          data-testid="p2p-error-banner"
          className="flex items-start justify-between gap-3 rounded-lg border border-red-200 bg-red-50 p-3.5 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-200"
        >
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
            <div>
              <p className="font-semibold">Transaction Rejected by Backend Policy — No State Mutated</p>
              <p className="mt-0.5">{lastActionError}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setLastActionError(null)}
            className="rounded px-1.5 py-0.5 text-[11px] font-medium hover:bg-red-100 dark:hover:bg-red-900/40"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-slate-200 dark:border-slate-800" role="tablist">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`p2p-tab-${tab.id}`}
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 border-b-2 px-3.5 py-2.5 text-xs font-medium transition-colors ${
                active
                  ? 'border-blue-700 text-blue-700 dark:border-blue-400 dark:text-blue-400'
                  : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* =================================================================== */}
      {/* TAB 1: PURCHASE REQUISITIONS                                        */}
      {/* =================================================================== */}
      {activeTab === 'requisitions' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Purchase Requisitions &amp; Approval Gate
              </h2>
              <p className="text-xs text-slate-500">
                Server-validated state machine (draft -&gt; submitted -&gt; approved -&gt; converted) with unconditional Separation of Duties and monetary approval caps.
              </p>
            </div>
            <button
              type="button"
              data-testid="btn-toggle-new-pr"
              onClick={() => setShowNewPr((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-800"
            >
              <Plus className="h-3.5 w-3.5" />
              {showNewPr ? 'Close Form' : 'New Purchase Requisition'}
            </button>
          </div>

          {showNewPr && (
            <form
              onSubmit={handleCreateRequisition}
              data-testid="form-create-pr"
              className="rounded-lg border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
            >
              <h3 className="text-xs font-semibold tracking-wider text-slate-700 uppercase dark:text-slate-300">
                Create Purchase Requisition
              </h3>
              <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <div className="sm:col-span-2">
                  <label htmlFor="pr-title" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Requisition Title
                  </label>
                  <input
                    id="pr-title"
                    type="text"
                    required
                    value={prTitle}
                    onChange={(e) => setPrTitle(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label htmlFor="pr-supplier" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Supplier
                  </label>
                  <select
                    id="pr-supplier"
                    value={effectiveSupplierId}
                    onChange={(e) => setPrSupplierId(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                  >
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.code} — {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="pr-branch" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Destination Branch
                  </label>
                  <select
                    id="pr-branch"
                    value={effectiveBranchId}
                    onChange={(e) => setPrBranchId(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                  >
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.code} — {b.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="pr-dept" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Requesting Department
                  </label>
                  <select
                    id="pr-dept"
                    value={effectiveDeptId}
                    onChange={(e) => setPrDeptId(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                  >
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.code} — {d.name} ({d.costCenterCode})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="pr-just" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Business Justification
                  </label>
                  <input
                    id="pr-just"
                    type="text"
                    required
                    value={prJustification}
                    onChange={(e) => setPrJustification(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="mt-4 rounded-md border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                <p className="text-[11px] font-semibold text-slate-600 uppercase dark:text-slate-400">
                  Line Item Specification
                </p>
                <div className="mt-2 grid gap-2.5 sm:grid-cols-6">
                  <div>
                    <label htmlFor="pr-sku" className="block text-[11px] text-slate-500">SKU Code</label>
                    <input
                      id="pr-sku"
                      type="text"
                      required
                      value={prSku}
                      onChange={(e) => setPrSku(e.target.value)}
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="pr-desc" className="block text-[11px] text-slate-500">Description</label>
                    <input
                      id="pr-desc"
                      type="text"
                      required
                      value={prDesc}
                      onChange={(e) => setPrDesc(e.target.value)}
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label htmlFor="pr-uom" className="block text-[11px] text-slate-500">Unit</label>
                    <input
                      id="pr-uom"
                      type="text"
                      required
                      value={prUom}
                      onChange={(e) => setPrUom(e.target.value)}
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label htmlFor="pr-qty" className="block text-[11px] text-slate-500">Quantity</label>
                    <input
                      id="pr-qty"
                      type="number"
                      min={1}
                      required
                      value={prQty}
                      onChange={(e) => setPrQty(e.target.value)}
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label htmlFor="pr-price" className="block text-[11px] text-slate-500">
                      Unit Price ({currencyCode})
                    </label>
                    <input
                      id="pr-price"
                      type="text"
                      required
                      value={prUnitPriceMajor}
                      onChange={(e) => setPrUnitPriceMajor(e.target.value)}
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2.5 text-xs dark:border-slate-800">
                  <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={prSubmitNow}
                      onChange={(e) => setPrSubmitNow(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    Submit immediately for workflow approval
                  </label>
                  <div className="flex items-center gap-4 font-mono text-xs tabular-nums">
                    <span className="text-slate-500">
                      Subtotal: {formatMinorCurrency(prPreviewSubtotalMinor, currencyCode, locale)}
                    </span>
                    <span className="text-slate-500">
                      VAT (15%): {formatMinorCurrency(prPreviewVatMinor, currencyCode, locale)}
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      Total: {formatMinorCurrency(prPreviewTotalMinor, currencyCode, locale)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="mt-4 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewPr(false)}
                  className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  data-testid="btn-submit-new-pr"
                  disabled={busyKey === 'create_requisition' || !effectiveSupplierId}
                  className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {busyKey === 'create_requisition'
                    ? 'Submitting...'
                    : prSubmitNow
                    ? 'Create & Submit Requisition'
                    : 'Save Draft Requisition'}
                </button>
              </div>
            </form>
          )}

          {/* Requisitions List */}
          <div className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950/60">
                    <th className="px-4 py-2.5 font-semibold">Requisition</th>
                    <th className="px-4 py-2.5 font-semibold">Supplier &amp; Branch</th>
                    <th className="px-4 py-2.5 font-semibold">Requester</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Total ({currencyCode})</th>
                    <th className="px-4 py-2.5 font-semibold">Status</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {branchFilteredReqs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                        No purchase requisitions in the selected branch scope.
                      </td>
                    </tr>
                  ) : (
                    branchFilteredReqs.map((pr) => {
                      const branch = branches.find((b) => b.id === pr.branchId);
                      const isSelf = pr.requesterId === activeUser.uid;
                      return (
                        <tr key={pr.id} data-testid={`pr-row-${pr.requisitionNumber}`} className="align-top">
                          <td className="px-4 py-3">
                            <p className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                              {pr.requisitionNumber}
                            </p>
                            <p className="mt-0.5 font-medium text-slate-800 dark:text-slate-200">{pr.title}</p>
                            <p className="mt-0.5 text-[11px] text-slate-500">
                              {pr.lines.map((l) => `${l.skuCode} × ${l.quantity} ${l.unitOfMeasure}`).join(' · ')}
                            </p>
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-medium text-slate-800 dark:text-slate-200">{pr.supplierName}</p>
                            <p className="text-[11px] text-slate-500">
                              {branch?.code ?? pr.branchId} · CC {pr.costCenterCode}
                            </p>
                          </td>
                          <td className="px-4 py-3">
                            <p className="text-slate-800 dark:text-slate-200">{pr.requesterName}</p>
                            <p className="text-[11px] text-slate-500">
                              {formatErpDate(pr.createdAt, calendarMode, locale)}
                            </p>
                            {pr.approvedByName && (
                              <p className="mt-0.5 text-[11px] text-emerald-700 dark:text-emerald-400">
                                Approved by {pr.approvedByName}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">
                            <p className="font-semibold text-slate-900 dark:text-slate-100">
                              {formatMinorCurrency(pr.totalMinor, pr.currencyCode, locale)}
                            </p>
                            <p className="text-[10px] text-slate-500">
                              incl. {formatMinorCurrency(pr.vatMinor, pr.currencyCode, locale)} VAT
                            </p>
                          </td>
                          <td className="px-4 py-3">
                            <span
                              data-testid={`pr-status-${pr.requisitionNumber}`}
                              className={`inline-block rounded border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${statusBadgeClass(
                                pr.status
                              )}`}
                            >
                              {pr.status}
                            </span>
                            {pr.decisionReason && (
                              <p className="mt-1 max-w-[160px] text-[10px] text-slate-500">{pr.decisionReason}</p>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="flex flex-wrap justify-end gap-1.5">
                              {pr.status === 'draft' && (
                                <button
                                  type="button"
                                  disabled={busyKey === `submit-${pr.id}`}
                                  onClick={() =>
                                    void runAction(`submit-${pr.id}`, 'submit_requisition', {
                                      requisitionId: pr.id,
                                    })
                                  }
                                  className="rounded bg-blue-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-800 disabled:opacity-50"
                                >
                                  Submit
                                </button>
                              )}
                              {pr.status === 'submitted' && (
                                <>
                                  <button
                                    type="button"
                                    data-testid={`btn-approve-pr-${pr.requisitionNumber}`}
                                    disabled={busyKey === `approve-${pr.id}`}
                                    onClick={() =>
                                      void runAction(`approve-${pr.id}`, 'approve_requisition', {
                                        requisitionId: pr.id,
                                        reason: 'Verified budget & operational need.',
                                      })
                                    }
                                    title={
                                      isSelf
                                        ? 'Separation of Duties prevents self-approval (click to verify server block)'
                                        : 'Approve requisition'
                                    }
                                    className={`rounded px-2.5 py-1 text-[11px] font-medium text-white disabled:opacity-50 ${
                                      isSelf
                                        ? 'bg-slate-600 hover:bg-slate-700'
                                        : 'bg-emerald-700 hover:bg-emerald-800'
                                    }`}
                                  >
                                    {isSelf ? 'Approve (SoD Guard)' : 'Approve PR'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRejectingPrId(rejectingPrId === pr.id ? null : pr.id);
                                      setRejectReason('');
                                    }}
                                    className="rounded border border-red-200 px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 dark:border-red-900/60 dark:text-red-400"
                                  >
                                    Reject
                                  </button>
                                </>
                              )}
                              {pr.status === 'approved' && (
                                <button
                                  type="button"
                                  data-testid={`btn-issue-po-${pr.requisitionNumber}`}
                                  disabled={busyKey === `po-${pr.id}`}
                                  onClick={async () => {
                                    const res = await runAction(`po-${pr.id}`, 'issue_purchase_order', {
                                      requisitionId: pr.id,
                                      expectedDeliveryDate: '2026-12-10',
                                    });
                                    if (res.ok) setActiveTab('orders');
                                  }}
                                  className="inline-flex items-center gap-1 rounded bg-blue-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-800 disabled:opacity-50"
                                >
                                  <ShoppingCart className="h-3 w-3" />
                                  Issue PO
                                </button>
                              )}
                              {pr.status === 'converted' && pr.convertedPoId && (
                                <button
                                  type="button"
                                  onClick={() => setActiveTab('orders')}
                                  className="rounded border border-slate-200 px-2 py-1 font-mono text-[11px] text-blue-700 hover:bg-slate-50 dark:border-slate-700 dark:text-blue-400"
                                >
                                  View PO -&gt;
                                </button>
                              )}
                            </div>

                            {rejectingPrId === pr.id && (
                              <div className="mt-2 flex items-center justify-end gap-1.5">
                                <input
                                  type="text"
                                  placeholder="Rejection reason..."
                                  value={rejectReason}
                                  onChange={(e) => setRejectReason(e.target.value)}
                                  className="w-44 rounded border border-slate-300 px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-950"
                                />
                                <button
                                  type="button"
                                  disabled={busyKey === `reject-${pr.id}`}
                                  onClick={async () => {
                                    const res = await runAction(`reject-${pr.id}`, 'reject_requisition', {
                                      requisitionId: pr.id,
                                      reason: rejectReason || 'Rejected during review.',
                                    });
                                    if (res.ok) setRejectingPrId(null);
                                  }}
                                  className="rounded bg-red-700 px-2 py-1 text-[11px] font-medium text-white hover:bg-red-800"
                                >
                                  Confirm
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 2: PURCHASE ORDERS                                              */}
      {/* =================================================================== */}
      {activeTab === 'orders' && (
        <div className="space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Purchase Orders &amp; Fulfillment Progress
            </h2>
            <p className="text-xs text-slate-500">
              Issued strictly from approved requisitions. Automatically tracks cumulative Goods Receipts, invoiced quantities, and transitions to closed once fully received and paid.
            </p>
          </div>

          <div className="space-y-3">
            {branchFilteredOrders.length === 0 ? (
              <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900">
                No purchase orders found. Approve a requisition and click &ldquo;Issue PO&rdquo; to generate one.
              </div>
            ) : (
              branchFilteredOrders.map((po) => {
                const branch = branches.find((b) => b.id === po.branchId);
                const orderedTotal = po.lines.reduce((s, l) => s + l.quantity, 0);
                const receivedTotal = po.lines.reduce((s, l) => s + l.receivedQty, 0);
                const invoicedTotal = po.lines.reduce((s, l) => s + l.invoicedQty, 0);
                const canReceive = po.status === 'issued' || po.status === 'partially_received';
                const canInvoice = po.status !== 'cancelled' && po.status !== 'closed';
                return (
                  <div
                    key={po.id}
                    data-testid={`po-card-${po.poNumber}`}
                    className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3 dark:border-slate-800">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {po.poNumber}
                          </span>
                          <span
                            data-testid={`po-status-${po.poNumber}`}
                            className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${statusBadgeClass(
                              po.status
                            )}`}
                          >
                            {po.status.replace('_', ' ')}
                          </span>
                          <span className="font-mono text-[11px] text-slate-500">
                            From {po.requisitionNumber}
                          </span>
                        </div>
                        <p className="mt-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                          {po.supplierName} · {branch?.name ?? po.branchId} (CC {po.costCenterCode})
                        </p>
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          Issued by {po.issuedByName} on {formatErpDate(po.issuedAt, calendarMode, locale)} · Expected {po.expectedDeliveryDate}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="font-mono text-base font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                          {formatMinorCurrency(po.totalMinor, po.currencyCode, locale)}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Received {receivedTotal}/{orderedTotal} · Invoiced {invoicedTotal}/{orderedTotal}
                        </p>
                        <div className="mt-2 flex flex-wrap justify-end gap-1.5">
                          {canReceive && (
                            <button
                              type="button"
                              data-testid={`btn-receive-po-${po.poNumber}`}
                              onClick={() => openGrnTabForPo(po)}
                              className="inline-flex items-center gap-1 rounded bg-blue-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-800"
                            >
                              <Truck className="h-3 w-3" />
                              Record Goods Receipt
                            </button>
                          )}
                          {canInvoice && (
                            <button
                              type="button"
                              data-testid={`btn-invoice-po-${po.poNumber}`}
                              onClick={() => openInvoiceTabForPo(po)}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                            >
                              <FileCheck2 className="h-3 w-3" />
                              Create Supplier Invoice
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="text-[11px] text-slate-500">
                            <th className="py-1 pr-3 font-medium">SKU</th>
                            <th className="py-1 pr-3 font-medium">Item</th>
                            <th className="py-1 pr-3 text-right font-medium">Ordered</th>
                            <th className="py-1 pr-3 text-right font-medium">Received</th>
                            <th className="py-1 pr-3 text-right font-medium">Invoiced</th>
                            <th className="py-1 pr-3 text-right font-medium">Unit Price</th>
                            <th className="py-1 text-right font-medium">Line Total</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {po.lines.map((l) => (
                            <tr key={l.lineId}>
                              <td className="py-1.5 pr-3 font-mono font-medium">{l.skuCode}</td>
                              <td className="py-1.5 pr-3 text-slate-700 dark:text-slate-300">{l.description}</td>
                              <td className="py-1.5 pr-3 text-right font-mono tabular-nums">
                                {l.quantity} {l.unitOfMeasure}
                              </td>
                              <td className="py-1.5 pr-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                                {l.receivedQty}
                              </td>
                              <td className="py-1.5 pr-3 text-right font-mono tabular-nums text-blue-700 dark:text-blue-400">
                                {l.invoicedQty}
                              </td>
                              <td className="py-1.5 pr-3 text-right font-mono tabular-nums">
                                {formatMinorCurrency(l.unitPriceMinor, po.currencyCode, locale)}
                              </td>
                              <td className="py-1.5 text-right font-mono font-medium tabular-nums">
                                {formatMinorCurrency(l.lineTotalMinor, po.currencyCode, locale)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 3: GOODS RECEIPTS (GRN)                                         */}
      {/* =================================================================== */}
      {activeTab === 'receipts' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <Truck className="h-4 w-4 text-blue-700 dark:text-blue-400" />
              <h2>Post Goods Receipt Note (GRN)</h2>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Atomically records physical receipt, increments warehouse stock via weighted-average costing, appends immutable stock movements, and posts balanced GRNI accrual (DR 1210 / CR 2020).
            </p>

            {receivableOrders.length === 0 ? (
              <p className="mt-4 rounded-md border border-slate-200 bg-slate-50 p-4 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-950">
                All issued Purchase Orders have been fully received. Issue a new PO to record a Goods Receipt.
              </p>
            ) : (
              <form onSubmit={handlePostGrn} data-testid="form-post-grn" className="mt-4 space-y-3">
                <div>
                  <label htmlFor="grn-po" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Open Purchase Order
                  </label>
                  <select
                    id="grn-po"
                    value={selectedGrnPo?.id ?? ''}
                    onChange={(e) => {
                      const nextPo = receivableOrders.find((p) => p.id === e.target.value);
                      setGrnPoId(e.target.value);
                      if (nextPo) {
                        const nextMap: Record<string, string> = {};
                        for (const l of nextPo.lines) {
                          nextMap[`${nextPo.id}:${l.lineId}`] = String(Math.max(0, l.quantity - l.receivedQty));
                        }
                        setGrnQtyMap(nextMap);
                      }
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                  >
                    {receivableOrders.map((po) => {
                      const br = branches.find((b) => b.id === po.branchId);
                      return (
                        <option key={po.id} value={po.id}>
                          {po.poNumber} — {po.supplierName} ({br?.code ?? po.branchId})
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="grn-wh" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Receiving Warehouse
                    </label>
                    <input
                      id="grn-wh"
                      type="text"
                      required
                      value={grnWarehouse}
                      onChange={(e) => setGrnWarehouse(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label htmlFor="grn-dn" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Delivery Note Ref
                    </label>
                    <input
                      id="grn-dn"
                      type="text"
                      required
                      value={grnDeliveryNote}
                      onChange={(e) => setGrnDeliveryNote(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="grn-period" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Accounting Fiscal Period
                  </label>
                  <select
                    id="grn-period"
                    value={grnPeriodId || defaultOpenPeriodId}
                    onChange={(e) => setGrnPeriodId(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                  >
                    {fiscalPeriods.map((fp) => (
                      <option key={fp.id} value={fp.id}>
                        {fp.code} — {fp.name} ({fp.status.toUpperCase()})
                      </option>
                    ))}
                  </select>
                </div>

                {selectedGrnPo && (
                  <div className="rounded-md border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                    <p className="text-[11px] font-semibold text-slate-600 uppercase dark:text-slate-400">
                      Quantities to Receive (Partial or Full)
                    </p>
                    <div className="mt-2 space-y-2">
                      {selectedGrnPo.lines.map((l) => {
                        const remaining = Math.max(0, l.quantity - l.receivedQty);
                        return (
                          <div key={l.lineId} className="flex items-center justify-between gap-2 text-xs">
                            <div className="min-w-0">
                              <p className="truncate font-medium text-slate-800 dark:text-slate-200">
                                <span className="font-mono">{l.skuCode}</span> — {l.description}
                              </p>
                              <p className="text-[10px] text-slate-500">
                                Ordered {l.quantity} · Already Received {l.receivedQty} · Remaining {remaining}
                              </p>
                            </div>
                            <input
                              type="number"
                              min={0}
                              max={remaining}
                              aria-label={`Received quantity for ${l.skuCode}`}
                              value={grnQtyMap[`${selectedGrnPo.id}:${l.lineId}`] ?? String(remaining)}
                              onChange={(e) =>
                                setGrnQtyMap((prev) => ({
                                  ...prev,
                                  [`${selectedGrnPo.id}:${l.lineId}`]: e.target.value,
                                }))
                              }
                              className="w-20 rounded border border-slate-300 bg-white px-2 py-1 text-right font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  data-testid="btn-post-grn"
                  disabled={!selectedGrnPo || busyKey === `grn-${selectedGrnPo?.id}`}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {busyKey === `grn-${selectedGrnPo?.id}`
                    ? 'Posting Receipt & Inventory...'
                    : 'Post Goods Receipt, Stock Movement & GRNI Accrual'}
                </button>
              </form>
            )}
          </section>

          <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Posted Goods Receipt Ledger ({branchFilteredGrns.length})
            </h2>
            <div className="mt-3 space-y-3">
              {branchFilteredGrns.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500">No posted goods receipts yet.</p>
              ) : (
                branchFilteredGrns.map((grn) => (
                  <div
                    key={grn.id}
                    data-testid={`grn-row-${grn.grnNumber}`}
                    className="rounded-md border border-slate-200 p-3.5 text-xs dark:border-slate-800"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {grn.grnNumber}
                        </span>
                        <span className="ml-2 font-mono text-[11px] text-slate-500">
                          PO: {grn.poNumber} · DN: {grn.deliveryNoteRef}
                        </span>
                        <p className="mt-0.5 text-slate-700 dark:text-slate-300">
                          {grn.warehouseName} · {grn.supplierName}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="font-mono font-semibold tabular-nums">
                          {formatMinorCurrency(grn.totalReceivedMinor, currencyCode, locale)}
                        </p>
                        <p className="text-[10px] text-slate-500">
                          By {grn.receivedByName} · {formatErpDate(grn.createdAt, calendarMode, locale)}
                        </p>
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2 text-[11px] dark:border-slate-800">
                      <span className="text-slate-500">
                        {grn.lines.map((l) => `${l.skuCode}: +${l.receivedQty}`).join(' · ')}
                      </span>
                      <button
                        type="button"
                        onClick={() => setActiveModule('inventory')}
                        className="ml-auto inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-medium text-emerald-800 hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                      >
                        <Package className="h-3 w-3" />
                        {grn.stockMovementIds.length} Stock Movement(s)
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveModule('finance')}
                        className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono text-[10px] font-medium text-blue-800 hover:bg-blue-100 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300"
                      >
                        <FileSpreadsheet className="h-3 w-3" />
                        {grn.journalEntryNumber}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 4: SUPPLIER INVOICES, 3-WAY MATCH & PAYMENTS                    */}
      {/* =================================================================== */}
      {activeTab === 'invoices' && (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Register Supplier Invoice Form */}
          <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <FileCheck2 className="h-4 w-4 text-blue-700 dark:text-blue-400" />
              <h2>Register Supplier Invoice &amp; 3-Way Match</h2>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Validates billed quantity (&le; received GRN qty) and unit price (within &plusmn;0.50% of PO price). Variances place the invoice on <span className="font-mono">variance_hold</span> and block approval/posting.
            </p>

            {invoiceableOrders.length === 0 ? (
              <p className="mt-4 rounded-md border border-slate-200 bg-slate-50 p-4 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-950">
                No active Purchase Orders available to invoice.
              </p>
            ) : (
              <form onSubmit={handleCreateInvoice} data-testid="form-create-invoice" className="mt-4 space-y-3">
                <div>
                  <label htmlFor="inv-po" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Purchase Order
                  </label>
                  <select
                    id="inv-po"
                    value={selectedInvPo?.id ?? ''}
                    onChange={(e) => {
                      const nextPo = invoiceableOrders.find((p) => p.id === e.target.value);
                      setInvPoId(e.target.value);
                      if (nextPo) {
                        const edits: Record<string, { billedQty: string; unitPriceMajor: string }> = {};
                        for (const l of nextPo.lines) {
                          edits[`${nextPo.id}:${l.lineId}`] = {
                            billedQty: String(Math.max(1, l.receivedQty > 0 ? l.receivedQty - l.invoicedQty : l.quantity)),
                            unitPriceMajor: (l.unitPriceMinor / 100).toFixed(2),
                          };
                        }
                        setInvLineEdits(edits);
                      }
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                  >
                    {invoiceableOrders.map((po) => (
                      <option key={po.id} value={po.id}>
                        {po.poNumber} — {po.supplierName} ({po.status})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="inv-ref" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Supplier Invoice Ref
                    </label>
                    <input
                      id="inv-ref"
                      type="text"
                      required
                      value={invSupplierRef}
                      onChange={(e) => setInvSupplierRef(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label htmlFor="inv-period" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Fiscal Period
                    </label>
                    <select
                      id="inv-period"
                      value={invPeriodId || defaultOpenPeriodId}
                      onChange={(e) => setInvPeriodId(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                    >
                      {fiscalPeriods.map((fp) => (
                        <option key={fp.id} value={fp.id}>
                          {fp.code} ({fp.status.toUpperCase()})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {selectedInvPo && (
                  <div className="rounded-md border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                    <p className="text-[11px] font-semibold text-slate-600 uppercase dark:text-slate-400">
                      Billed Lines (Compare vs PO &amp; GRN)
                    </p>
                    <div className="mt-2 space-y-2.5">
                      {selectedInvPo.lines.map((l) => {
                        const lineKey = `${selectedInvPo.id}:${l.lineId}`;
                        const edit = invLineEdits[lineKey] ?? {
                          billedQty: String(Math.max(1, l.receivedQty > 0 ? l.receivedQty - l.invoicedQty : l.quantity)),
                          unitPriceMajor: (l.unitPriceMinor / 100).toFixed(2),
                        };
                        return (
                          <div key={lineKey} className="space-y-1 border-b border-slate-200/70 pb-2 last:border-b-0 last:pb-0 dark:border-slate-800">
                            <p className="text-xs font-medium text-slate-800 dark:text-slate-200">
                              <span className="font-mono">{l.skuCode}</span> — {l.description}
                            </p>
                            <p className="font-mono text-[10px] text-slate-500">
                              PO Qty: {l.quantity} · GRN Received: {l.receivedQty} · PO Price: {(l.unitPriceMinor / 100).toFixed(2)} {selectedInvPo.currencyCode}
                            </p>
                            <div className="grid grid-cols-2 gap-2">
                              <div>
                                <label className="block text-[10px] text-slate-500">Billed Qty</label>
                                <input
                                  type="number"
                                  min={1}
                                  data-testid={`inv-qty-${l.skuCode}`}
                                  value={edit.billedQty}
                                  onChange={(e) =>
                                    setInvLineEdits((prev) => ({
                                      ...prev,
                                      [lineKey]: { ...edit, billedQty: e.target.value },
                                    }))
                                  }
                                  className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] text-slate-500">
                                  Billed Unit Price ({selectedInvPo.currencyCode})
                                </label>
                                <input
                                  type="text"
                                  data-testid={`inv-price-${l.skuCode}`}
                                  value={edit.unitPriceMajor}
                                  onChange={(e) =>
                                    setInvLineEdits((prev) => ({
                                      ...prev,
                                      [lineKey]: { ...edit, unitPriceMajor: e.target.value },
                                    }))
                                  }
                                  className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                                />
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  data-testid="btn-create-invoice"
                  disabled={!selectedInvPo || busyKey === `inv-create-${selectedInvPo?.id}`}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  <FileCheck2 className="h-3.5 w-3.5" />
                  {busyKey === `inv-create-${selectedInvPo?.id}`
                    ? 'Running 3-Way Match...'
                    : 'Register Invoice & Run 3-Way Match'}
                </button>
              </form>
            )}
          </section>

          {/* Supplier Invoices & 3-Way Match Workbench */}
          <section className="space-y-4 lg:col-span-7">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Supplier Invoices, 3-Way Match Diagnostics &amp; Settlement ({branchFilteredInvoices.length})
            </h2>

            {branchFilteredInvoices.length === 0 ? (
              <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900">
                No supplier invoices registered yet. Select a received PO on the left to create and 3-way match an invoice.
              </div>
            ) : (
              branchFilteredInvoices.map((inv) => {
                const remainingMinor = Math.max(0, inv.totalMinor - inv.paidMinor);
                const isSelfInvoice = inv.createdBy === activeUser.uid;
                const linkedPayments = supplierPayments.filter((p) => p.supplierInvoiceId === inv.id);

                return (
                  <div
                    key={inv.id}
                    data-testid={`invoice-card-${inv.invoiceNumber}`}
                    className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3 dark:border-slate-800">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {inv.invoiceNumber}
                          </span>
                          <span
                            data-testid={`invoice-status-${inv.invoiceNumber}`}
                            className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${statusBadgeClass(
                              inv.status
                            )}`}
                          >
                            {inv.status.replace('_', ' ')}
                          </span>
                          <span className="font-mono text-[11px] text-slate-500">
                            Ref: {inv.supplierInvoiceRef} · PO: {inv.poNumber}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-slate-700 dark:text-slate-300">
                          {inv.supplierName} · Created by {inv.createdByName}
                          {inv.approvedByName ? ` · Approved by ${inv.approvedByName}` : ''}
                        </p>
                      </div>
                      <div className="text-right font-mono tabular-nums">
                        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {formatMinorCurrency(inv.totalMinor, inv.currencyCode, locale)}
                        </p>
                        <p className="text-[10px] text-slate-500">
                          Sub {formatMinorCurrency(inv.subtotalMinor, inv.currencyCode, locale)} + VAT{' '}
                          {formatMinorCurrency(inv.vatMinor, inv.currencyCode, locale)}
                        </p>
                        {inv.paidMinor > 0 && (
                          <p className="text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                            Paid {formatMinorCurrency(inv.paidMinor, inv.currencyCode, locale)} · Rem{' '}
                            {formatMinorCurrency(remainingMinor, inv.currencyCode, locale)}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* 3-Way Match Diagnostic Table */}
                    <div className="mt-3 rounded-md border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-slate-700 uppercase dark:text-slate-300">
                          3-Way Match Result (PO vs GRN vs Invoice)
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 font-mono font-semibold ${
                            inv.threeWayMatch.matched
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {inv.threeWayMatch.matched ? (
                            <>
                              <CheckCircle2 className="h-3.5 w-3.5" /> MATCHED
                            </>
                          ) : (
                            <>
                              <AlertTriangle className="h-3.5 w-3.5" /> VARIANCE HOLD
                            </>
                          )}
                        </span>
                      </div>

                      <div className="mt-2 overflow-x-auto">
                        <table className="w-full text-left text-[11px]">
                          <thead>
                            <tr className="text-slate-500">
                              <th className="py-1 pr-2 font-medium">SKU</th>
                              <th className="py-1 pr-2 text-right font-medium">PO Qty</th>
                              <th className="py-1 pr-2 text-right font-medium">GRN Qty</th>
                              <th className="py-1 pr-2 text-right font-medium">Billed Qty</th>
                              <th className="py-1 pr-2 text-right font-medium">PO Price</th>
                              <th className="py-1 pr-2 text-right font-medium">Billed Price</th>
                              <th className="py-1 text-right font-medium">Check</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200/70 font-mono tabular-nums dark:divide-slate-800">
                            {inv.threeWayMatch.lineDiagnostics.map((d) => (
                              <tr key={d.lineId}>
                                <td className="py-1 pr-2 font-semibold">{d.skuCode}</td>
                                <td className="py-1 pr-2 text-right">{d.poOrderedQty}</td>
                                <td className="py-1 pr-2 text-right">{d.grnReceivedQty}</td>
                                <td className="py-1 pr-2 text-right">{d.invoicedQty}</td>
                                <td className="py-1 pr-2 text-right">{(d.poUnitPriceMinor / 100).toFixed(2)}</td>
                                <td className="py-1 pr-2 text-right">{(d.invoicedUnitPriceMinor / 100).toFixed(2)}</td>
                                <td className="py-1 text-right">
                                  {d.status === 'matched' ? (
                                    <span className="text-emerald-700 dark:text-emerald-400">OK</span>
                                  ) : (
                                    <span className="text-red-700 dark:text-red-400">
                                      {d.status === 'unreceived'
                                        ? 'UNRECEIVED'
                                        : d.status === 'qty_variance'
                                        ? `+${d.qtyVariance} qty`
                                        : `${d.priceVarianceBps}bps`}
                                    </span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      {inv.threeWayMatch.reasons.length > 0 && (
                        <ul className="mt-2 space-y-0.5 text-[11px] text-amber-800 dark:text-amber-300">
                          {inv.threeWayMatch.reasons.map((reason, i) => (
                            <li key={i} className="flex items-start gap-1.5">
                              <XCircle className="mt-0.5 h-3 w-3 shrink-0" />
                              <span>{reason}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    {/* Inline Rematch Editor for Variance Hold */}
                    {rematchInvoiceId === inv.id && inv.status === 'variance_hold' && (
                      <div className="mt-3 rounded-md border border-blue-200 bg-blue-50/50 p-3 dark:border-blue-900/60 dark:bg-blue-950/30">
                        <p className="text-xs font-semibold text-blue-900 dark:text-blue-200">
                          Correct Invoice Lines &amp; Re-Run 3-Way Match
                        </p>
                        <div className="mt-2 space-y-2">
                          {inv.lines.map((l) => {
                            const edit = rematchLines[l.lineId] ?? {
                              billedQty: String(l.billedQty),
                              unitPriceMajor: (l.unitPriceMinor / 100).toFixed(2),
                            };
                            return (
                              <div key={l.lineId} className="grid grid-cols-3 items-center gap-2 text-xs">
                                <span className="font-mono font-medium">{l.skuCode}</span>
                                <input
                                  type="number"
                                  min={1}
                                  aria-label={`Rematch qty ${l.skuCode}`}
                                  value={edit.billedQty}
                                  onChange={(e) =>
                                    setRematchLines((prev) => ({
                                      ...prev,
                                      [l.lineId]: { ...edit, billedQty: e.target.value },
                                    }))
                                  }
                                  className="rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                                />
                                <input
                                  type="text"
                                  aria-label={`Rematch price ${l.skuCode}`}
                                  value={edit.unitPriceMajor}
                                  onChange={(e) =>
                                    setRematchLines((prev) => ({
                                      ...prev,
                                      [l.lineId]: { ...edit, unitPriceMajor: e.target.value },
                                    }))
                                  }
                                  className="rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                                />
                              </div>
                            );
                          })}
                        </div>
                        <div className="mt-2.5 flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setRematchInvoiceId(null)}
                            className="rounded border border-slate-300 px-2.5 py-1 text-[11px]"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            data-testid={`btn-confirm-rematch-${inv.invoiceNumber}`}
                            disabled={busyKey === `inv-rematch-${inv.id}`}
                            onClick={() => void handleSubmitRematch(inv)}
                            className="inline-flex items-center gap-1 rounded bg-blue-700 px-3 py-1 text-[11px] font-medium text-white hover:bg-blue-800"
                          >
                            <RefreshCw className="h-3 w-3" />
                            Save &amp; Re-Match
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Inline Payment Execution Form */}
                    {payingInvoiceId === inv.id && inv.status === 'posted' && (
                      <form
                        onSubmit={(e) => void handleSubmitPayment(e, inv)}
                        data-testid={`form-pay-${inv.invoiceNumber}`}
                        className="mt-3 rounded-md border border-emerald-200 bg-emerald-50/50 p-3 dark:border-emerald-900/60 dark:bg-emerald-950/30"
                      >
                        <p className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                          Execute Supplier Payment (DR 2010 AP / CR {payBankCode} Bank)
                        </p>
                        <div className="mt-2 grid gap-2.5 sm:grid-cols-2">
                          <div>
                            <label className="block text-[11px] text-slate-600 dark:text-slate-400">
                              Payment Amount ({inv.currencyCode})
                            </label>
                            <input
                              type="text"
                              required
                              value={payAmountMajor}
                              onChange={(e) => setPayAmountMajor(e.target.value)}
                              className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-600 dark:text-slate-400">
                              Payment Method
                            </label>
                            <select
                              value={payMethod}
                              onChange={(e) =>
                                setPayMethod(e.target.value as SupplierPayment['paymentMethod'])
                              }
                              className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900"
                            >
                              <option value="bank_transfer_rtgs">Bank Transfer (RTGS)</option>
                              <option value="cheque">Corporate Cheque</option>
                              <option value="letter_of_credit">Letter of Credit (LC)</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-600 dark:text-slate-400">
                              Payment Reference
                            </label>
                            <input
                              type="text"
                              required
                              value={payReference}
                              onChange={(e) => setPayReference(e.target.value)}
                              className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-600 dark:text-slate-400">
                              Fiscal Period
                            </label>
                            <select
                              value={payPeriodId || defaultOpenPeriodId}
                              onChange={(e) => setPayPeriodId(e.target.value)}
                              className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900"
                            >
                              {fiscalPeriods.map((fp) => (
                                <option key={fp.id} value={fp.id}>
                                  {fp.code} ({fp.status.toUpperCase()})
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                        <div className="mt-2.5 flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setPayingInvoiceId(null)}
                            className="rounded border border-slate-300 px-2.5 py-1 text-[11px]"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            data-testid={`btn-confirm-pay-${inv.invoiceNumber}`}
                            disabled={busyKey === `pay-${inv.id}`}
                            className="inline-flex items-center gap-1 rounded bg-emerald-700 px-3 py-1 text-[11px] font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                          >
                            <CreditCard className="h-3 w-3" />
                            Post Payment &amp; Settle
                          </button>
                        </div>
                      </form>
                    )}

                    {/* Action Bar & Accounting References */}
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 dark:border-slate-800">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {inv.journalEntryNumber && (
                          <button
                            type="button"
                            onClick={() => setActiveModule('finance')}
                            className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono text-[10px] font-medium text-blue-800 hover:bg-blue-100 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300"
                          >
                            <FileSpreadsheet className="h-3 w-3" />
                            AP Journal: {inv.journalEntryNumber}
                          </button>
                        )}
                        {linkedPayments.map((pay) => (
                          <button
                            key={pay.id}
                            type="button"
                            onClick={() => setActiveModule('finance')}
                            className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-medium text-emerald-800 hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                          >
                            <CreditCard className="h-3 w-3" />
                            {pay.paymentNumber} ({pay.journalEntryNumber})
                          </button>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {inv.status === 'variance_hold' && (
                          <>
                            <button
                              type="button"
                              data-testid={`btn-rematch-${inv.invoiceNumber}`}
                              onClick={() => openRematchEditor(inv)}
                              className="inline-flex items-center gap-1 rounded bg-blue-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-800"
                            >
                              <RefreshCw className="h-3 w-3" />
                              Resolve &amp; Re-Match
                            </button>
                            <button
                              type="button"
                              data-testid={`btn-approve-held-${inv.invoiceNumber}`}
                              onClick={() =>
                                void runAction(`inv-approve-${inv.id}`, 'approve_supplier_invoice', {
                                  invoiceId: inv.id,
                                })
                              }
                              title="Verify server blocks approval while on variance_hold"
                              className="rounded border border-amber-300 px-2 py-1 text-[11px] font-medium text-amber-800 hover:bg-amber-50 dark:border-amber-800 dark:text-amber-300"
                            >
                              Test Hold Block
                            </button>
                          </>
                        )}

                        {inv.status === 'matched' && (
                          <button
                            type="button"
                            data-testid={`btn-approve-inv-${inv.invoiceNumber}`}
                            disabled={busyKey === `inv-approve-${inv.id}`}
                            onClick={() =>
                              void runAction(`inv-approve-${inv.id}`, 'approve_supplier_invoice', {
                                invoiceId: inv.id,
                              })
                            }
                            className={`rounded px-2.5 py-1 text-[11px] font-medium text-white disabled:opacity-50 ${
                              isSelfInvoice
                                ? 'bg-slate-600 hover:bg-slate-700'
                                : 'bg-emerald-700 hover:bg-emerald-800'
                            }`}
                          >
                            {isSelfInvoice ? 'Approve Invoice (SoD Guard)' : 'Approve Invoice'}
                          </button>
                        )}

                        {inv.status === 'approved' && (
                          <div className="flex items-center gap-1.5">
                            <select
                              aria-label="Posting period"
                              value={postPeriodByInv[inv.id] ?? inv.fiscalPeriodId ?? defaultOpenPeriodId}
                              onChange={(e) =>
                                setPostPeriodByInv((prev) => ({ ...prev, [inv.id]: e.target.value }))
                              }
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-950"
                            >
                              {fiscalPeriods.map((fp) => (
                                <option key={fp.id} value={fp.id}>
                                  {fp.code} ({fp.status.toUpperCase()})
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              data-testid={`btn-post-inv-${inv.invoiceNumber}`}
                              disabled={busyKey === `inv-post-${inv.id}`}
                              onClick={() =>
                                void runAction(`inv-post-${inv.id}`, 'post_supplier_invoice', {
                                  invoiceId: inv.id,
                                  fiscalPeriodId:
                                    postPeriodByInv[inv.id] ?? inv.fiscalPeriodId ?? defaultOpenPeriodId,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded bg-blue-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-800 disabled:opacity-50"
                            >
                              <Landmark className="h-3 w-3" />
                              Post to GL
                            </button>
                          </div>
                        )}

                        {inv.status === 'posted' && remainingMinor > 0 && (
                          <button
                            type="button"
                            data-testid={`btn-pay-inv-${inv.invoiceNumber}`}
                            onClick={() => openPaymentForm(inv)}
                            className="inline-flex items-center gap-1 rounded bg-emerald-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-800"
                          >
                            <CreditCard className="h-3 w-3" />
                            Execute Payment
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </section>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 5: SUPPLIER MASTER DIRECTORY                                    */}
      {/* =================================================================== */}
      {activeTab === 'suppliers' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Approved Supplier Master Directory
              </h2>
              <p className="text-xs text-slate-500">
                Tenant-isolated vendor registry with 10-digit Ethiopian TIN verification, VAT registration flags, and bank settlement details.
              </p>
            </div>
            <button
              type="button"
              data-testid="btn-toggle-new-supplier"
              onClick={() => setShowNewSupplier((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-800"
            >
              <Plus className="h-3.5 w-3.5" />
              {showNewSupplier ? 'Close Form' : 'Register Supplier'}
            </button>
          </div>

          {showNewSupplier && (
            <form
              onSubmit={handleCreateSupplier}
              data-testid="form-create-supplier"
              className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label htmlFor="sup-code" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Supplier Code
                  </label>
                  <input
                    id="sup-code"
                    type="text"
                    required
                    value={supCode}
                    onChange={(e) => setSupCode(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="sup-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Legal Supplier Name
                  </label>
                  <input
                    id="sup-name"
                    type="text"
                    required
                    value={supName}
                    onChange={(e) => setSupName(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label htmlFor="sup-tin" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Ethiopian TIN (10 digits)
                  </label>
                  <input
                    id="sup-tin"
                    type="text"
                    required
                    value={supTin}
                    onChange={(e) => setSupTin(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label htmlFor="sup-email" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Email
                  </label>
                  <input
                    id="sup-email"
                    type="email"
                    required
                    value={supEmail}
                    onChange={(e) => setSupEmail(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label htmlFor="sup-phone" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Phone
                  </label>
                  <input
                    id="sup-phone"
                    type="text"
                    required
                    value={supPhone}
                    onChange={(e) => setSupPhone(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label htmlFor="sup-city" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    City
                  </label>
                  <input
                    id="sup-city"
                    type="text"
                    required
                    value={supCity}
                    onChange={(e) => setSupCity(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label htmlFor="sup-terms" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Payment Terms (Days)
                  </label>
                  <input
                    id="sup-terms"
                    type="number"
                    min={0}
                    max={180}
                    value={supTerms}
                    onChange={(e) => setSupTerms(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="sup-bank" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Settlement Bank
                  </label>
                  <input
                    id="sup-bank"
                    type="text"
                    required
                    value={supBank}
                    onChange={(e) => setSupBank(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label htmlFor="sup-acct" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Masked Bank Account
                  </label>
                  <input
                    id="sup-acct"
                    type="text"
                    required
                    value={supAcct}
                    onChange={(e) => setSupAcct(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div className="flex items-end pb-1.5">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={supVat}
                      onChange={(e) => setSupVat(e.target.checked)}
                    />
                    VAT Registered (15%)
                  </label>
                </div>
              </div>
              <div className="mt-4 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewSupplier(false)}
                  className="rounded-md border border-slate-300 px-3 py-1.5 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  data-testid="btn-save-supplier"
                  disabled={busyKey === 'create_supplier'}
                  className="rounded-md bg-blue-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  {busyKey === 'create_supplier' ? 'Saving...' : 'Save Supplier'}
                </button>
              </div>
            </form>
          )}

          <div className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950/60">
                    <th className="px-4 py-2.5 font-semibold">Code</th>
                    <th className="px-4 py-2.5 font-semibold">Supplier &amp; City</th>
                    <th className="px-4 py-2.5 font-semibold">TIN / VAT</th>
                    <th className="px-4 py-2.5 font-semibold">Settlement Bank</th>
                    <th className="px-4 py-2.5 font-semibold">Terms</th>
                    <th className="px-4 py-2.5 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {suppliers.map((s) => (
                    <tr key={s.id}>
                      <td className="px-4 py-2.5 font-mono font-semibold">{s.code}</td>
                      <td className="px-4 py-2.5">
                        <p className="font-medium text-slate-900 dark:text-slate-100">{s.name}</p>
                        <p className="text-[11px] text-slate-500">
                          {s.city} · {s.email}
                        </p>
                      </td>
                      <td className="px-4 py-2.5 font-mono">
                        <p>{s.tinNumber}</p>
                        <p className="text-[10px] text-slate-500">
                          {s.vatRegistered ? 'VAT 15%' : 'Non-VAT'}
                        </p>
                      </td>
                      <td className="px-4 py-2.5">
                        <p className="text-slate-800 dark:text-slate-200">{s.bankName}</p>
                        <p className="font-mono text-[11px] text-slate-500">{s.bankAccountMasked}</p>
                      </td>
                      <td className="px-4 py-2.5 font-mono">Net {s.paymentTermsDays}d</td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${statusBadgeClass(
                            s.status
                          )}`}
                        >
                          {s.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
