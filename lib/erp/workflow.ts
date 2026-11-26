import type { AuditEvent, WorkflowActionRecord, WorkflowInstance, WorkflowStatus } from './types';

export const TERMINAL_WORKFLOW_STATUSES: ReadonlySet<WorkflowStatus> = new Set([
  'approved',
  'rejected',
  'cancelled',
  'completed',
]);

const ALLOWED_TRANSITIONS: Record<WorkflowStatus, WorkflowStatus[]> = {
  draft: ['submitted', 'cancelled'],
  submitted: ['under_review', 'approved', 'rejected', 'returned', 'cancelled'],
  under_review: ['approved', 'rejected', 'returned', 'cancelled'],
  returned: ['submitted', 'cancelled'],
  approved: ['completed'],
  rejected: [],
  cancelled: [],
  completed: [],
};

export interface WorkflowTransitionInput {
  instance: WorkflowInstance;
  action: WorkflowActionRecord['action'];
  actorId: string;
  actorName: string;
  actorApprovalLimitMinor: number;
  hasApprovePermission: boolean;
  requireSeparationOfDuties: boolean;
  reason?: string;
  timestampIso: string;
  correlationId: string;
}

export interface WorkflowTransitionResult {
  ok: boolean;
  error?: string;
  code?:
    | 'INVALID_TRANSITION'
    | 'TERMINAL_STATE_LOCKED'
    | 'SEPARATION_OF_DUTIES'
    | 'APPROVAL_LIMIT_EXCEEDED'
    | 'PERMISSION_DENIED'
    | 'REASON_REQUIRED';
  updatedInstance?: WorkflowInstance;
  auditEvent?: AuditEvent;
}

function actionToTargetStatus(action: WorkflowActionRecord['action']): WorkflowStatus {
  switch (action) {
    case 'submit':
      return 'submitted';
    case 'review':
      return 'under_review';
    case 'approve':
      return 'approved';
    case 'reject':
      return 'rejected';
    case 'return':
      return 'returned';
    case 'cancel':
      return 'cancelled';
    case 'complete':
      return 'completed';
  }
}

export function executeWorkflowTransition(input: WorkflowTransitionInput): WorkflowTransitionResult {
  const { instance, action, actorId, actorName, actorApprovalLimitMinor, hasApprovePermission, requireSeparationOfDuties, reason, timestampIso, correlationId } = input;
  const targetStatus = actionToTargetStatus(action);

  if (
    TERMINAL_WORKFLOW_STATUSES.has(instance.status) &&
    !(instance.status === 'approved' && action === 'complete')
  ) {
    return {
      ok: false,
      code: 'TERMINAL_STATE_LOCKED',
      error: `Workflow '${instance.id}' is in terminal state '${instance.status}' and cannot be mutated.`,
    };
  }

  const validNext = ALLOWED_TRANSITIONS[instance.status] ?? [];
  if (!validNext.includes(targetStatus)) {
    return {
      ok: false,
      code: 'INVALID_TRANSITION',
      error: `Invalid workflow transition from '${instance.status}' to '${targetStatus}'.`,
    };
  }

  const isDecisionAction = action === 'approve' || action === 'reject' || action === 'return' || action === 'review';

  if (isDecisionAction) {
    if (!hasApprovePermission) {
      return {
        ok: false,
        code: 'PERMISSION_DENIED',
        error: 'Actor does not hold workflow approval permission.',
      };
    }

    if (requireSeparationOfDuties && instance.requesterId === actorId) {
      return {
        ok: false,
        code: 'SEPARATION_OF_DUTIES',
        error: 'Separation-of-duties violation: requester cannot review, approve, or reject their own request.',
      };
    }

    if (action === 'approve' && instance.amountMinor > actorApprovalLimitMinor) {
      return {
        ok: false,
        code: 'APPROVAL_LIMIT_EXCEEDED',
        error: `Request amount (${(instance.amountMinor / 100).toLocaleString()} ${instance.currencyCode}) exceeds approver limit (${(actorApprovalLimitMinor / 100).toLocaleString()} ${instance.currencyCode}).`,
      };
    }

    if ((action === 'reject' || action === 'return') && (!reason || reason.trim().length < 5)) {
      return {
        ok: false,
        code: 'REASON_REQUIRED',
        error: 'A descriptive reason (at least 5 characters) is required when rejecting or returning a request.',
      };
    }
  }

  if (action === 'cancel' && instance.requesterId !== actorId && !hasApprovePermission) {
    return {
      ok: false,
      code: 'PERMISSION_DENIED',
      error: 'Only the requester or an authorized approver can cancel a pending workflow.',
    };
  }

  const actionRecord: WorkflowActionRecord = {
    id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    actorId,
    actorName,
    action,
    fromStatus: instance.status,
    toStatus: targetStatus,
    reason: reason?.trim() || undefined,
    timestamp: timestampIso,
  };

  const nextStep =
    action === 'review' || action === 'approve' || action === 'complete'
      ? Math.min(instance.currentStep + 1, 10)
      : instance.currentStep;

  const updatedInstance: WorkflowInstance = {
    ...instance,
    status: targetStatus,
    currentStep: nextStep,
    decisionBy: isDecisionAction ? actorId : instance.decisionBy,
    decisionReason: reason?.trim() || instance.decisionReason,
    history: [...instance.history, actionRecord],
    updatedAt: timestampIso,
  };

  const auditEvent: AuditEvent = {
    id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    organizationId: instance.organizationId,
    actorId,
    actorName,
    action: `workflow.${action}`,
    resourceType: instance.resourceType,
    resourceId: instance.resourceId,
    outcome: 'success',
    correlationId,
    summary: `${actorName} transitioned ${instance.title} from ${instance.status} to ${targetStatus}${reason ? ` (${reason.trim()})` : ''}.`,
    changeSummary: {
      status: { before: instance.status, after: targetStatus },
    },
    createdAt: timestampIso,
  };

  return { ok: true, updatedInstance, auditEvent };
}
