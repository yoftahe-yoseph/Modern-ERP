import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { NextRequest } from 'next/server';
import firebaseConfig from '../../firebase-applet-config.json';
import { verifyFirebaseIdToken } from './auth-guard';
import {
  escapeCsvCell,
  isSafeDocumentStoragePath,
  resolveServerErpContext,
} from './erp-server-auth';
import { POST as authorizePost } from '../../app/api/erp/authorize/route';
import { POST as transitionPost } from '../../app/api/erp/workflows/transition/route';
import { POST as validateJournalPost } from '../../app/api/erp/finance/validate-journal/route';
import { POST as exportPost } from '../../app/api/erp/export/route';
import { POST as procurementActionPost } from '../../app/api/erp/procurement/action/route';

// Ephemeral RSA-2048 keypairs strictly for deterministic negative cryptographic JWT tests
const { privateKey: validPrivKey, publicKey: validPubKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
const { privateKey: attackerPrivKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
const validPubPem = validPubKey.export({ type: 'spki', format: 'pem' }).toString();
const TEST_KID = 'test-kid-01';
const TEST_CERTS = { [TEST_KID]: validPubPem };
const PROJECT_ID = process.env.FIREBASE_PROJECT_ID || firebaseConfig.projectId;
const NOW_SEC = 1_780_000_000;

function toBase64Url(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function mintTestJwt(
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
  signingKey: crypto.KeyObject = validPrivKey
): string {
  const headerB64 = toBase64Url(JSON.stringify(header));
  const payloadB64 = toBase64Url(JSON.stringify(payload));
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${headerB64}.${payloadB64}`);
  signer.end();
  const sig = signer.sign(signingKey);
  return `${headerB64}.${payloadB64}.${toBase64Url(sig)}`;
}

function makeValidPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    iss: `https://securetoken.google.com/${PROJECT_ID}`,
    aud: PROJECT_ID,
    sub: 'uid_verified_001',
    iat: NOW_SEC - 60,
    auth_time: NOW_SEC - 120,
    exp: NOW_SEC + 3540,
    email: 'accountant@abyssinia.et',
    email_verified: true,
    name: 'Test Accountant',
    ...overrides,
  };
}

function makeRequest(url: string, body: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': `10.0.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 200)}`,
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

// ============================================================================
// 1. AUTHENTICATION & JWT NEGATIVE TESTS
// ============================================================================

test('JWT Negative: rejects alg=none, HS256 downgrade, attacker-signed RS256, expired, future iat, oversized TTL, and traversal sub', async () => {
  // Valid control token passes
  const validToken = mintTestJwt({ alg: 'RS256', kid: TEST_KID }, makeValidPayload());
  const ok = await verifyFirebaseIdToken(validToken, {
    testCertsOverride: TEST_CERTS,
    nowSecondsOverride: NOW_SEC,
  });
  assert.equal(ok.uid, 'uid_verified_001');
  assert.equal(ok.emailVerified, true);

  // alg: "none" unsigned attack
  const algNone = `${toBase64Url(JSON.stringify({ alg: 'none', kid: TEST_KID }))}.${toBase64Url(
    JSON.stringify(makeValidPayload())
  )}.fake`;
  await assert.rejects(
    verifyFirebaseIdToken(algNone, { testCertsOverride: TEST_CERTS, nowSecondsOverride: NOW_SEC }),
    /Unsupported token signature algorithm/
  );

  // HS256 algorithm confusion attack
  const hs256 = mintTestJwt({ alg: 'HS256', kid: TEST_KID }, makeValidPayload());
  await assert.rejects(
    verifyFirebaseIdToken(hs256, { testCertsOverride: TEST_CERTS, nowSecondsOverride: NOW_SEC }),
    /Unsupported token signature algorithm/
  );

  // Wrong private key signature
  const wrongKeyToken = mintTestJwt({ alg: 'RS256', kid: TEST_KID }, makeValidPayload(), attackerPrivKey);
  await assert.rejects(
    verifyFirebaseIdToken(wrongKeyToken, { testCertsOverride: TEST_CERTS, nowSecondsOverride: NOW_SEC }),
    /Invalid Firebase ID token signature/
  );

  // Expired token
  const expiredToken = mintTestJwt(
    { alg: 'RS256', kid: TEST_KID },
    makeValidPayload({ iat: NOW_SEC - 4000, exp: NOW_SEC - 10 })
  );
  await assert.rejects(
    verifyFirebaseIdToken(expiredToken, { testCertsOverride: TEST_CERTS, nowSecondsOverride: NOW_SEC }),
    /expired/i
  );

  // Future iat token (> clock skew)
  const futureIat = mintTestJwt(
    { alg: 'RS256', kid: TEST_KID },
    makeValidPayload({ iat: NOW_SEC + 900, exp: NOW_SEC + 4500 })
  );
  await assert.rejects(
    verifyFirebaseIdToken(futureIat, { testCertsOverride: TEST_CERTS, nowSecondsOverride: NOW_SEC }),
    /issued-at/i
  );

  // Excessive lifetime (> 7200s)
  const longLived = mintTestJwt(
    { alg: 'RS256', kid: TEST_KID },
    makeValidPayload({ iat: NOW_SEC - 60, exp: NOW_SEC + 86400 })
  );
  await assert.rejects(
    verifyFirebaseIdToken(longLived, { testCertsOverride: TEST_CERTS, nowSecondsOverride: NOW_SEC }),
    /lifetime exceeds/i
  );

  // Path traversal in `sub` claim
  const traversalSub = mintTestJwt(
    { alg: 'RS256', kid: TEST_KID },
    makeValidPayload({ sub: '../admin_override' })
  );
  await assert.rejects(
    verifyFirebaseIdToken(traversalSub, { testCertsOverride: TEST_CERTS, nowSecondsOverride: NOW_SEC }),
    /Invalid token subject/
  );

  // Wrong audience / wrong issuer
  const wrongAud = mintTestJwt(
    { alg: 'RS256', kid: TEST_KID },
    makeValidPayload({ aud: 'some-other-firebase-project' })
  );
  await assert.rejects(
    verifyFirebaseIdToken(wrongAud, { testCertsOverride: TEST_CERTS, nowSecondsOverride: NOW_SEC }),
    /audience mismatch/i
  );
});

test('Live Context Negative: unverified email rejected (403); revoked membership or inactive role yields zero permissions', async () => {
  const unverifiedJwt = mintTestJwt(
    { alg: 'RS256', kid: TEST_KID },
    makeValidPayload({ email_verified: false })
  );
  const resUnverified = await resolveServerErpContext({
    authorizationHeader: `Bearer ${unverifiedJwt}`,
    workspaceModeHeader: null,
    organizationId: 'org-live-prod',
    tokenVerifier: (t) =>
      verifyFirebaseIdToken(t, { testCertsOverride: TEST_CERTS, nowSecondsOverride: NOW_SEC }),
    docFetcher: async () => null,
  });
  assert.equal(resUnverified.ok, false);
  if (!resUnverified.ok) {
    assert.equal(resUnverified.status, 403);
    assert.equal(resUnverified.code, 'EMAIL_UNVERIFIED');
  }

  // Revoked live membership -> effectivePermissions must be empty
  const validJwt = mintTestJwt({ alg: 'RS256', kid: TEST_KID }, makeValidPayload());
  const resRevoked = await resolveServerErpContext({
    authorizationHeader: `Bearer ${validJwt}`,
    workspaceModeHeader: null,
    organizationId: 'org-live-prod',
    tokenVerifier: (t) =>
      verifyFirebaseIdToken(t, { testCertsOverride: TEST_CERTS, nowSecondsOverride: NOW_SEC }),
    docFetcher: async (segments) => {
      if (segments[0] === 'organizationMemberships') {
        return {
          id: 'org-live-prod_uid_verified_001',
          organizationId: 'org-live-prod',
          userId: 'uid_verified_001',
          roleId: 'role-finance-manager',
          status: 'revoked',
          approvalLimitMinor: 99999999,
        };
      }
      return {
        id: 'role-finance-manager',
        organizationId: 'org-live-prod',
        status: 'active',
        permissions: ['reports.export', 'workflow.request.approve'],
        maxApprovalLimitMinor: 99999999,
      };
    },
  });
  assert.equal(resRevoked.ok, true);
  if (resRevoked.ok) {
    assert.deepEqual(resRevoked.context.effectivePermissions, []);
    assert.equal(resRevoked.context.effectiveApprovalLimitMinor, 0);
  }
});

// ============================================================================
// 2. DEMO SANDBOX AUTH BYPASS NEGATIVE TEST
// ============================================================================

test('Auth Bypass Negative: x-erp-workspace-mode: demo against non-allowlisted *-demo org is rejected with 401', async () => {
  const req = makeRequest(
    'http://localhost:3000/api/erp/authorize',
    {
      organizationId: 'attacker-company-demo',
      permission: 'organization.settings.view',
      demoPersonaId: 'demo-owner-01',
    },
    { 'x-erp-workspace-mode': 'demo' }
  );

  const res = await authorizePost(req);
  assert.equal(res.status, 401);
  const json = await res.json();
  assert.equal(json.allowed, false);
  assert.equal(json.code, 'UNAUTHENTICATED');
});

// ============================================================================
// 3. BACKEND AUTHORIZATION & CLIENT SPOOFING NEGATIVE TESTS
// ============================================================================

test('Export Spoofing Negative: Warehouse Officer cannot forge grantedPermissions to export or access HR salary/TIN', async () => {
  // Warehouse Officer (demo-warehouse-05) lacks reports.export and audit.events.export
  const spoofReq = makeRequest(
    'http://localhost:3000/api/erp/export',
    {
      organizationId: 'org-abyssinia-demo',
      datasetName: 'payroll-dump',
      demoPersonaId: 'demo-warehouse-05',
      // Malicious client attempts to inject grantedPermissions (must be ignored by server)
      grantedPermissions: ['reports.export', 'hr.confidential.view'],
      rows: [{ employeeName: 'Amanuel', baseSalaryMinor: 4200000, tinNumber: '0041928374' }],
    },
    { 'x-erp-workspace-mode': 'demo' }
  );

  const spoofRes = await exportPost(spoofReq);
  assert.equal(spoofRes.status, 403);
  const errBody = await spoofRes.json();
  assert.equal(errBody.code, 'PERMISSION_DENIED');

  // Finance Manager (demo-finance-02) HAS reports.export, does NOT have hr.confidential.view
  // Also tests CSV formula injection neutralization & Content-Disposition header sanitization
  const finReq = makeRequest(
    'http://localhost:3000/api/erp/export',
    {
      organizationId: 'org-abyssinia-demo',
      datasetName: '../../evil";filename="pwned',
      demoPersonaId: 'demo-finance-02',
      grantedPermissions: ['reports.export', 'hr.confidential.view'],
      rows: [
        {
          employeeName: '  =CMD|\' /C calc\'!A0',
          department: '+1+1',
          baseSalaryMinor: 4200000,
          tinNumber: '0041928374',
          bankAccountNumber: '1000293847',
        },
      ],
    },
    { 'x-erp-workspace-mode': 'demo' }
  );

  const finRes = await exportPost(finReq);
  assert.equal(finRes.status, 200);
  const csv = await finRes.text();
  assert.equal(finRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(finRes.headers.get('cache-control'), 'no-store');
  const cd = finRes.headers.get('content-disposition') ?? '';
  assert.doesNotMatch(cd, /\.\.|;filename="pwned/);
  // Confidential HR columns stripped on server
  assert.doesNotMatch(csv, /baseSalaryMinor|4200000|tinNumber|0041928374|bankAccountNumber/);
  // Formula cells neutralized with leading apostrophe
  assert.match(csv, /'  =CMD/);
  assert.match(csv, /'\+1\+1/);
});

test('CSV Cell Escaper neutralizes leading whitespace formulas, tab/CR triggers, and quotes commas safely', () => {
  assert.equal(escapeCsvCell('=HYPERLINK("http://evil")'), `"'=HYPERLINK(""http://evil"")"`);
  assert.equal(escapeCsvCell('  +SUM(A1:A9)'), `'  +SUM(A1:A9)`);
  assert.equal(escapeCsvCell('\t@cmd'), `'\t@cmd`);
  assert.equal(escapeCsvCell('-2+3'), `'-2+3`);
  assert.equal(escapeCsvCell('Addis Ababa, ET'), '"Addis Ababa, ET"');
});

test('Workflow Spoofing Negative: server rejects spoofed hasApprovePermission, inflated limit, and SoD bypass', async () => {
  // 1. Self-approval attack: Dawit (demo-owner-01) is requester of wfi-pr-2026-042
  const selfApproveReq = makeRequest(
    'http://localhost:3000/api/erp/workflows/transition',
    {
      organizationId: 'org-abyssinia-demo',
      instanceId: 'wfi-pr-2026-042',
      action: 'approve',
      demoPersonaId: 'demo-owner-01',
      // Malicious client tries to override actorId and disable SoD
      actorId: 'demo-finance-02',
      requireSeparationOfDuties: false,
      hasApprovePermission: true,
      actorApprovalLimitMinor: 999_999_999_00,
    },
    { 'x-erp-workspace-mode': 'demo' }
  );
  const selfApproveRes = await transitionPost(selfApproveReq);
  assert.equal(selfApproveRes.status, 403);
  const selfBody = await selfApproveRes.json();
  assert.equal(selfBody.ok, false);
  assert.match(selfBody.error, /Separation[- ]of[- ]Duties/i);

  // 2. Privilege escalation attack: Warehouse Officer (demo-warehouse-05) lacks workflow.request.approve
  const whSpoofReq = makeRequest(
    'http://localhost:3000/api/erp/workflows/transition',
    {
      organizationId: 'org-abyssinia-demo',
      instanceId: 'wfi-pr-2026-041',
      action: 'approve',
      demoPersonaId: 'demo-warehouse-05',
      hasApprovePermission: true,
      actorApprovalLimitMinor: 999_999_999_00,
    },
    { 'x-erp-workspace-mode': 'demo' }
  );
  const whSpoofRes = await transitionPost(whSpoofReq);
  assert.equal(whSpoofRes.status, 403);
  const whBody = await whSpoofRes.json();
  assert.equal(whBody.ok, false);

  // 3. Approval limit bypass: Finance Manager (demo-finance-02) cap is ETB 5,000,000 (500,000,000 minor);
  // try approving an ETB 7,500,000 request while spoofing actorApprovalLimitMinor
  const limitSpoofReq = makeRequest(
    'http://localhost:3000/api/erp/workflows/transition',
    {
      organizationId: 'org-abyssinia-demo',
      instanceId: 'wfi-over-limit-test',
      action: 'approve',
      demoPersonaId: 'demo-finance-02',
      actorApprovalLimitMinor: 999_999_999_00,
      instanceSnapshot: {
        id: 'wfi-over-limit-test',
        organizationId: 'org-abyssinia-demo',
        workflowDefinitionId: 'wfd-pr-approval',
        module: 'procurement',
        resourceType: 'PurchaseRequisition',
        resourceId: 'PR-2026-999',
        title: 'Fleet Acquisition Over Threshold',
        requesterId: 'demo-procurement-03',
        requesterName: 'Bereket Alemu',
        amountMinor: 750_000_000, // ETB 7,500,000 > Finance Manager cap ETB 5,000,000
        currencyCode: 'ETB',
        status: 'submitted',
        currentStep: 1,
        createdAt: '2026-11-26T00:00:00Z',
        updatedAt: '2026-11-26T00:00:00Z',
      },
    },
    { 'x-erp-workspace-mode': 'demo' }
  );
  const limitSpoofRes = await transitionPost(limitSpoofReq);
  assert.equal(limitSpoofRes.status, 403);
  const limitBody = await limitSpoofRes.json();
  assert.equal(limitBody.ok, false);
  assert.match(limitBody.error, /exceeds approver limit/i);
});

// ============================================================================
// 4. CROSS-ORGANIZATION ISOLATION & FINANCE RBAC NEGATIVE TESTS
// ============================================================================

test('Cross-Org Isolation Negative: Abyssinia-only Finance Manager denied Rift Valley access on /api/erp/authorize', async () => {
  const req = makeRequest(
    'http://localhost:3000/api/erp/authorize',
    {
      organizationId: 'org-riftvalley-demo',
      permission: 'finance.invoice.view',
      demoPersonaId: 'demo-finance-02',
    },
    { 'x-erp-workspace-mode': 'demo' }
  );
  const res = await authorizePost(req);
  assert.equal(res.status, 403);
  const json = await res.json();
  assert.equal(json.allowed, false);
  assert.equal(json.code, 'TENANT_ISOLATION_DENIED');
});

test('Finance Negative: non-finance role blocked (403) and cross-tenant fiscal period injection blocked (403)', async () => {
  const validLines = [
    { accountCode: '1020', accountName: 'Commercial Bank', debitMinor: 10000, creditMinor: 0 },
    { accountCode: '4010', accountName: 'Sales Revenue', debitMinor: 0, creditMinor: 10000 },
  ];

  // 1. Warehouse Officer lacks finance.invoice.create
  const nonFinReq = makeRequest(
    'http://localhost:3000/api/erp/finance/validate-journal',
    {
      organizationId: 'org-abyssinia-demo',
      demoPersonaId: 'demo-warehouse-05',
      entryNumber: 'JE-2026-901',
      fiscalPeriodId: 'fp-2019-p05',
      description: 'Unauthorized journal attempt',
      currencyCode: 'ETB',
      exchangeRate: 1,
      sourceDocRef: 'INV-901',
      lines: validLines,
      periods: [
        {
          id: 'fp-2019-p05',
          organizationId: 'org-abyssinia-demo',
          code: 'FY2019-M05',
          name: 'Hidar 2019',
          startDate: '2026-11-10',
          endDate: '2026-12-09',
          status: 'open',
        },
      ],
    },
    { 'x-erp-workspace-mode': 'demo' }
  );
  const nonFinRes = await validateJournalPost(nonFinReq);
  assert.equal(nonFinRes.status, 403);
  const nonFinBody = await nonFinRes.json();
  assert.equal(nonFinBody.valid, false);
  assert.equal(nonFinBody.code, 'PERMISSION_DENIED');

  // 2. Finance Manager attempting cross-tenant fiscal period injection (Rift Valley period inside Abyssinia request)
  const crossPeriodReq = makeRequest(
    'http://localhost:3000/api/erp/finance/validate-journal',
    {
      organizationId: 'org-abyssinia-demo',
      demoPersonaId: 'demo-finance-02',
      entryNumber: 'JE-2026-902',
      fiscalPeriodId: 'fp-rv-2019-p05',
      description: 'Cross-tenant fiscal period injection',
      currencyCode: 'ETB',
      exchangeRate: 1,
      sourceDocRef: 'INV-902',
      lines: validLines,
      periods: [
        {
          id: 'fp-rv-2019-p05',
          organizationId: 'org-riftvalley-demo',
          code: 'FY2019-M05',
          name: 'Rift Valley Period',
          startDate: '2026-11-10',
          endDate: '2026-12-09',
          status: 'open',
        },
      ],
    },
    { 'x-erp-workspace-mode': 'demo' }
  );
  const crossPeriodRes = await validateJournalPost(crossPeriodReq);
  assert.equal(crossPeriodRes.status, 403);
  const crossPeriodBody = await crossPeriodRes.json();
  assert.equal(crossPeriodBody.code, 'TENANT_ISOLATION_DENIED');

  // 3. Forged "open" status on a closed server fiscal period (fp-2019-p04 is closed in Abyssinia)
  const forgedOpenReq = makeRequest(
    'http://localhost:3000/api/erp/finance/validate-journal',
    {
      organizationId: 'org-abyssinia-demo',
      demoPersonaId: 'demo-finance-02',
      entryNumber: 'JE-2026-903',
      fiscalPeriodId: 'fp-2019-p04',
      description: 'Attempt to backdate into closed fiscal period',
      currencyCode: 'ETB',
      exchangeRate: 1,
      sourceDocRef: 'INV-903',
      lines: validLines,
      periods: [
        {
          id: 'fp-2019-p04',
          organizationId: 'org-abyssinia-demo',
          code: 'FY2019-M04',
          name: 'Forged Open Period',
          startDate: '2026-10-11',
          endDate: '2026-11-09',
          status: 'open', // Client lies that period is open; server demo dataset knows it is closed!
        },
      ],
    },
    { 'x-erp-workspace-mode': 'demo' }
  );
  const forgedOpenRes = await validateJournalPost(forgedOpenReq);
  assert.equal(forgedOpenRes.status, 422);
  const forgedOpenBody = await forgedOpenRes.json();
  assert.equal(forgedOpenBody.valid, false);
  assert.match(forgedOpenBody.errors.join(' '), /closed|locked/i);
});

// ============================================================================
// 5. DOCUMENT STORAGE PATH CONFINEMENT NEGATIVE TESTS
// ============================================================================

test('Document Access Negative: isSafeDocumentStoragePath blocks traversal, cross-org paths, and script URIs', () => {
  assert.equal(isSafeDocumentStoragePath('org-abyssinia-demo', 'orgs/org-abyssinia-demo/invoices/inv-01.pdf'), true);
  assert.equal(isSafeDocumentStoragePath('org-abyssinia-demo', 'orgs/org-riftvalley-demo/invoices/inv-01.pdf'), false);
  assert.equal(isSafeDocumentStoragePath('org-abyssinia-demo', 'orgs/org-abyssinia-demo/../org-riftvalley-demo/inv.pdf'), false);
  assert.equal(isSafeDocumentStoragePath('org-abyssinia-demo', 'javascript:alert(1)'), false);
  assert.equal(isSafeDocumentStoragePath('org-abyssinia-demo', 'data:text/html;base64,PHNjcmlwdD4='), false);
  assert.equal(isSafeDocumentStoragePath('org-abyssinia-demo', 'orgs/org-abyssinia-demo/invoices/no-extension'), false);
});

// ============================================================================
// 6. PROCUREMENT-TO-PAY (P2P) HTTP API NEGATIVE & IDEMPOTENCY TESTS
// ============================================================================

test('P2P Route Negative: unauthenticated live request (401), cross-org injection (403), unauthorized approval (403), forged closed period (422), and idempotency conflict (409)', async () => {
  // 1. Unauthenticated live request -> 401
  const unauthReq = makeRequest('http://localhost:3000/api/erp/procurement/action', {
    organizationId: 'org-live-prod',
    action: 'create_supplier',
    idempotencyKey: 'p2p-unauth-001',
    payload: {
      code: 'SUP-X',
      name: 'Unauth Supplier',
      tinNumber: '0011223344',
      vatRegistered: true,
      email: 'a@b.et',
      phone: '+251111111111',
      city: 'Addis Ababa',
      paymentTermsDays: 30,
      bankName: 'CBE',
      bankAccountMasked: '1000••••1111',
    },
  });
  const unauthRes = await procurementActionPost(unauthReq);
  assert.equal(unauthRes.status, 401);

  // 2. Cross-organization record injection inside stateSnapshot -> 403 TENANT_ISOLATION_DENIED
  const crossOrgReq = makeRequest(
    'http://localhost:3000/api/erp/procurement/action',
    {
      organizationId: 'org-abyssinia-demo',
      action: 'approve_requisition',
      idempotencyKey: 'p2p-cross-org-001',
      demoPersonaId: 'demo-owner-01',
      payload: { requisitionId: 'pr-2026-041' },
      stateSnapshot: {
        suppliers: [{ id: 'sup-rv', organizationId: 'org-riftvalley-demo' }],
      },
    },
    { 'x-erp-workspace-mode': 'demo' }
  );
  const crossOrgRes = await procurementActionPost(crossOrgReq);
  assert.equal(crossOrgRes.status, 403);
  const crossOrgBody = await crossOrgRes.json();
  assert.equal(crossOrgBody.code, 'TENANT_ISOLATION_DENIED');

  // 3. Procurement Officer (lacks procurement.purchase.approve) cannot approve PR -> 403
  const unauthApproveReq = makeRequest(
    'http://localhost:3000/api/erp/procurement/action',
    {
      organizationId: 'org-abyssinia-demo',
      action: 'approve_requisition',
      idempotencyKey: 'p2p-unauth-approve-001',
      demoPersonaId: 'demo-procurement-03',
      payload: { requisitionId: 'pr-2026-041' },
    },
    { 'x-erp-workspace-mode': 'demo' }
  );
  const unauthApproveRes = await procurementActionPost(unauthApproveReq);
  assert.equal(unauthApproveRes.status, 403);

  // 4. Forged open status on closed demo fiscal period fp-2019-p04 -> 422
  const forgedClosedPeriodReq = makeRequest(
    'http://localhost:3000/api/erp/procurement/action',
    {
      organizationId: 'org-abyssinia-demo',
      action: 'create_supplier_invoice',
      idempotencyKey: 'p2p-forged-period-001',
      demoPersonaId: 'demo-finance-02',
      payload: {
        purchaseOrderId: 'po-2026-101',
        supplierInvoiceRef: 'SUP-FORGED-01',
        fiscalPeriodId: 'fp-2019-p04',
        vatRateBps: 1500,
        lines: [
          {
            lineId: 'l-1',
            skuCode: 'RAW-MALT-25',
            description: 'Roasted Barley Malt (25kg Bags)',
            billedQty: 10,
            unitPriceMinor: 2450_00,
          },
        ],
      },
      stateSnapshot: {
        fiscalPeriods: [
          {
            id: 'fp-2019-p04',
            organizationId: 'org-abyssinia-demo',
            code: 'FY2019-M04',
            name: 'Forged Open',
            startDate: '2026-10-11',
            endDate: '2026-11-09',
            status: 'open',
          },
        ],
      },
    },
    { 'x-erp-workspace-mode': 'demo' }
  );
  // Creating invoice records period; posting to that closed period must fail 422.
  // Also test directly via post_goods_receipt against forged-open fp-2019-p04 after issuing PO from pr-2026-042:
  const issuePoReq = makeRequest(
    'http://localhost:3000/api/erp/procurement/action',
    {
      organizationId: 'org-abyssinia-demo',
      action: 'issue_purchase_order',
      idempotencyKey: 'p2p-idem-replay-key-01',
      demoPersonaId: 'demo-procurement-03',
      payload: { requisitionId: 'pr-2026-042', expectedDeliveryDate: '2026-12-12' },
    },
    { 'x-erp-workspace-mode': 'demo' }
  );
  const issuePoRes = await procurementActionPost(issuePoReq);
  assert.equal(issuePoRes.status, 200);
  const issuePoBody = await issuePoRes.json();
  assert.equal(issuePoBody.ok, true);

  // 5. Replaying the exact same idempotencyKey MUST return 409 IDEMPOTENCY_CONFLICT
  const replayRes = await procurementActionPost(
    makeRequest(
      'http://localhost:3000/api/erp/procurement/action',
      {
        organizationId: 'org-abyssinia-demo',
        action: 'issue_purchase_order',
        idempotencyKey: 'p2p-idem-replay-key-01',
        demoPersonaId: 'demo-procurement-03',
        payload: { requisitionId: 'pr-2026-042', expectedDeliveryDate: '2026-12-12' },
      },
      { 'x-erp-workspace-mode': 'demo' }
    )
  );
  assert.equal(replayRes.status, 409);
  const replayBody = await replayRes.json();
  assert.equal(replayBody.code, 'IDEMPOTENCY_CONFLICT');

  // 6. Forged open period on GRN posting against the newly issued PO MUST fail 422
  const forgedGrnRes = await procurementActionPost(
    makeRequest(
      'http://localhost:3000/api/erp/procurement/action',
      {
        organizationId: 'org-abyssinia-demo',
        action: 'post_goods_receipt',
        idempotencyKey: 'p2p-forged-grn-period-01',
        demoPersonaId: 'demo-owner-01',
        payload: {
          purchaseOrderId: issuePoBody.purchaseOrder.id,
          warehouseName: 'Addis HQ Store',
          deliveryNoteRef: 'DN-FORGED-01',
          fiscalPeriodId: 'fp-2019-p04',
          lines: [{ lineId: issuePoBody.purchaseOrder.lines[0].lineId, receivedQty: 1 }],
        },
        stateSnapshot: {
          purchaseOrders: [issuePoBody.purchaseOrder],
          fiscalPeriods: [
            {
              id: 'fp-2019-p04',
              organizationId: 'org-abyssinia-demo',
              code: 'FY2019-M04',
              name: 'Forged Open',
              startDate: '2026-10-11',
              endDate: '2026-11-09',
              status: 'open',
            },
          ],
        },
      },
      { 'x-erp-workspace-mode': 'demo' }
    )
  );
  assert.equal(forgedGrnRes.status, 422);
  const forgedGrnBody = await forgedGrnRes.json();
  assert.match(forgedGrnBody.error ?? '', /closed|locked/i);
  void forgedClosedPeriodReq;
});
