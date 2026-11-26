import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { evaluateAuthorization } from '@/lib/erp/authorization';
import { SafeIdSchema } from '@/lib/erp/schemas';
import { checkRateLimit, sanitizeRateKey } from '@/lib/server/auth-guard';
import { resolveServerErpContext } from '@/lib/server/erp-server-auth';

const AuthorizePayloadSchema = z.object({
  organizationId: SafeIdSchema,
  permission: z.string().trim().min(3).max(80),
  targetScopeType: z
    .enum(['organization', 'legal_entity', 'branch', 'department', 'warehouse', 'project', 'assigned'])
    .optional(),
  targetScopeId: z.string().trim().max(128).optional(),
  amountMinor: z.number().int().min(0).optional(),
  requesterId: z.string().trim().max(128).optional(),
  requireSeparationOfDuties: z.boolean().optional(),
  demoPersonaId: z.string().trim().max(64).optional(),
});

export async function POST(req: NextRequest) {
  const clientIp = sanitizeRateKey(req.headers.get('x-forwarded-for'));
  const rate = checkRateLimit(`authorize:${clientIp}`, 90, 60_000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: 'Rate limit exceeded.' },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds), 'Cache-Control': 'no-store' } }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request payload.' }, { status: 400 });
  }

  const parsed = AuthorizePayloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Validation failed.', issues: parsed.error.issues.map((i) => i.message) },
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
      { allowed: false, code: resolved.code, reason: resolved.error },
      { status: resolved.status, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const decision = evaluateAuthorization(resolved.context.actor, {
    organizationId: data.organizationId,
    permission: data.permission,
    targetScopeType: data.targetScopeType,
    targetScopeId: data.targetScopeId,
    amountMinor: data.amountMinor,
    requesterId: data.requesterId,
    requireSeparationOfDuties: data.requireSeparationOfDuties,
  });

  return NextResponse.json(
    {
      ...decision,
      mode: resolved.context.mode,
      verifiedUid: resolved.context.actor.userId,
    },
    { status: decision.allowed ? 200 : 403, headers: { 'Cache-Control': 'no-store' } }
  );
}
