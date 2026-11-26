import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { validateJournalDraft } from '@/lib/erp/finance';
import { evaluateAuthorization } from '@/lib/erp/authorization';
import { CreateJournalEntrySchema } from '@/lib/erp/schemas';
import { checkRateLimit, sanitizeRateKey } from '@/lib/server/auth-guard';
import { resolveServerErpContext } from '@/lib/server/erp-server-auth';

const ValidateJournalPayloadSchema = CreateJournalEntrySchema.extend({
  demoPersonaId: z.string().trim().max(64).optional(),
  periods: z
    .array(
      z.object({
        id: z.string(),
        organizationId: z.string(),
        code: z.string(),
        name: z.string(),
        startDate: z.string(),
        endDate: z.string(),
        status: z.enum(['open', 'closed', 'locked']),
      })
    )
    .max(60),
  processedIdempotencyKeys: z.array(z.string().max(128)).max(500).optional().default([]),
});

export async function POST(req: NextRequest) {
  const clientIp = sanitizeRateKey(req.headers.get('x-forwarded-for'));
  const rate = checkRateLimit(`finance-validate:${clientIp}`, 60, 60_000);
  if (!rate.allowed) {
    return NextResponse.json(
      { valid: false, errors: ['Rate limit exceeded.'] },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds), 'Cache-Control': 'no-store' } }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ valid: false, errors: ['Invalid JSON payload.'] }, { status: 400 });
  }

  const parsed = ValidateJournalPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { valid: false, errors: parsed.error.issues.map((i) => i.message) },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const resolved = await resolveServerErpContext({
    authorizationHeader: req.headers.get('authorization'),
    workspaceModeHeader: req.headers.get('x-erp-workspace-mode'),
    organizationId: data.organizationId,
    demoPersonaId: data.demoPersonaId,
  });

  if (!resolved.ok) {
    return NextResponse.json(
      { valid: false, code: resolved.code, errors: [resolved.error] },
      { status: resolved.status, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  // Enforce tenant membership + finance.invoice.create RBAC permission on server
  const authz = evaluateAuthorization(resolved.context.actor, {
    organizationId: data.organizationId,
    permission: 'finance.invoice.create',
  });
  if (!authz.allowed) {
    return NextResponse.json(
      { valid: false, code: authz.code, errors: [authz.reason] },
      { status: 403, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  // Reject cross-organization fiscal period injection
  const hasCrossTenantPeriod = data.periods.some((p) => p.organizationId !== data.organizationId);
  if (hasCrossTenantPeriod) {
    return NextResponse.json(
      {
        valid: false,
        code: 'TENANT_ISOLATION_DENIED',
        errors: ['Tenant isolation violation: fiscal periods must belong to the target organization.'],
      },
      { status: 403, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  // In demo mode, prefer authoritative server-seeded fiscal periods so client cannot forge an open status on a closed period
  const authoritativePeriods =
    resolved.context.mode === 'demo' && resolved.context.demoDataset
      ? resolved.context.demoDataset.fiscalPeriods
      : data.periods;

  const result = validateJournalDraft(
    data,
    authoritativePeriods,
    new Set(data.processedIdempotencyKeys)
  );

  return NextResponse.json(result, {
    status: result.valid ? 200 : 422,
    headers: { 'Cache-Control': 'no-store' },
  });
}
