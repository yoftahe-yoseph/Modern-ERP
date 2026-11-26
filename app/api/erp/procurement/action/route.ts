import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit } from '@/lib/server/auth-guard';
import {
  fetchFirestoreDocAsCaller,
  resolveServerErpContext,
} from '@/lib/server/erp-server-auth';
import {
  CreateRequisitionInputSchema,
  CreateSupplierInvoiceInputSchema,
  CreateSupplierSchema,
  P2PActionRequestSchema,
  PostGoodsReceiptInputSchema,
  PostSupplierPaymentInputSchema,
  UpdateSupplierInvoiceLinesInputSchema,
} from '@/lib/erp/schemas';
import { executeP2PAction, type P2PWorkspaceState } from '@/lib/erp/procurement';
import type {
  Branch,
  Department,
  FiscalPeriod,
  GoodsReceipt,
  PurchaseOrder,
  PurchaseRequisition,
  StockItem,
  StockMovement,
  Supplier,
  SupplierInvoice,
  SupplierPayment,
  WorkflowInstance,
} from '@/lib/erp/types';

// Process-scoped server idempotency guard (supplements Firestore /idempotencyKeys/{keyId} create-once rule)
const SERVER_COMMITTED_IDEMPOTENCY_KEYS = new Set<string>();

function sanitizeIdempotencyDocId(rawKey: string): string {
  return rawKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
}

function filterByOrg<T extends { organizationId?: string }>(
  items: unknown,
  organizationId: string
): T[] {
  if (!Array.isArray(items)) return [];
  return items.filter(
    (item): item is T =>
      typeof item === 'object' &&
      item !== null &&
      (item as { organizationId?: string }).organizationId === organizationId
  );
}

function mergeById<T extends { id: string }>(authoritative: T[], sessionItems: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of authoritative) {
    map.set(item.id, item);
  }
  for (const item of sessionItems) {
    map.set(item.id, item);
  }
  return Array.from(map.values());
}

export async function POST(req: NextRequest) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  const rate = checkRateLimit(`erp-procurement-action:${clientIp}`, 80, 60_000);
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, code: 'RATE_LIMITED', error: 'Too many procurement requests. Please retry shortly.' },
      { status: 429, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  try {
    const rawBody = await req.json();
    const parsedEnvelope = P2PActionRequestSchema.safeParse(rawBody);
    if (!parsedEnvelope.success) {
      return NextResponse.json(
        {
          ok: false,
          code: 'VALIDATION_ERROR',
          error: parsedEnvelope.error.issues[0]?.message ?? 'Invalid procurement action payload.',
          issues: parsedEnvelope.error.issues,
        },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const { organizationId, action, idempotencyKey, demoPersonaId, payload, stateSnapshot } =
      parsedEnvelope.data;

    // 1. Validate action-specific payload strictly with Zod
    let validatedPayload: Record<string, unknown> = payload;
    if (action === 'create_supplier') {
      const p = CreateSupplierSchema.safeParse(payload);
      if (!p.success) {
        return NextResponse.json(
          { ok: false, code: 'VALIDATION_ERROR', error: p.error.issues[0]?.message ?? 'Invalid supplier fields.' },
          { status: 400, headers: { 'Cache-Control': 'no-store' } }
        );
      }
      validatedPayload = p.data;
    } else if (action === 'create_requisition') {
      const p = CreateRequisitionInputSchema.safeParse(payload);
      if (!p.success) {
        return NextResponse.json(
          { ok: false, code: 'VALIDATION_ERROR', error: p.error.issues[0]?.message ?? 'Invalid purchase requisition fields.' },
          { status: 400, headers: { 'Cache-Control': 'no-store' } }
        );
      }
      validatedPayload = p.data;
    } else if (action === 'post_goods_receipt') {
      const p = PostGoodsReceiptInputSchema.safeParse(payload);
      if (!p.success) {
        return NextResponse.json(
          { ok: false, code: 'VALIDATION_ERROR', error: p.error.issues[0]?.message ?? 'Invalid goods receipt payload.' },
          { status: 400, headers: { 'Cache-Control': 'no-store' } }
        );
      }
      validatedPayload = p.data;
    } else if (action === 'create_supplier_invoice') {
      const p = CreateSupplierInvoiceInputSchema.safeParse(payload);
      if (!p.success) {
        return NextResponse.json(
          { ok: false, code: 'VALIDATION_ERROR', error: p.error.issues[0]?.message ?? 'Invalid supplier invoice payload.' },
          { status: 400, headers: { 'Cache-Control': 'no-store' } }
        );
      }
      validatedPayload = p.data;
    } else if (action === 'update_supplier_invoice_lines') {
      const p = UpdateSupplierInvoiceLinesInputSchema.safeParse(payload);
      if (!p.success) {
        return NextResponse.json(
          { ok: false, code: 'VALIDATION_ERROR', error: p.error.issues[0]?.message ?? 'Invalid invoice line revision payload.' },
          { status: 400, headers: { 'Cache-Control': 'no-store' } }
        );
      }
      validatedPayload = p.data;
    } else if (action === 'post_supplier_payment') {
      const p = PostSupplierPaymentInputSchema.safeParse(payload);
      if (!p.success) {
        return NextResponse.json(
          { ok: false, code: 'VALIDATION_ERROR', error: p.error.issues[0]?.message ?? 'Invalid supplier payment payload.' },
          { status: 400, headers: { 'Cache-Control': 'no-store' } }
        );
      }
      validatedPayload = p.data;
    }

    // 2. Authoritative server-side authentication, tenant isolation, and RBAC resolution
    const ctxRes = await resolveServerErpContext({
      authorizationHeader: req.headers.get('authorization'),
      workspaceModeHeader: req.headers.get('x-erp-workspace-mode'),
      organizationId,
      demoPersonaId,
    });
    if (!ctxRes.ok) {
      return NextResponse.json(
        { ok: false, code: ctxRes.code, error: ctxRes.error },
        { status: ctxRes.status, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    const { context } = ctxRes;

    // Check cross-tenant contamination inside stateSnapshot
    if (stateSnapshot) {
      const candidateArrays = [
        'suppliers',
        'purchaseRequisitions',
        'purchaseOrders',
        'goodsReceipts',
        'supplierInvoices',
        'supplierPayments',
        'fiscalPeriods',
      ];
      for (const field of candidateArrays) {
        const arr = stateSnapshot[field];
        if (
          Array.isArray(arr) &&
          arr.some(
            (item) =>
              typeof item === 'object' &&
              item !== null &&
              'organizationId' in item &&
              (item as { organizationId?: string }).organizationId !== organizationId
          )
        ) {
          return NextResponse.json(
            {
              ok: false,
              code: 'TENANT_ISOLATION_DENIED',
              error: `Cross-organization record injection blocked in '${field}'.`,
            },
            { status: 403, headers: { 'Cache-Control': 'no-store' } }
          );
        }
      }
    }

    // 3. Server-side idempotency registry check (memory + Firestore in live mode)
    const scopedIdempotencyKey = `${organizationId}:${idempotencyKey}`;
    const idempotencySet = new Set<string>();
    if (SERVER_COMMITTED_IDEMPOTENCY_KEYS.has(scopedIdempotencyKey)) {
      idempotencySet.add(idempotencyKey);
    }

    if (context.mode === 'live' && context.bearerToken) {
      const existingIdem = await fetchFirestoreDocAsCaller(
        ['organizations', organizationId, 'idempotencyKeys', sanitizeIdempotencyDocId(idempotencyKey)],
        context.bearerToken
      );
      if (existingIdem) {
        idempotencySet.add(idempotencyKey);
      }
    }

    // 4. Assemble authoritative workspace state for deterministic transition execution
    const snap = stateSnapshot ?? {};
    const demoDs = context.demoDataset;

    // Fiscal periods: in demo mode, ALWAYS use canonical server fiscal periods (cannot forge closed -> open)
    const fiscalPeriods: FiscalPeriod[] = demoDs
      ? demoDs.fiscalPeriods
      : filterByOrg<FiscalPeriod>(snap.fiscalPeriods, organizationId);

    if (demoDs) {
      for (const k of demoDs.idempotencyKeys) {
        idempotencySet.add(k);
      }
    }
    if (Array.isArray(snap.idempotencyKeys)) {
      for (const k of snap.idempotencyKeys) {
        if (typeof k === 'string') idempotencySet.add(k);
      }
    }

    let purchaseRequisitions = demoDs
      ? mergeById(demoDs.purchaseRequisitions, filterByOrg<PurchaseRequisition>(snap.purchaseRequisitions, organizationId))
      : filterByOrg<PurchaseRequisition>(snap.purchaseRequisitions, organizationId);

    let purchaseOrders = demoDs
      ? mergeById(demoDs.purchaseOrders, filterByOrg<PurchaseOrder>(snap.purchaseOrders, organizationId))
      : filterByOrg<PurchaseOrder>(snap.purchaseOrders, organizationId);

    let supplierInvoices = demoDs
      ? mergeById(demoDs.supplierInvoices, filterByOrg<SupplierInvoice>(snap.supplierInvoices, organizationId))
      : filterByOrg<SupplierInvoice>(snap.supplierInvoices, organizationId);

    // In live mode, authoritatively verify targeted documents directly from Firestore under caller's token
    if (context.mode === 'live' && context.bearerToken) {
      if (
        (action === 'submit_requisition' ||
          action === 'approve_requisition' ||
          action === 'reject_requisition' ||
          action === 'issue_purchase_order') &&
        typeof validatedPayload.requisitionId === 'string'
      ) {
        const livePr = await fetchFirestoreDocAsCaller(
          ['organizations', organizationId, 'purchaseRequisitions', validatedPayload.requisitionId],
          context.bearerToken
        );
        if (!livePr) {
          return NextResponse.json(
            { ok: false, code: 'REQUISITION_NOT_FOUND', error: 'Authoritative purchase requisition not found in Firestore.' },
            { status: 404, headers: { 'Cache-Control': 'no-store' } }
          );
        }
        purchaseRequisitions = mergeById(purchaseRequisitions, [livePr as unknown as PurchaseRequisition]);
      }

      if (
        (action === 'post_goods_receipt' || action === 'create_supplier_invoice') &&
        typeof validatedPayload.purchaseOrderId === 'string'
      ) {
        const livePo = await fetchFirestoreDocAsCaller(
          ['organizations', organizationId, 'purchaseOrders', validatedPayload.purchaseOrderId],
          context.bearerToken
        );
        if (!livePo) {
          return NextResponse.json(
            { ok: false, code: 'PO_NOT_FOUND', error: 'Authoritative purchase order not found in Firestore.' },
            { status: 404, headers: { 'Cache-Control': 'no-store' } }
          );
        }
        purchaseOrders = mergeById(purchaseOrders, [livePo as unknown as PurchaseOrder]);
      }

      if (
        (action === 'update_supplier_invoice_lines' ||
          action === 'approve_supplier_invoice' ||
          action === 'post_supplier_invoice' ||
          action === 'post_supplier_payment') &&
        typeof validatedPayload.invoiceId === 'string'
      ) {
        const liveInv = await fetchFirestoreDocAsCaller(
          ['organizations', organizationId, 'supplierInvoices', validatedPayload.invoiceId],
          context.bearerToken
        );
        if (!liveInv) {
          return NextResponse.json(
            { ok: false, code: 'INVOICE_NOT_FOUND', error: 'Authoritative supplier invoice not found in Firestore.' },
            { status: 404, headers: { 'Cache-Control': 'no-store' } }
          );
        }
        supplierInvoices = mergeById(supplierInvoices, [liveInv as unknown as SupplierInvoice]);
      }
    }

    const state: P2PWorkspaceState = {
      organizationId,
      branches: demoDs
        ? mergeById(demoDs.branches, filterByOrg<Branch>(snap.branches, organizationId))
        : filterByOrg<Branch>(snap.branches, organizationId),
      departments: demoDs
        ? mergeById(demoDs.departments, filterByOrg<Department>(snap.departments, organizationId))
        : filterByOrg<Department>(snap.departments, organizationId),
      fiscalPeriods,
      suppliers: demoDs
        ? mergeById(demoDs.suppliers, filterByOrg<Supplier>(snap.suppliers, organizationId))
        : filterByOrg<Supplier>(snap.suppliers, organizationId),
      purchaseRequisitions,
      purchaseOrders,
      goodsReceipts: demoDs
        ? mergeById(demoDs.goodsReceipts, filterByOrg<GoodsReceipt>(snap.goodsReceipts, organizationId))
        : filterByOrg<GoodsReceipt>(snap.goodsReceipts, organizationId),
      stockItems: demoDs
        ? mergeById(demoDs.stockItems, filterByOrg<StockItem>(snap.stockItems, organizationId))
        : filterByOrg<StockItem>(snap.stockItems, organizationId),
      stockMovements: demoDs
        ? mergeById(demoDs.stockMovements, filterByOrg<StockMovement>(snap.stockMovements, organizationId))
        : filterByOrg<StockMovement>(snap.stockMovements, organizationId),
      supplierInvoices,
      supplierPayments: demoDs
        ? mergeById(demoDs.supplierPayments, filterByOrg<SupplierPayment>(snap.supplierPayments, organizationId))
        : filterByOrg<SupplierPayment>(snap.supplierPayments, organizationId),
      workflowInstances: demoDs
        ? mergeById(demoDs.workflowInstances, filterByOrg<WorkflowInstance>(snap.workflowInstances, organizationId))
        : filterByOrg<WorkflowInstance>(snap.workflowInstances, organizationId),
      processedIdempotencyKeys: idempotencySet,
    };

    // 5. Execute authoritative P2P domain transition
    const result = executeP2PAction({
      actor: context.actor,
      actorName: context.actorName,
      organizationId,
      action,
      idempotencyKey,
      payload: validatedPayload,
      state,
    });

    if (!result.ok) {
      return NextResponse.json(result, {
        status: result.status,
        headers: { 'Cache-Control': 'no-store' },
      });
    }

    // Record idempotency key on server only after transition succeeds
    SERVER_COMMITTED_IDEMPOTENCY_KEYS.add(scopedIdempotencyKey);

    return NextResponse.json(result, {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        code: 'INTERNAL_ERROR',
        error: err instanceof Error ? err.message : 'Unable to process procurement transaction.',
      },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
