import firebaseConfig from '../../firebase-applet-config.json';
import {
  extractBearerToken,
  verifyFirebaseIdToken,
  type VerifiedFirebaseToken,
} from './auth-guard';
import {
  buildDemoSeedData,
  DEMO_PERSONAS,
  type TenantWorkspaceDataset,
} from '../erp/demo-data';
import { ALL_PERMISSION_KEYS } from '../erp/permissions';
import type { AuthActorContext } from '../erp/authorization';
import type {
  OrganizationMembership,
  RoleDefinition,
} from '../erp/types';

/**
 * Strict server-side allowlist of synthetic demonstration organizations.
 * NEVER rely on suffixes like `endsWith('-demo')` which can be abused to bypass auth.
 */
export const DEMO_TENANT_ALLOWLIST = new Set<string>([
  'org-abyssinia-demo',
  'org-riftvalley-demo',
]);

export const PLATFORM_ADMIN_EMAIL = 'yoftaheyoseph5@gmail.com';
const SAFE_SEGMENT_REGEX = /^[a-zA-Z0-9_-]{1,256}$/;
const SAFE_STORAGE_PATH_REGEX = /^orgs\/([a-zA-Z0-9_-]+)\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$/;

export interface ResolvedServerErpContext {
  mode: 'demo' | 'live';
  organizationId: string;
  actor: AuthActorContext;
  actorName: string;
  effectivePermissions: string[];
  effectiveApprovalLimitMinor: number;
  bearerToken?: string;
  demoDataset?: TenantWorkspaceDataset;
}

export type ServerContextResolution =
  | { ok: true; context: ResolvedServerErpContext }
  | { ok: false; status: 401 | 403; code: string; error: string };

interface FirestoreRestValue {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  timestampValue?: string;
  arrayValue?: { values?: FirestoreRestValue[] };
  mapValue?: { fields?: Record<string, FirestoreRestValue> };
}

interface FirestoreRestDoc {
  name?: string;
  fields?: Record<string, FirestoreRestValue>;
}

function decodeFirestoreValue(val: FirestoreRestValue | undefined): unknown {
  if (!val) return undefined;
  if (val.stringValue !== undefined) return val.stringValue;
  if (val.integerValue !== undefined) return Number.parseInt(val.integerValue, 10);
  if (val.doubleValue !== undefined) return val.doubleValue;
  if (val.booleanValue !== undefined) return val.booleanValue;
  if (val.timestampValue !== undefined) return val.timestampValue;
  if (val.arrayValue) {
    return (val.arrayValue.values ?? []).map(decodeFirestoreValue);
  }
  if (val.mapValue) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue.fields ?? {})) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  }
  return undefined;
}

export function decodeFirestoreDocument(doc: FirestoreRestDoc): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc.fields ?? {})) {
    out[k] = decodeFirestoreValue(v);
  }
  return out;
}

/**
 * Fetches an authoritative Firestore document via the Firestore REST API using the caller's
 * verified Firebase ID token. Firestore Security Rules evaluate under the caller's exact identity
 * (zero Admin SDK or IAM permissions required).
 */
export async function fetchFirestoreDocAsCaller(
  pathSegments: string[],
  bearerToken: string
): Promise<Record<string, unknown> | null> {
  if (pathSegments.length === 0 || pathSegments.length % 2 !== 0) {
    throw new Error('Invalid Firestore document path.');
  }
  for (const seg of pathSegments) {
    if (!SAFE_SEGMENT_REGEX.test(seg)) {
      throw new Error('Unsafe Firestore path segment.');
    }
  }

  const projectId = process.env.FIREBASE_PROJECT_ID || firebaseConfig.projectId;
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  const encodedPath = pathSegments.map(encodeURIComponent).join('/');
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents/${encodedPath}`;

  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${bearerToken}`,
      Accept: 'application/json',
    },
    cache: 'no-store',
  });

  if (res.status === 404 || res.status === 403) {
    return null;
  }
  if (!res.ok) {
    throw new Error(`Firestore authoritative read failed (${res.status}).`);
  }

  const json = (await res.json()) as FirestoreRestDoc;
  return decodeFirestoreDocument(json);
}

/**
 * Resolves the authoritative ERP caller identity, membership, active role, permissions,
 * and monetary approval limit strictly on the server.
 *
 * - Never trusts client-supplied `grantedPermissions`, `hasApprovePermission`, or `actorApprovalLimitMinor`.
 * - Demo mode is strictly confined to `DEMO_TENANT_ALLOWLIST` + valid `DEMO_PERSONAS`.
 * - Live mode always verifies RS256 Firebase ID token + `email_verified == true` and reads
 *   authoritative membership and role documents from Cloud Firestore under the caller's token.
 */
export async function resolveServerErpContext(input: {
  authorizationHeader: string | null;
  workspaceModeHeader: string | null;
  organizationId: string;
  demoPersonaId?: string;
  /** Optional dependency overrides strictly for deterministic unit tests */
  tokenVerifier?: (token: string) => Promise<VerifiedFirebaseToken>;
  docFetcher?: (segments: string[], token: string) => Promise<Record<string, unknown> | null>;
}): Promise<ServerContextResolution> {
  const isDemoRequested = input.workspaceModeHeader === 'demo';
  const isAllowlistedDemoOrg = DEMO_TENANT_ALLOWLIST.has(input.organizationId);

  // Strict Demo Sandbox Boundary: ONLY allowlisted synthetic demo orgs may use demo mode.
  if (isDemoRequested && isAllowlistedDemoOrg) {
    const persona = DEMO_PERSONAS.find((p) => p.userId === input.demoPersonaId);
    if (!persona) {
      return {
        ok: false,
        status: 401,
        code: 'UNAUTHENTICATED',
        error: 'Valid demonstration persona identifier is required in demonstration mode.',
      };
    }

    const seed = buildDemoSeedData();
    const demoDataset = seed[input.organizationId];
    if (!demoDataset) {
      return {
        ok: false,
        status: 403,
        code: 'TENANT_ISOLATION_DENIED',
        error: 'Target demonstration organization not found.',
      };
    }

    const allMemberships = Object.values(seed).flatMap((tenant) =>
      tenant.memberships.filter((m) => m.userId === persona.userId)
    );
    const rolesByOrg = Object.fromEntries(
      Object.entries(seed).map(([orgId, tenant]) => [orgId, tenant.roles])
    );

    const membership = demoDataset.memberships.find((m) => m.userId === persona.userId);
    const role = membership
      ? demoDataset.roles.find((r) => r.id === membership.roleId && r.status === 'active')
      : undefined;

    let effectivePermissions: string[] = [];
    let effectiveApprovalLimitMinor = 0;

    if (membership && membership.status === 'active' && role) {
      effectivePermissions = role.permissions;
      effectiveApprovalLimitMinor = Math.min(role.maxApprovalLimitMinor, membership.approvalLimitMinor);
    } else if (persona.isPlatformAdmin) {
      effectivePermissions = ALL_PERMISSION_KEYS;
      effectiveApprovalLimitMinor = 100_000_000_00;
    }

    return {
      ok: true,
      context: {
        mode: 'demo',
        organizationId: input.organizationId,
        actor: {
          userId: persona.userId,
          emailVerified: true,
          isPlatformAdmin: persona.isPlatformAdmin,
          memberships: allMemberships,
          rolesByOrg,
        },
        actorName: persona.displayName,
        effectivePermissions,
        effectiveApprovalLimitMinor,
        demoDataset,
      },
    };
  }

  // Live mode (or rejected demo attempt against non-allowlisted org): ALWAYS require verified Bearer token
  const bearer = extractBearerToken(input.authorizationHeader);
  if (!bearer) {
    return {
      ok: false,
      status: 401,
      code: 'UNAUTHENTICATED',
      error: 'Bearer authentication token is required for live organization operations.',
    };
  }

  let verified: VerifiedFirebaseToken;
  try {
    const verifyFn = input.tokenVerifier ?? verifyFirebaseIdToken;
    verified = await verifyFn(bearer);
  } catch (err) {
    return {
      ok: false,
      status: 401,
      code: 'UNAUTHENTICATED',
      error: err instanceof Error ? err.message : 'Invalid or expired authentication token.',
    };
  }

  if (!verified.emailVerified) {
    return {
      ok: false,
      status: 403,
      code: 'EMAIL_UNVERIFIED',
      error: 'Verified email identity is required for ERP operations.',
    };
  }

  const isPlatformAdmin = verified.email === PLATFORM_ADMIN_EMAIL;
  const fetchDoc = input.docFetcher ?? fetchFirestoreDocAsCaller;

  let rawMembership: Record<string, unknown> | null = null;
  let rawRole: Record<string, unknown> | null = null;
  try {
    rawMembership = await fetchDoc(
      ['organizationMemberships', `${input.organizationId}_${verified.uid}`],
      bearer
    );
    if (rawMembership && typeof rawMembership.roleId === 'string') {
      rawRole = await fetchDoc(
        ['organizations', input.organizationId, 'roles', rawMembership.roleId],
        bearer
      );
    }
  } catch (err) {
    return {
      ok: false,
      status: 403,
      code: 'TENANT_ISOLATION_DENIED',
      error: err instanceof Error ? err.message : 'Unable to verify authoritative tenant membership.',
    };
  }

  const memberships: OrganizationMembership[] = [];
  const rolesByOrg: Record<string, RoleDefinition[]> = {};

  let effectivePermissions: string[] = [];
  let effectiveApprovalLimitMinor = 0;

  if (rawMembership && rawMembership.organizationId === input.organizationId && rawMembership.userId === verified.uid) {
    const mem: OrganizationMembership = {
      id: String(rawMembership.id ?? `${input.organizationId}_${verified.uid}`),
      organizationId: String(rawMembership.organizationId),
      userId: String(rawMembership.userId),
      displayName: String(rawMembership.displayName ?? verified.name ?? 'ERP User'),
      roleId: String(rawMembership.roleId ?? ''),
      roleName: String(rawMembership.roleName ?? ''),
      isOrgAdmin: Boolean(rawMembership.isOrgAdmin),
      isHrAuthorized: Boolean(rawMembership.isHrAuthorized),
      scopeType: (rawMembership.scopeType as OrganizationMembership['scopeType']) ?? 'assigned',
      scopeId: typeof rawMembership.scopeId === 'string' ? rawMembership.scopeId : undefined,
      approvalLimitMinor: Number(rawMembership.approvalLimitMinor ?? 0),
      status: (rawMembership.status as OrganizationMembership['status']) ?? 'revoked',
      createdAt: String(rawMembership.createdAt ?? ''),
      updatedAt: String(rawMembership.updatedAt ?? ''),
    };
    memberships.push(mem);

    if (rawRole && rawRole.organizationId === input.organizationId && rawRole.id === mem.roleId) {
      const role: RoleDefinition = {
        id: String(rawRole.id),
        organizationId: String(rawRole.organizationId),
        name: String(rawRole.name ?? ''),
        description: String(rawRole.description ?? ''),
        isSystem: Boolean(rawRole.isSystem),
        isPlatformLevel: Boolean(rawRole.isPlatformLevel),
        status: (rawRole.status as RoleDefinition['status']) ?? 'inactive',
        permissions: Array.isArray(rawRole.permissions)
          ? rawRole.permissions.filter((p): p is string => typeof p === 'string')
          : [],
        maxApprovalLimitMinor: Number(rawRole.maxApprovalLimitMinor ?? 0),
        createdBy: String(rawRole.createdBy ?? ''),
        createdAt: String(rawRole.createdAt ?? ''),
        updatedAt: String(rawRole.updatedAt ?? ''),
      };
      rolesByOrg[input.organizationId] = [role];

      if (mem.status === 'active' && role.status === 'active') {
        effectivePermissions = role.permissions;
        effectiveApprovalLimitMinor = Math.min(role.maxApprovalLimitMinor, mem.approvalLimitMinor);
      }
    }
  } else if (isPlatformAdmin) {
    effectivePermissions = ALL_PERMISSION_KEYS;
    effectiveApprovalLimitMinor = 100_000_000_00;
  }

  return {
    ok: true,
    context: {
      mode: 'live',
      organizationId: input.organizationId,
      actor: {
        userId: verified.uid,
        emailVerified: true,
        isPlatformAdmin,
        memberships,
        rolesByOrg,
      },
      actorName: verified.name || verified.email.split('@')[0] || 'ERP User',
      effectivePermissions,
      effectiveApprovalLimitMinor,
      bearerToken: bearer,
    },
  };
}

/**
 * Validates that a document object-storage path is strictly confined to the target organization
 * with zero path traversal (`..`), zero `javascript:`/`data:` schemes, and zero cross-tenant references.
 */
export function isSafeDocumentStoragePath(organizationId: string, storagePath: string): boolean {
  if (!storagePath || storagePath.length > 300 || storagePath.includes('..')) {
    return false;
  }
  const match = SAFE_STORAGE_PATH_REGEX.exec(storagePath);
  if (!match) return false;
  return match[1] === organizationId;
}

/**
 * Neutralizes CSV formula injection (including leading whitespace before =, +, -, @, tab, or CR)
 * and applies RFC 4180 quoting.
 */
export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const neutralized = /^[\s]*[=+\-@]|^[\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

