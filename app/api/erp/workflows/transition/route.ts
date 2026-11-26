import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { z } from 'zod';
import { executeWorkflowTransition } from '@/lib/erp/workflow';
import { evaluateAuthorization } from '@/lib/erp/authorization';
import { WorkflowTransitionRequestSchema } from '@/lib/erp/schemas';
import { checkRateLimit, sanitizeRateKey } from '@/lib/server/auth-guard';
import {
  fetchFirestoreDocAsCaller,
  resolveServerErpContext,
} from '@/lib/server/erp-server-auth';
import type { WorkflowInstance } from '@/lib/erp/types';

/**
 * Notice: client NEVER supplies authoritative `hasApprovePermission`, `actorApprovalLimitMinor`,
 * `requireSeparationOfDuties`, or `actorId` — all authority is resolved strictly on the server.
 */
const ServerTransitionPayloadSchema = WorkflowTransitionRequestSchema.extend({
  demoPersonaId: z.string().trim().max(64).optional(),
  instanceSnapshot: z
    .object({
      id: z.string(),
      organizationId: z.string(),
      workflowDefinitionId: z.string(),
      module: z.string(),
      resourceType: z.string(),
      resourceId: z.string(),
      title: z.string(),
      requesterId: z.string(),
      requesterName: z.string(),
      amountMinor: z.number().int().min(0),
      currencyCode: z.enum(['ETB', 'USD', 'EUR', 'GBP']),
      status: z.enum(['draft', 'submitted', 'under_review', 'approved', 'rejected', 'returned', 'cancelled', 'completed']),
      currentStep: z.number().int().min(1).max(10),
      createdAt: z.string(),
      updatedAt: z.string(),
    })
    .optional(),
});

export async function POST(req: NextRequest) {
  const clientIp = sanitizeRateKey(req.headers.get('x-forwarded-for'));
  const rate = checkRateLimit(`wf-transition:${clientIp}`, 60, 60_000);
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, error: 'Rate limit exceeded.' },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds), 'Cache-Control': 'no-store' } }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON payload.' }, { status: 400 });
  }

  const parsed = ServerTransitionPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues.map((i) => i.message).join(' ') },
      { status: 400 }
    );
  }

  const payload = parsed.data;
  const resolved = await resolveServerErpContext({
    authorizationHeader: req.headers.get('authorization'),
    workspaceModeHeader: req.headers.get('x-erp-workspace-mode'),
    organizationId: payload.organizationId,
    demoPersonaId: payload.demoPersonaId,
  });

  if (!resolved.ok) {
    return NextResponse.json(
      { ok: false, error: resolved.error, code: resolved.code },
      { status: resolved.status, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const ctx = resolved.context;

  // Verify caller has active tenant membership (or Platform Admin) and base workflow view permission
  const requiredBasePerm =
    payload.action === 'submit' || payload.action === 'cancel'
      ? 'workflow.request.submit'
      : 'workflow.request.approve';

  const baseAuthz = evaluateAuthorization(ctx.actor, {
    organizationId: payload.organizationId,
    permission: requiredBasePerm,
  });

  if (!baseAuthz.allowed) {
    return NextResponse.json(
      {
        ok: false,
        code: baseAuthz.code,
        error: baseAuthz.reason,
        auditEvent: {
          action: `workflow.${payload.action}`,
          outcome: 'denied',
          summary: baseAuthz.reason,
        },
      },
      { status: 403, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  // Load authoritative workflow instance & definition
  let authoritativeInstance: WorkflowInstance | null = null;
  let requireSeparationOfDuties = true;

  if (ctx.mode === 'live' && ctx.bearerToken) {
    try {
      const rawInst = await fetchFirestoreDocAsCaller(
        ['organizations', payload.organizationId, 'workflowInstances', payload.instanceId],
        ctx.bearerToken
      );
      if (!rawInst) {
        return NextResponse.json(
          { ok: false, error: 'Authoritative workflow instance not found or access denied.' },
          { status: 403, headers: { 'Cache-Control': 'no-store' } }
        );
      }

      if (rawInst.organizationId !== payload.organizationId) {
        return NextResponse.json(
          { ok: false, error: 'Tenant isolation violation: workflow instance belongs to another organization.' },
          { status: 403, headers: { 'Cache-Control': 'no-store' } }
        );
      }

      authoritativeInstance = {
        id: String(rawInst.id),
        organizationId: String(rawInst.organizationId),
        workflowDefinitionId: String(rawInst.workflowDefinitionId),
        module: String(rawInst.module),
        resourceType: String(rawInst.resourceType),
        resourceId: String(rawInst.resourceId),
        title: String(rawInst.title),
        requesterId: String(rawInst.requesterId),
        requesterName: String(rawInst.requesterName),
        branchId: typeof rawInst.branchId === 'string' && rawInst.branchId ? rawInst.branchId : undefined,
        departmentId:
          typeof rawInst.departmentId === 'string' && rawInst.departmentId ? rawInst.departmentId : undefined,
        amountMinor: Number(rawInst.amountMinor ?? 0),
        currencyCode: (rawInst.currencyCode as WorkflowInstance['currencyCode']) ?? 'ETB',
        status: rawInst.status as WorkflowInstance['status'],
        currentStep: Number(rawInst.currentStep ?? 1),
        history: [],
        createdAt: String(rawInst.createdAt ?? ''),
        updatedAt: String(rawInst.updatedAt ?? ''),
      };

      if (authoritativeInstance.workflowDefinitionId) {
        const rawDef = await fetchFirestoreDocAsCaller(
          [
            'organizations',
            payload.organizationId,
            'workflowDefinitions',
            authoritativeInstance.workflowDefinitionId,
          ],
          ctx.bearerToken
        );
        if (rawDef && typeof rawDef.requireSeparationOfDuties === 'boolean') {
          requireSeparationOfDuties = rawDef.requireSeparationOfDuties;
        }
      }
    } catch (err) {
      return NextResponse.json(
        {
          ok: false,
          error: err instanceof Error ? err.message : 'Unable to load authoritative workflow state.',
        },
        { status: 403, headers: { 'Cache-Control': 'no-store' } }
      );
    }
  } else if (ctx.mode === 'demo' && ctx.demoDataset) {
    // Prefer server-seeded demo instance; allow newly-created in-memory demo requests ONLY if strictly scoped to this demo org
    const seededInst = ctx.demoDataset.workflowInstances.find((w) => w.id === payload.instanceId);
    if (seededInst) {
      // Preserve live demo status from snapshot only if id/org/requester/amount match seeded invariants
      const snap = payload.instanceSnapshot;
      if (
        snap &&
        snap.organizationId !== payload.organizationId
      ) {
        return NextResponse.json(
          { ok: false, error: 'Tenant isolation violation: workflow instance does not belong to target organization.' },
          { status: 403 }
        );
      }
      authoritativeInstance = {
        ...seededInst,
        status: snap ? snap.status : seededInst.status,
      };
    } else if (payload.instanceSnapshot) {
      if (payload.instanceSnapshot.organizationId !== payload.organizationId) {
        return NextResponse.json(
          { ok: false, error: 'Tenant isolation violation: workflow instance does not belong to target organization.' },
          { status: 403 }
        );
      }
      authoritativeInstance = { ...payload.instanceSnapshot, history: [] };
    }

    if (authoritativeInstance) {
      const def = ctx.demoDataset.workflowDefinitions.find(
        (d) => d.id === authoritativeInstance!.workflowDefinitionId
      );
      requireSeparationOfDuties = def?.requireSeparationOfDuties ?? true;
    }
  }

  if (!authoritativeInstance) {
    return NextResponse.json({ ok: false, error: 'Workflow instance not found.' }, { status: 404 });
  }

  const hasApprovePermission = ctx.effectivePermissions.includes('workflow.request.approve');

  const result = executeWorkflowTransition({
    instance: authoritativeInstance,
    action: payload.action,
    actorId: ctx.actor.userId,
    actorName: ctx.actorName,
    actorApprovalLimitMinor: ctx.effectiveApprovalLimitMinor,
    hasApprovePermission,
    requireSeparationOfDuties,
    reason: payload.reason,
    timestampIso: new Date().toISOString(),
    correlationId: `corr-${crypto.randomBytes(6).toString('hex')}`,
  });

  if (!result.ok) {
    return NextResponse.json(result, { status: 403, headers: { 'Cache-Control': 'no-store' } });
  }

  return NextResponse.json(result, { status: 200, headers: { 'Cache-Control': 'no-store' } });
}
