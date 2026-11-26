import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateAuthorization,
  evaluateRoleAssignmentGuard,
  sanitizeExportRows,
  type AuthActorContext,
} from './authorization';
import { buildDemoSeedData } from './demo-data';

function makeDemoActor(userId: string, options?: { emailVerified?: boolean; isPlatformAdmin?: boolean }): AuthActorContext {
  const seed = buildDemoSeedData();
  const memberships = Object.values(seed).flatMap((t) =>
    t.memberships.filter((m) => m.userId === userId)
  );
  const rolesByOrg = Object.fromEntries(
    Object.entries(seed).map(([orgId, t]) => [orgId, t.roles])
  );
  return {
    userId,
    emailVerified: options?.emailVerified ?? true,
    isPlatformAdmin: options?.isPlatformAdmin ?? false,
    memberships,
    rolesByOrg,
  };
}

test('denies unauthenticated actor by default', () => {
  const decision = evaluateAuthorization(null, {
    organizationId: 'org-abyssinia-demo',
    permission: 'finance.invoice.view',
  });
  assert.equal(decision.allowed, false);
  assert.equal(decision.code, 'UNAUTHENTICATED');
});

test('denies unverified email identity even if membership exists', () => {
  const actor = makeDemoActor('demo-owner-01', { emailVerified: false });
  const decision = evaluateAuthorization(actor, {
    organizationId: 'org-abyssinia-demo',
    permission: 'organization.settings.view',
  });
  assert.equal(decision.allowed, false);
  assert.equal(decision.code, 'EMAIL_UNVERIFIED');
});

test('enforces strict tenant isolation against cross-organization ID manipulation', () => {
  // Selamawit belongs ONLY to org-abyssinia-demo, NOT org-riftvalley-demo
  const actor = makeDemoActor('demo-finance-02');
  const ownOrgDecision = evaluateAuthorization(actor, {
    organizationId: 'org-abyssinia-demo',
    permission: 'finance.invoice.view',
  });
  assert.equal(ownOrgDecision.allowed, true);

  const crossOrgDecision = evaluateAuthorization(actor, {
    organizationId: 'org-riftvalley-demo',
    permission: 'finance.invoice.view',
  });
  assert.equal(crossOrgDecision.allowed, false);
  assert.equal(crossOrgDecision.code, 'TENANT_ISOLATION_DENIED');
});

test('enforces branch and department attribute-based scopes', () => {
  // Yonas (Warehouse Officer) is scoped strictly to branch 'br-adama-plant'
  const actor = makeDemoActor('demo-warehouse-05');

  const adamaDecision = evaluateAuthorization(actor, {
    organizationId: 'org-abyssinia-demo',
    permission: 'inventory.stock.transfer',
    targetScopeType: 'branch',
    targetScopeId: 'br-adama-plant',
  });
  assert.equal(adamaDecision.allowed, true);

  const addisDecision = evaluateAuthorization(actor, {
    organizationId: 'org-abyssinia-demo',
    permission: 'inventory.stock.transfer',
    targetScopeType: 'branch',
    targetScopeId: 'br-addis-hq',
  });
  assert.equal(addisDecision.allowed, false);
  assert.equal(addisDecision.code, 'SCOPE_MISMATCH');
});

test('enforces revoked membership and approval spending limits', () => {
  const actor = makeDemoActor('demo-finance-02'); // ETB 5,000,000.00 limit

  const withinLimit = evaluateAuthorization(actor, {
    organizationId: 'org-abyssinia-demo',
    permission: 'procurement.purchase.approve',
    amountMinor: 2_500_000_00,
  });
  assert.equal(withinLimit.allowed, true);

  const overLimit = evaluateAuthorization(actor, {
    organizationId: 'org-abyssinia-demo',
    permission: 'procurement.purchase.approve',
    amountMinor: 6_000_000_00,
  });
  assert.equal(overLimit.allowed, false);
  assert.equal(overLimit.code, 'APPROVAL_LIMIT_EXCEEDED');

  // Revoke membership
  actor.memberships[0].status = 'revoked';
  const revokedDecision = evaluateAuthorization(actor, {
    organizationId: 'org-abyssinia-demo',
    permission: 'finance.invoice.view',
  });
  assert.equal(revokedDecision.allowed, false);
  assert.equal(revokedDecision.code, 'MEMBERSHIP_INACTIVE');
});

test('blocks separation-of-duties violation even for privileged users', () => {
  const actor = makeDemoActor('demo-owner-01', { isPlatformAdmin: true });
  const decision = evaluateAuthorization(actor, {
    organizationId: 'org-abyssinia-demo',
    permission: 'workflow.request.approve',
    requesterId: 'demo-owner-01',
    requireSeparationOfDuties: true,
  });
  assert.equal(decision.allowed, false);
  assert.equal(decision.code, 'SEPARATION_OF_DUTIES_VIOLATION');
});

test('blocks self-privilege escalation and org admin assigning platform-level roles', () => {
  const seed = buildDemoSeedData()['org-abyssinia-demo'];
  const platformRole = seed.roles.find((r) => r.isPlatformLevel)!;
  const financeMgrRole = seed.roles.find((r) => r.id === 'role-finance-mgr')!;

  const selfEscalation = evaluateRoleAssignmentGuard({
    actorIsPlatformAdmin: false,
    actorUserId: 'demo-owner-01',
    targetUserId: 'demo-owner-01',
    targetRole: financeMgrRole,
    actorPermissions: financeMgrRole.permissions,
    requestedApprovalLimitMinor: 1_000_000_00,
  });
  assert.equal(selfEscalation.allowed, false);

  const platformEscalation = evaluateRoleAssignmentGuard({
    actorIsPlatformAdmin: false,
    actorUserId: 'demo-owner-01',
    targetUserId: 'demo-finance-02',
    targetRole: platformRole,
    actorPermissions: platformRole.permissions,
    requestedApprovalLimitMinor: 1_000_000_00,
  });
  assert.equal(platformEscalation.allowed, false);
});

test('strips confidential HR/payroll fields from exports when caller lacks hr.confidential.view', () => {
  const rows = [
    { employeeCode: 'EMP-01', displayName: 'Abebe', baseSalaryMinor: 2_500_000, tinNumber: '0011223344', department: 'Finance' },
  ];

  const redacted = sanitizeExportRows(rows, ['reports.export', 'hr.employee.view']);
  assert.equal('baseSalaryMinor' in redacted[0], false);
  assert.equal('tinNumber' in redacted[0], false);
  assert.equal(redacted[0].employeeCode, 'EMP-01');

  const full = sanitizeExportRows(rows, ['reports.export', 'hr.confidential.view']);
  assert.equal(full[0].baseSalaryMinor, 2_500_000);
});
