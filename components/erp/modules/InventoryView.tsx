'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  CheckCircle2,
  FileSpreadsheet,
  Landmark,
  Package,
  ShieldAlert,
  ShoppingCart,
  Truck,
} from 'lucide-react';
import { useErp } from '../ErpProvider';
import { formatErpDate, formatMinorCurrency } from '@/lib/erp/localization';

type InventoryTab = 'balances' | 'movements' | 'receiving';

export function InventoryView() {
  const {
    activeDataset,
    calendarMode,
    locale,
    selectedBranchId,
    setActiveModule,
    executeP2PWorkflowAction,
  } = useErp();

  const [activeTab, setActiveTab] = useState<InventoryTab>('balances');
  const [selectedPoId, setSelectedPoId] = useState('');
  const [warehouseName, setWarehouseName] = useState('Adama Main Warehouse');
  const [deliveryNoteRef, setDeliveryNoteRef] = useState('DN-WH-2026-501');
  const [periodId, setPeriodId] = useState('');
  const [qtyMap, setQtyMap] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [receiveError, setReceiveError] = useState<string | null>(null);

  const filteredStock = useMemo(() => {
    if (!activeDataset) return [];
    if (selectedBranchId === 'all') return activeDataset.stockItems;
    return activeDataset.stockItems.filter((item) => item.branchId === selectedBranchId);
  }, [activeDataset, selectedBranchId]);

  const filteredMovements = useMemo(() => {
    if (!activeDataset) return [];
    if (selectedBranchId === 'all') return activeDataset.stockMovements;
    return activeDataset.stockMovements.filter((m) => m.branchId === selectedBranchId);
  }, [activeDataset, selectedBranchId]);

  const openInboundPos = useMemo(
    () =>
      (activeDataset?.purchaseOrders ?? []).filter(
        (po) => po.status === 'issued' || po.status === 'partially_received'
      ),
    [activeDataset]
  );

  if (!activeDataset) return null;

  const { organization, branches, fiscalPeriods } = activeDataset;
  const currencyCode = organization.currencyCode;
  const defaultOpenPeriod =
    fiscalPeriods.find((p) => p.status === 'open')?.id ?? fiscalPeriods[0]?.id ?? '';
  const selectedPo = openInboundPos.find((p) => p.id === (selectedPoId || openInboundPos[0]?.id));

  const totalValuationMinor = filteredStock.reduce((sum, s) => sum + s.totalValueMinor, 0);
  const lowStockCount = filteredStock.filter((s) => s.onHandQty - s.reservedQty <= s.reorderPointQty).length;

  const handleReceiveFromWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPo) return;
    setSubmitting(true);
    setReceiveError(null);
    try {
      const lines = selectedPo.lines.map((l) => {
        const rem = Math.max(0, l.quantity - l.receivedQty);
        return {
          lineId: l.lineId,
          receivedQty: Number.parseInt(qtyMap[l.lineId] ?? String(rem), 10) || 0,
        };
      });
      const res = await executeP2PWorkflowAction('post_goods_receipt', {
        purchaseOrderId: selectedPo.id,
        warehouseName,
        deliveryNoteRef,
        fiscalPeriodId: periodId || defaultOpenPeriod,
        lines,
      });
      if (!res.ok) {
        setReceiveError(res.error ?? 'Goods receipt denied by server.');
      } else {
        setQtyMap({});
        setDeliveryNoteRef(`DN-WH-2026-${Math.floor(502 + Math.random() * 400)}`);
        setActiveTab('movements');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Inventory &amp; Warehouse Control
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Live branch-scoped warehouse balances, weighted-average valuation, immutable Goods Receipt stock movements, and inbound PO receiving.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveModule('procurement')}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <ShoppingCart className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            Procurement (P2P)
          </button>
          <button
            type="button"
            onClick={() => setActiveModule('finance')}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <Landmark className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            Finance GL
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">Active Warehouse SKUs</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums dark:text-slate-100">
            {filteredStock.length}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">Tracked across {branches.length} branches</p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">Total Inventory Valuation</p>
          <p
            data-testid="inventory-total-valuation"
            className="mt-1.5 font-mono text-xl font-semibold text-slate-900 tabular-nums dark:text-slate-100"
          >
            {formatMinorCurrency(totalValuationMinor, currencyCode, locale)}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">Weighted average unit costing</p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">Reorder Alerts</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums dark:text-slate-100">
            {lowStockCount}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">Available qty at or below reorder point</p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">Stock Movements</p>
          <p
            data-testid="inventory-movements-count"
            className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums dark:text-slate-100"
          >
            {filteredMovements.length}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">{openInboundPos.length} open POs awaiting receipt</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-slate-200 dark:border-slate-800" role="tablist">
        {(
          [
            { id: 'balances', label: 'Stock Balances', count: filteredStock.length, icon: Package },
            { id: 'movements', label: 'Stock Movement Ledger', count: filteredMovements.length, icon: ArrowDownLeft },
            { id: 'receiving', label: 'Inbound PO Receiving', count: openInboundPos.length, icon: Truck },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`inv-tab-${tab.id}`}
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

      {/* Tab 1: Stock Balances */}
      {activeTab === 'balances' && (
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950/60">
                  <th className="px-4 py-2.5 font-semibold">SKU</th>
                  <th className="px-4 py-2.5 font-semibold">Item &amp; Category</th>
                  <th className="px-4 py-2.5 font-semibold">Warehouse &amp; Branch</th>
                  <th className="px-4 py-2.5 text-right font-semibold">On-Hand</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Available</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Wtd Avg Cost</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Valuation ({currencyCode})</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredStock.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                      No stock items found in this branch scope. Post a Goods Receipt to capitalize inventory.
                    </td>
                  </tr>
                ) : (
                  filteredStock.map((item) => {
                    const branch = branches.find((b) => b.id === item.branchId);
                    const available = item.onHandQty - item.reservedQty;
                    const isLow = available <= item.reorderPointQty;
                    return (
                      <tr key={item.id} data-testid={`stock-row-${item.skuCode}`}>
                        <td className="px-4 py-3 font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {item.skuCode}
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-slate-800 dark:text-slate-200">{item.name}</p>
                          <p className="text-[11px] text-slate-500">{item.category}</p>
                        </td>
                        <td className="px-4 py-3">
                          <p className="text-slate-800 dark:text-slate-200">{item.warehouseName}</p>
                          <p className="text-[11px] text-slate-500">{branch?.code ?? item.branchId}</p>
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">
                          {item.onHandQty} {item.unitOfMeasure}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">
                          <span className={isLow ? 'font-semibold text-amber-700 dark:text-amber-400' : ''}>
                            {available}
                          </span>
                          {isLow && (
                            <span className="ml-1.5 inline-flex items-center gap-0.5 rounded bg-amber-100 px-1 py-0.5 text-[9px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                              <AlertTriangle className="h-2.5 w-2.5" /> LOW
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">
                          {formatMinorCurrency(item.weightedAvgCostMinor, currencyCode, locale)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">
                          {formatMinorCurrency(item.totalValueMinor, currencyCode, locale)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 2: Stock Movement Ledger */}
      {activeTab === 'movements' && (
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950/60">
                  <th className="px-4 py-2.5 font-semibold">Movement #</th>
                  <th className="px-4 py-2.5 font-semibold">SKU &amp; Warehouse</th>
                  <th className="px-4 py-2.5 font-semibold">Type</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Qty Delta</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Balance After</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Value</th>
                  <th className="px-4 py-2.5 font-semibold">Source &amp; GL Ref</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredMovements.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                      No stock movements recorded yet.
                    </td>
                  </tr>
                ) : (
                  filteredMovements.map((mov) => (
                    <tr key={mov.id} data-testid={`movement-row-${mov.skuCode}`}>
                      <td className="px-4 py-3">
                        <p className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {mov.movementNumber}
                        </p>
                        <p className="text-[10px] text-slate-500">
                          {mov.actorName} · {formatErpDate(mov.createdAt, calendarMode, locale)}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-mono font-medium">{mov.skuCode}</p>
                        <p className="text-[11px] text-slate-500">{mov.warehouseName}</p>
                      </td>
                      <td className="px-4 py-3">
                        <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-800 uppercase dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300">
                          {mov.movementType}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-emerald-700 tabular-nums dark:text-emerald-400">
                        {mov.quantityDelta > 0 ? `+${mov.quantityDelta}` : mov.quantityDelta}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{mov.balanceAfterQty}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {formatMinorCurrency(mov.totalValueMinor, currencyCode, locale)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => setActiveModule('procurement')}
                            className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                          >
                            {mov.sourceDocNumber}
                          </button>
                          <button
                            type="button"
                            onClick={() => setActiveModule('finance')}
                            className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 font-mono text-[10px] text-blue-800 hover:bg-blue-100 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300"
                          >
                            <FileSpreadsheet className="h-2.5 w-2.5" />
                            {mov.accountingJournalRef}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 3: Inbound PO Receiving (Branch-Scoped Warehouse Desk) */}
      {activeTab === 'receiving' && (
        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Warehouse Inbound Receiving Desk
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Receive deliveries against open Purchase Orders. Warehouse officers scoped to a specific branch are automatically restricted to their assigned branch&apos;s POs.
          </p>

          {receiveError && (
            <div
              role="alert"
              className="mt-3 flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-200"
            >
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{receiveError}</span>
            </div>
          )}

          {openInboundPos.length === 0 ? (
            <p className="mt-4 text-xs text-slate-500">
              No open Purchase Orders awaiting delivery.
            </p>
          ) : (
            <form onSubmit={handleReceiveFromWarehouse} className="mt-4 max-w-2xl space-y-3">
              <div>
                <label htmlFor="wh-po" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Inbound Purchase Order
                </label>
                <select
                  id="wh-po"
                  value={selectedPo?.id ?? ''}
                  onChange={(e) => setSelectedPoId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  {openInboundPos.map((po) => {
                    const br = branches.find((b) => b.id === po.branchId);
                    return (
                      <option key={po.id} value={po.id}>
                        {po.poNumber} — {po.supplierName} ({br?.name ?? po.branchId})
                      </option>
                    );
                  })}
                </select>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label htmlFor="wh-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Warehouse
                  </label>
                  <input
                    id="wh-name"
                    type="text"
                    required
                    value={warehouseName}
                    onChange={(e) => setWarehouseName(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label htmlFor="wh-dn" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Delivery Note Ref
                  </label>
                  <input
                    id="wh-dn"
                    type="text"
                    required
                    value={deliveryNoteRef}
                    onChange={(e) => setDeliveryNoteRef(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label htmlFor="wh-fp" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Fiscal Period
                  </label>
                  <select
                    id="wh-fp"
                    value={periodId || defaultOpenPeriod}
                    onChange={(e) => setPeriodId(e.target.value)}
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

              {selectedPo && (
                <div className="rounded-md border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                  {selectedPo.lines.map((l) => {
                    const rem = Math.max(0, l.quantity - l.receivedQty);
                    return (
                      <div key={l.lineId} className="flex items-center justify-between gap-2 py-1 text-xs">
                        <span>
                          <span className="font-mono font-semibold">{l.skuCode}</span> — {l.description} (Rem: {rem})
                        </span>
                        <input
                          type="number"
                          min={0}
                          max={rem}
                          value={qtyMap[l.lineId] ?? String(rem)}
                          onChange={(e) => setQtyMap((prev) => ({ ...prev, [l.lineId]: e.target.value }))}
                          className="w-20 rounded border border-slate-300 bg-white px-2 py-1 text-right font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                        />
                      </div>
                    );
                  })}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || !selectedPo}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {submitting ? 'Recording Receipt...' : 'Post Goods Receipt'}
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
