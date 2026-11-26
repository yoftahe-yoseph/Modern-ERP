import test from 'node:test';
import assert from 'node:assert/strict';
import { executeWorkflowTransition } from './workflow';
import { buildDemoSeedData } from './demo-data';

test('blocks invalid workflow shortcut transition (draft directly to approved)', () => {
  const seed = buildDemoSeedData()['org-abyssinia-demo'];
  const draftInstance = { ...seed.workflowInstances[0], status: 'draft' as const };

  const res = executeWorkflowTransition({
    instance: draftInstance,
    action: 'approve',
    actorId: 'demo-finance-02',
    actorName: 'Selamawit Tadesse',
    actorApprovalLimitMinor: 5_000_000_00,
    hasApprovePermission: true,
    requireSeparationOfDuties: true,
    timestampIso: '2026-11-26T10:00:00.000Z',
    correlationId: 'corr-test-1',
  });

  assert.equal(res.ok, false);
  assert.equal(res.code, 'INVALID_TRANSITION');
});

test('blocks requester from approving their own request (Separation of Duties)', () => {
  const seed = buildDemoSeedData()['org-abyssinia-demo'];
  // PR-2026-042 was requested by demo-owner-01
  const ownRequest = seed.workflowInstances.find((w) => w.id === 'wfi-pr-2026-042')!;

  const res = executeWorkflowTransition({
    instance: ownRequest,
    action: 'approve',
    actorId: 'demo-owner-01',
    actorName: 'Dawit Bekele',
    actorApprovalLimitMinor: 50_000_000_00,
    hasApprovePermission: true,
    requireSeparationOfDuties: true,
    timestampIso: '2026-11-26T10:05:00.000Z',
    correlationId: 'corr-test-2',
  });

  assert.equal(res.ok, false);
  assert.equal(res.code, 'SEPARATION_OF_DUTIES');
});

test('blocks approval exceeding approver monetary threshold', () => {
  const seed = buildDemoSeedData()['org-abyssinia-demo'];
  const highValue = seed.workflowInstances.find((w) => w.id === 'wfi-gl-2026-019')!; // ETB 6,400,000

  const res = executeWorkflowTransition({
    instance: highValue,
    action: 'approve',
    actorId: 'demo-procurement-03',
    actorName: 'Bereket Alemu',
    actorApprovalLimitMinor: 50_000_00,
    hasApprovePermission: true,
    requireSeparationOfDuties: true,
    timestampIso: '2026-11-26T10:10:00.000Z',
    correlationId: 'corr-test-3',
  });

  assert.equal(res.ok, false);
  assert.equal(res.code, 'APPROVAL_LIMIT_EXCEEDED');
});

test('requires descriptive reason on rejection and locks terminal state after approval', () => {
  const seed = buildDemoSeedData()['org-abyssinia-demo'];
  const req = seed.workflowInstances[0]; // PR-2026-041 requested by Bereket, ETB 1,240,000

  const missingReason = executeWorkflowTransition({
    instance: req,
    action: 'reject',
    actorId: 'demo-finance-02',
    actorName: 'Selamawit Tadesse',
    actorApprovalLimitMinor: 5_000_000_00,
    hasApprovePermission: true,
    requireSeparationOfDuties: true,
    reason: 'no',
    timestampIso: '2026-11-26T10:12:00.000Z',
    correlationId: 'corr-test-4',
  });
  assert.equal(missingReason.ok, false);
  assert.equal(missingReason.code, 'REASON_REQUIRED');

  const approved = executeWorkflowTransition({
    instance: req,
    action: 'approve',
    actorId: 'demo-finance-02',
    actorName: 'Selamawit Tadesse',
    actorApprovalLimitMinor: 5_000_000_00,
    hasApprovePermission: true,
    requireSeparationOfDuties: true,
    reason: 'Verified against Adama Plant Q2 budget.',
    timestampIso: '2026-11-26T10:15:00.000Z',
    correlationId: 'corr-test-5',
  });
  assert.equal(approved.ok, true);
  assert.equal(approved.updatedInstance?.status, 'approved');
  assert.equal(approved.auditEvent?.action, 'workflow.approve');

  // Attempt to mutate already-approved instance back to rejected -> blocked by terminal state lock
  const tampered = executeWorkflowTransition({
    instance: approved.updatedInstance!,
    action: 'reject',
    actorId: 'demo-owner-01',
    actorName: 'Dawit Bekele',
    actorApprovalLimitMinor: 50_000_000_00,
    hasApprovePermission: true,
    requireSeparationOfDuties: true,
    reason: 'Attempting terminal override',
    timestampIso: '2026-11-26T10:20:00.000Z',
    correlationId: 'corr-test-6',
  });
  assert.equal(tampered.ok, false);
  assert.equal(tampered.code, 'TERMINAL_STATE_LOCKED');
});
