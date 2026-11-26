import type { AuthorizationScopeType, OrganizationMembership, RoleDefinition } from './types';

export interface AuthActorContext {
  userId: string;
  emailVerified: boolean;
  isPlatformAdmin: boolean;
  memberships: OrganizationMembership[];
  rolesByOrg: Record<string, RoleDefinition[]>;
}

export interface AuthorizationRequest {
  organizationId: string;
  permission: string;
  targetScopeType?: AuthorizationScopeType;
  targetScopeId?: string;
  amountMinor?: number;
  requesterId?: string;
  requireSeparationOfDuties?: boolean;
}

export interface AuthorizationDecision {
  allowed: boolean;
  reason: string;
  code:
    | 'ALLOWED'
    | 'UNAUTHENTICATED'
    | 'EMAIL_UNVERIFIED'
    | 'TENANT_ISOLATION_DENIED'
    | 'MEMBERSHIP_INACTIVE'
    | 'ROLE_NOT_FOUND_OR_INACTIVE'
    | 'PERMISSION_DENIED'
    | 'SCOPE_MISMATCH'
    | 'APPROVAL_LIMIT_EXCEEDED'
    | 'SEPARATION_OF_DUTIES_VIOLATION';
  effectiveRoleName?: string;
  effectiveApprovalLimitMinor?: number;
}

/**
 * Deny-by-default hybrid RBAC + ABAC authorization evaluator.
 * Shared by trusted Next.js API routes and domain services so UI checks mirror server enforcement.
 */
export function evaluateAuthorization(
  actor: AuthActorContext | null | undefined,
  req: AuthorizationRequest
): AuthorizationDecision {
  if (!actor || !actor.userId) {
    return { allowed: false, code: 'UNAUTHENTICATED', reason: 'Authentication is required.' };
  }

  if (!actor.emailVerified) {
    return { allowed: false, code: 'EMAIL_UNVERIFIED', reason: 'Verified email identity is required for ERP operations.' };
  }

  const membership = actor.memberships.find((m) => m.organizationId === req.organizationId);

  // Even platform admins must respect explicit separation of duties on workflow approvals
  if (req.requireSeparationOfDuties && req.requesterId && req.requesterId === actor.userId) {
    return {
      allowed: false,
      code: 'SEPARATION_OF_DUTIES_VIOLATION',
      reason: 'Separation-of-duties policy prohibits approving or deciding your own request.',
    };
  }

  if (!membership) {
    if (actor.isPlatformAdmin) {
      return {
        allowed: true,
        code: 'ALLOWED',
        reason: 'Authorized via verified Platform Administrator governance scope.',
        effectiveRoleName: 'Platform Administrator',
        effectiveApprovalLimitMinor: 100_000_000_00,
      };
    }
    return {
      allowed: false,
      code: 'TENANT_ISOLATION_DENIED',
      reason: `Access denied: user does not hold membership in organization '${req.organizationId}'.`,
    };
  }

  if (membership.status !== 'active') {
    return {
      allowed: false,
      code: 'MEMBERSHIP_INACTIVE',
      reason: `Organization membership is currently '${membership.status}'.`,
    };
  }

  const orgRoles = actor.rolesByOrg[req.organizationId] ?? [];
  const role = orgRoles.find((r) => r.id === membership.roleId);
  if (!role || role.status !== 'active') {
    return {
      allowed: false,
      code: 'ROLE_NOT_FOUND_OR_INACTIVE',
      reason: 'Assigned role does not exist or has been deactivated.',
    };
  }

  if (!role.permissions.includes(req.permission)) {
    return {
      allowed: false,
      code: 'PERMISSION_DENIED',
      reason: `Role '${role.name}' does not grant required permission '${req.permission}'.`,
      effectiveRoleName: role.name,
    };
  }

  // Attribute-based scope check
  if (
    membership.scopeType !== 'organization' &&
    req.targetScopeType &&
    req.targetScopeId
  ) {
    if (membership.scopeType !== req.targetScopeType || membership.scopeId !== req.targetScopeId) {
      return {
        allowed: false,
        code: 'SCOPE_MISMATCH',
        reason: `Access restricted to ${membership.scopeType} scope '${membership.scopeId ?? 'unassigned'}'.`,
        effectiveRoleName: role.name,
      };
    }
  }

  // Monetary approval limit enforcement (minimum of role cap and member-specific limit)
  const effectiveLimit = Math.min(role.maxApprovalLimitMinor, membership.approvalLimitMinor);
  if (typeof req.amountMinor === 'number' && req.amountMinor > effectiveLimit) {
    return {
      allowed: false,
      code: 'APPROVAL_LIMIT_EXCEEDED',
      reason: `Transaction amount exceeds authorized approval limit (${(effectiveLimit / 100).toLocaleString()}).`,
      effectiveRoleName: role.name,
      effectiveApprovalLimitMinor: effectiveLimit,
    };
  }

  return {
    allowed: true,
    code: 'ALLOWED',
    reason: 'Authorized.',
    effectiveRoleName: role.name,
    effectiveApprovalLimitMinor: effectiveLimit,
  };
}

export interface RoleChangeGuardInput {
  actorIsPlatformAdmin: boolean;
  actorUserId: string;
  targetUserId: string;
  targetRole: RoleDefinition;
  actorPermissions: string[];
  requestedApprovalLimitMinor: number;
}

/**
 * Prevents privilege escalation:
 * 1. Normal Org Admins cannot assign platform-level roles.
 * 2. Users cannot escalate their own role or approval limit.
 * 3. Non-platform admins cannot assign a role granting permissions they do not possess.
 */
export function evaluateRoleAssignmentGuard(input: RoleChangeGuardInput): { allowed: boolean; reason: string } {
  if (!input.actorIsPlatformAdmin && input.actorUserId === input.targetUserId) {
    return {
      allowed: false,
      reason: 'Self-privilege modification is blocked. Another authorized administrator must modify your assignment.',
    };
  }

  if (input.targetRole.isPlatformLevel && !input.actorIsPlatformAdmin) {
    return {
      allowed: false,
      reason: 'Organization administrators cannot assign platform-level roles.',
    };
  }

  if (input.targetRole.status !== 'active') {
    return {
      allowed: false,
      reason: 'Cannot assign an inactive or deactivated role.',
    };
  }

  if (!input.actorIsPlatformAdmin) {
    const unauthorizedPerms = input.targetRole.permissions.filter((p) => !input.actorPermissions.includes(p));
    if (unauthorizedPerms.length > 0) {
      return {
        allowed: false,
        reason: `Privilege escalation blocked: cannot grant permissions you do not hold (${unauthorizedPerms.slice(0, 3).join(', ')}).`,
      };
    }
  }

  if (input.requestedApprovalLimitMinor > input.targetRole.maxApprovalLimitMinor) {
    return {
      allowed: false,
      reason: 'Assigned approval limit cannot exceed the selected role maximum approval cap.',
    };
  }

  return { allowed: true, reason: 'Role assignment permitted.' };
}

const CONFIDENTIAL_FIELDS = new Set([
  'basesalaryminor',
  'salary',
  'netpayminor',
  'tinnumber',
  'bankaccount',
  'bankaccountnumber',
  'iban',
  'nationalid',
  'ssn',
  'email',
  'phone',
  'address',
]);

/**
 * Strips confidential HR/payroll/PII fields from CSV/report exports unless the caller
 * explicitly holds `hr.confidential.view` (matching Firestore isHrAuthorized policy).
 */
export function sanitizeExportRows<T extends Record<string, unknown>>(
  rows: T[],
  grantedPermissions: string[]
): Record<string, unknown>[] {
  const allowConfidential = grantedPermissions.includes('hr.confidential.view');

  return rows.map((row) => {
    const clean: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
      if (!allowConfidential && CONFIDENTIAL_FIELDS.has(key.toLowerCase())) {
        continue;
      }
      clean[key] = value;
    }
    return clean;
  });
}
