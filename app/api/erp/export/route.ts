import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { sanitizeExportRows } from '@/lib/erp/authorization';
import { SafeIdSchema } from '@/lib/erp/schemas';
import { checkRateLimit, sanitizeRateKey } from '@/lib/server/auth-guard';
import { escapeCsvCell, resolveServerErpContext } from '@/lib/server/erp-server-auth';

/**
 * Notice: client NEVER supplies authoritative `grantedPermissions` — effective export
 * and confidential HR permissions are resolved strictly on the server.
 */
const ExportPayloadSchema = z.object({
  organizationId: SafeIdSchema,
  datasetName: z.string().trim().min(2).max(64),
  demoPersonaId: z.string().trim().max(64).optional(),
  rows: z.array(z.record(z.string(), z.unknown())).max(1000),
});


export async function POST(req: NextRequest) {
  const clientIp = sanitizeRateKey(req.headers.get('x-forwarded-for'));
  const rate = checkRateLimit(`erp-export:${clientIp}`, 20, 60_000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: 'Export rate limit exceeded.' },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds), 'Cache-Control': 'no-store' } }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400 });
  }

  const parsed = ExportPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid export request.' }, { status: 400 });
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
      { error: resolved.error, code: resolved.code },
      { status: resolved.status, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  // Strictly use server-resolved permissions (never trust client-supplied permissions!)
  const serverPermissions = resolved.context.effectivePermissions;
  const hasExportPerm =
    serverPermissions.includes('reports.export') ||
    serverPermissions.includes('audit.events.export');

  if (!hasExportPerm) {
    return NextResponse.json(
      {
        code: 'PERMISSION_DENIED',
        error: 'Export denied: active server-verified role lacks reports.export or audit.events.export permission.',
      },
      { status: 403, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const safeFilename = data.datasetName.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'export';
  const sanitizedRows = sanitizeExportRows(data.rows, serverPermissions);

  const responseHeaders = {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${safeFilename}.csv"`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };

  if (sanitizedRows.length === 0) {
    return new NextResponse('', { status: 200, headers: responseHeaders });
  }

  const headers = Array.from(new Set(sanitizedRows.flatMap((r) => Object.keys(r))));
  const csvLines = [
    headers.map(escapeCsvCell).join(','),
    ...sanitizedRows.map((row) => headers.map((h) => escapeCsvCell(row[h])).join(',')),
  ];

  return new NextResponse(csvLines.join('\n'), {
    status: 200,
    headers: responseHeaders,
  });
}
