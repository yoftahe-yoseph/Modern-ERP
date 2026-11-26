import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ALL_PERMISSION_KEYS } from './lib/erp/permissions';

/**
 * Firestore Security Rules Verification Suite (Hardened Negative Policy Assertions).
 *
 * Verifies firestore.rules enforces strict multi-tenant isolation, anti-escalation,
 * unconditional Separation of Duties & terminal locks, RBAC-gated subcollections,
 * cross-org notification guards, and confined document metadata access.
 */
const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');
const rulesText = fs.readFileSync(rulesPath, 'utf8');
const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8'));

test('Rules Version 2 and Global Default-Deny Safety Net are enforced first', () => {
  assert.match(rulesText, /^rules_version\s*=\s*'2';/);
  assert.match(rulesText, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
});

test('Email Spoofing Guard: isPlatformAdmin and writes mandate email_verified == true', () => {
  assert.match(
    rulesText,
    /function isVerified\(\)\s*\{\s*return isSignedIn\(\) && request\.auth\.token\.email_verified == true;\s*\}/
  );
  assert.match(rulesText, /function isPlatformAdmin\(\)\s*\{\s*return isVerified\(\)/);
});

test('PII Split-Collection Isolation: /users/{userId}/private restricts access to owner or platform admin', () => {
  assert.match(
    rulesText,
    /match \/private\/\{docId\}\s*\{\s*allow get: if isValidId\(userId\) && isValidId\(docId\) && \(isOwner\(userId\) \|\| isPlatformAdmin\(\)\);/
  );
});

test('Tenant Isolation Master Gate validates active membership in organizationMemberships', () => {
  assert.match(rulesText, /function hasActiveMembership\(orgId\)/);
  assert.match(rulesText, /membershipDoc\(orgId\)\.data\.status == 'active'/);
  assert.match(rulesText, /membershipDoc\(orgId\)\.data\.organizationId == orgId/);
});

test('Role Permission Catalog Allowlist guards 100% of permissions array elements (no unguarded tail)', () => {
  assert.match(rulesText, /function validPermissionKeys\(\)/);
  assert.match(rulesText, /data\.permissions\.toSet\(\)\.hasOnly\(validPermissionKeys\(\)\)/);
  for (const key of ALL_PERMISSION_KEYS) {
    assert.ok(rulesText.includes(`'${key}'`), `Permission key missing from firestore.rules allowlist: ${key}`);
  }
});

test('Anti-Escalation: Org Admins cannot grant permissions or approval limits exceeding their own active role', () => {
  assert.match(
    rulesText,
    /incoming\(\)\.permissions\.toSet\(\)\.difference\(activeRoleDoc\(organizationId\)\.data\.permissions\.toSet\(\)\)\.size\(\) == 0/
  );
  assert.match(
    rulesText,
    /incoming\(\)\.maxApprovalLimitMinor <= activeRoleDoc\(organizationId\)\.data\.maxApprovalLimitMinor/
  );
  assert.match(rulesText, /incoming\(\)\.isPlatformLevel == false/);
});

test('Anti-Escalation: Membership writes enforce role integrity, boolean-gate alignment, approval cap, and no self-modification', () => {
  assert.match(rulesText, /function isValidNonPlatformRoleAssignment\(orgId, data\)/);
  assert.match(rulesText, /data\.approvalLimitMinor <= roleDoc\(orgId, data\.roleId\)\.data\.maxApprovalLimitMinor/);
  assert.match(
    rulesText,
    /data\.isOrgAdmin == \('security\.roles\.manage' in roleDoc\(orgId, data\.roleId\)\.data\.permissions\)/
  );
  assert.match(
    rulesText,
    /data\.isHrAuthorized == \('hr\.confidential\.view' in roleDoc\(orgId, data\.roleId\)\.data\.permissions\)/
  );
  assert.match(rulesText, /existing\(\)\.userId != request\.auth\.uid/);
  // Bootstrap fallback strictly gated so owner cannot overwrite after initial role seed
  assert.match(rulesText, /!exists\(\/databases\/\$\(database\)\/documents\/organizations\/\$\(organizationId\)\/roles\/role-company-owner\)/);
});

test('Subcollection RBAC: auditEvents read/list requires audit.events.view and forbids update/delete', () => {
  const auditBlockMatch = rulesText.match(/match \/auditEvents\/\{eventId\}[\s\S]*?\n\s*\}/);
  assert.ok(auditBlockMatch, 'auditEvents match block must exist');
  assert.match(auditBlockMatch[0], /hasOrgPermission\(organizationId, 'audit\.events\.view'\)/);
  assert.match(auditBlockMatch[0], /allow update, delete: if false;/);
});

test('Subcollection RBAC: journalEntries require finance permissions and unconditionally lock posted/reversed entries', () => {
  const journalBlockMatch = rulesText.match(/match \/journalEntries\/\{entryId\}[\s\S]*?\n\s*\}/);
  assert.ok(journalBlockMatch, 'journalEntries match block must exist');
  assert.match(journalBlockMatch[0], /hasOrgPermission\(organizationId, 'finance\.invoice\.view'\)/);
  assert.match(journalBlockMatch[0], /hasOrgPermission\(organizationId, 'finance\.invoice\.create'\)/);
  assert.match(journalBlockMatch[0], /hasOrgPermission\(organizationId, 'finance\.journal\.post'\)/);
  assert.match(journalBlockMatch[0], /existing\(\)\.status != 'posted'/);
  assert.match(journalBlockMatch[0], /existing\(\)\.status != 'reversed'/);
  assert.match(rulesText, /data\.totalCreditMinor is int && data\.totalCreditMinor == data\.totalDebitMinor/);
});

test('Workflow Separation of Duties & Terminal State Lock enforced unconditionally (even for Platform Admin)', () => {
  const wfBlockMatch = rulesText.match(/match \/workflowInstances\/\{instanceId\}[\s\S]*?\n\s*\}/);
  assert.ok(wfBlockMatch, 'workflowInstances match block must exist');
  assert.match(wfBlockMatch[0], /hasOrgPermission\(organizationId, 'workflow\.request\.view'\)/);
  assert.match(wfBlockMatch[0], /hasOrgPermission\(organizationId, 'workflow\.request\.submit'\)/);
  assert.match(wfBlockMatch[0], /hasOrgPermission\(organizationId, 'workflow\.request\.approve'\)/);
  assert.match(wfBlockMatch[0], /existing\(\)\.requesterId != request\.auth\.uid/);
  assert.match(wfBlockMatch[0], /!\(existing\(\)\.status in \['approved', 'rejected', 'cancelled', 'completed'\]\)/);
  assert.match(wfBlockMatch[0], /incoming\(\)\.status in \['draft', 'submitted'\]/);
  assert.match(wfBlockMatch[0], /membershipDoc\(organizationId\)\.data\.approvalLimitMinor >= existing\(\)\.amountMinor/);
  assert.match(wfBlockMatch[0], /activeRoleDoc\(organizationId\)\.data\.maxApprovalLimitMinor >= existing\(\)\.amountMinor/);
});

test('Confidential HR collection isolated behind isHrAuthorized gate (not general org membership)', () => {
  const hrBlockMatch = rulesText.match(/match \/hrConfidential\/\{employeeId\}[\s\S]*?\n\s*\}/);
  assert.ok(hrBlockMatch, 'hrConfidential match block must exist');
  assert.match(hrBlockMatch[0], /isHrAuthorized\(organizationId\)/);
  assert.doesNotMatch(hrBlockMatch[0], /hasActiveMembership\(organizationId\)/);
});

test('Cross-Org Notification Injection Guard verifies target recipient belongs to incoming organization', () => {
  const notifBlockMatch = rulesText.match(/match \/notifications\/\{notificationId\}[\s\S]*?\n\s*\}/);
  assert.ok(notifBlockMatch, 'notifications match block must exist');
  assert.match(
    notifBlockMatch[0],
    /exists\(\/databases\/\$\(database\)\/documents\/organizationMemberships\/\$\(incoming\(\)\.organizationId \+ '_' \+ incoming\(\)\.userId\)\)/
  );
  assert.match(
    notifBlockMatch[0],
    /get\(\/databases\/\$\(database\)\/documents\/organizationMemberships\/\$\(incoming\(\)\.organizationId \+ '_' \+ incoming\(\)\.userId\)\)\.data\.status == 'active'/
  );
});

test('Document Metadata rules confine storagePath to organizationId, gate confidential docs on HR, and forbid hard deletes', () => {
  const docBlockMatch = rulesText.match(/match \/documents\/\{documentId\}[\s\S]*?\n\s*\}/);
  assert.ok(docBlockMatch, 'documents match block must exist');
  assert.match(rulesText, /function isValidDocumentRecord\(data, orgId, docId\)/);
  assert.match(
    rulesText,
    /data\.storagePath\.matches\('\^orgs\/' \+ orgId \+ '\/\[a-zA-Z0-9_\\\\-\]\+\/\[a-zA-Z0-9_\\\\-\]\+\\\\\.\[a-zA-Z0-9\]\+\$'\)/
  );
  assert.match(docBlockMatch[0], /hasOrgPermission\(organizationId, 'documents\.view'\)/);
  assert.match(docBlockMatch[0], /hasOrgPermission\(organizationId, 'documents\.manage'\)/);
  assert.match(docBlockMatch[0], /existing\(\)\.isConfidential == false \|\| isHrAuthorized\(organizationId\)/);
  assert.match(docBlockMatch[0], /allow delete: if false;/);
});

test('All collections declared in firebase-blueprint.json have explicit match blocks in firestore.rules', () => {
  const expectedSegments = [
    'match /users/{userId}',
    'match /private/{docId}',
    'match /organizations/{organizationId}',
    'match /organizationMemberships/{membershipId}',
    'match /members/{memberId}',
    'match /branches/{branchId}',
    'match /departments/{departmentId}',
    'match /roles/{roleId}',
    'match /workflowDefinitions/{workflowId}',
    'match /workflowInstances/{instanceId}',
    'match /auditEvents/{eventId}',
    'match /journalEntries/{entryId}',
    'match /hrConfidential/{employeeId}',
    'match /documents/{documentId}',
    'match /notifications/{notificationId}',
    'match /suppliers/{supplierId}',
    'match /purchaseRequisitions/{requisitionId}',
    'match /purchaseOrders/{poId}',
    'match /goodsReceipts/{grnId}',
    'match /stockItems/{skuId}',
    'match /stockMovements/{movementId}',
    'match /supplierInvoices/{invoiceId}',
    'match /supplierPayments/{paymentId}',
    'match /idempotencyKeys/{keyId}',
  ];
  for (const segment of expectedSegments) {
    assert.ok(rulesText.includes(segment), `Missing security rule block: ${segment}`);
  }
  assert.ok(Object.keys(blueprint.firestore).length >= 23);
});

test('P2P Firestore Rules enforce SoD, 3-Way Match guard, append-only ledgers, and atomic cross-document invariants', () => {
  // Append-only immutability on goodsReceipts, stockMovements, supplierPayments, idempotencyKeys
  for (const col of ['goodsReceipts', 'stockMovements', 'supplierPayments', 'idempotencyKeys']) {
    const match = rulesText.match(new RegExp(`match \\/${col}\\/\\{[^}]+\\}[\\s\\S]*?\\n\\s*\\}`));
    assert.ok(match, `${col} match block must exist`);
    assert.match(match[0], /allow update, delete: if false;/);
  }

  // Purchase Requisitions: unconditional SoD & monetary cap
  const prBlock = rulesText.match(/match \/purchaseRequisitions\/\{requisitionId\}[\s\S]*?\n\s*\}/);
  assert.ok(prBlock, 'purchaseRequisitions match block must exist');
  assert.match(prBlock[0], /existing\(\)\.requesterId != request\.auth\.uid/);
  assert.match(prBlock[0], /membershipDoc\(organizationId\)\.data\.approvalLimitMinor >= existing\(\)\.totalMinor/);

  // Supplier Invoices: 3-way match guard before approval, unconditional SoD, and atomic GL journal check on post
  const invBlock = rulesText.match(/match \/supplierInvoices\/\{invoiceId\}[\s\S]*?\n\s*\}/);
  assert.ok(invBlock, 'supplierInvoices match block must exist');
  assert.match(invBlock[0], /existing\(\)\.threeWayMatchMatched == true/);
  assert.match(invBlock[0], /existing\(\)\.createdBy != request\.auth\.uid/);
  assert.match(invBlock[0], /existsAfter\(\/databases\/\$\(database\)\/documents\/organizations\/\$\(organizationId\)\/journalEntries\/\$\(incoming\(\)\.journalEntryId\)\)/);
});

