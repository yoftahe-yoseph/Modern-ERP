'use client';

import React, { useState } from 'react';
import { Check, GitPullRequest, Plus, RotateCcw, X } from 'lucide-react';
import { useErp } from '../ErpProvider';
import { CreateWorkflowRequestSchema } from '@/lib/erp/schemas';
import { parseDecimalToMinorUnits } from '@/lib/erp/finance';
import { formatErpDate, formatMinorCurrency } from '@/lib/erp/localization';
import type { WorkflowInstance } from '@/lib/erp/types';

export function WorkflowView() {
  const {
    activeDataset,
    activeUser,
    calendarMode,
    locale,
    checkPermission,
    createWorkflowRequest,
    transitionWorkflow,
  } = useErp();

  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'decided'>('all');
  const [reasonById, setReasonById] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  // Create request form
  const [showNewForm, setShowNewForm] = useState(false);
  const [wfDefId, setWfDefId] = useState(activeDataset?.workflowDefinitions[0]?.id ?? '');
  const [reqTitle, setReqTitle] = useState('');
  const [reqRef, setReqRef] = useState('PR-2026-049');
  const [reqAmountMajor, setReqAmountMajor] = useState('420000');
  const [reqError, setReqError] = useState<string | null>(null);

  if (!activeDataset) return null;

  const canSubmit = checkPermission('workflow.request.submit').allowed;

  const filteredInstances = activeDataset.workflowInstances.filter((wf) => {
    if (statusFilter === 'pending') {
      return wf.status === 'submitted' || wf.status === 'under_review' || wf.status === 'returned';
    }
    if (statusFilter === 'decided') {
      return wf.status === 'approved' || wf.status === 'rejected' || wf.status === 'cancelled' || wf.status === 'completed';
    }
    return true;
  });

  const handleAction = async (
    wf: WorkflowInstance,
    action: 'approve' | 'reject' | 'return' | 'cancel'
  ) => {
    setBusyId(wf.id);
    try {
      await transitionWorkflow(wf.id, action, reasonById[wf.id]);
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setReqError(null);
    const amountMinor = parseDecimalToMinorUnits(reqAmountMajor || '0');
    if (Number.isNaN(amountMinor) || amountMinor <= 0) {
      setReqError('Enter a valid positive amount.');
      return;
    }
    const def =
      activeDataset.workflowDefinitions.find((d) => d.id === wfDefId) ??
      activeDataset.workflowDefinitions[0];
    if (!def) {
      setReqError('No active workflow definition found.');
      return;
    }

    const parsed = CreateWorkflowRequestSchema.safeParse({
      workflowDefinitionId: def.id,
      title: reqTitle,
      module: def.module,
      resourceType: def.module === 'finance' ? 'JournalEntry' : 'PurchaseRequest',
      resourceId: reqRef,
      amountMinor,
      currencyCode: activeDataset.organization.currencyCode,
    });
    if (!parsed.success) {
      setReqError(parsed.error.issues[0]?.message ?? 'Invalid workflow request.');
      return;
    }
    const res = await createWorkflowRequest(parsed.data);
    if (res.ok) {
      setReqTitle('');
      setReqRef(`PR-2026-0${Math.floor(50 + Math.random() * 49)}`);
      setShowNewForm(false);
    } else if (res.error) {
      setReqError(res.error);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Workflow & Approval Engine
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Reusable multi-step approval workflows with server-validated state transitions, spending limits, terminal state locking, and separation of duties.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 rounded-md border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-slate-900">
            {(
              [
                ['all', 'All'],
                ['pending', 'Pending'],
                ['decided', 'Decided'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  statusFilter === key
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => setShowNewForm((s) => !s)}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-45 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            New Request
          </button>
        </div>
      </div>

      {showNewForm && (
        <form
          onSubmit={handleCreateRequest}
          className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
        >
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Submit New Approval Request
          </h2>
          <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label htmlFor="wf-def" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Workflow Blueprint
              </label>
              <select
                id="wf-def"
                value={wfDefId || activeDataset.workflowDefinitions[0]?.id || ''}
                onChange={(e) => setWfDefId(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {activeDataset.workflowDefinitions.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.code} — {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="wf-ref" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Source Reference
              </label>
              <input
                id="wf-ref"
                type="text"
                required
                value={reqRef}
                onChange={(e) => setReqRef(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="wf-amt" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Amount ({activeDataset.organization.currencyCode})
              </label>
              <input
                id="wf-amt"
                type="text"
                required
                value={reqAmountMajor}
                onChange={(e) => setReqAmountMajor(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="wf-title" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Description / Justification
              </label>
              <input
                id="wf-title"
                type="text"
                required
                placeholder="e.g. Server Rack UPS Batteries — Bole HQ"
                value={reqTitle}
                onChange={(e) => setReqTitle(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>
          {reqError && <p className="mt-2 text-xs text-red-600 dark:text-red-400">{reqError}</p>}
          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowNewForm(false)}
              className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-md bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-800"
            >
              Submit to Approval Queue
            </button>
          </div>
        </form>
      )}

      {/* Active Workflow Instances */}
      <div className="space-y-4">
        {filteredInstances.length === 0 ? (
          <div className="rounded-lg border border-slate-200 bg-white px-6 py-10 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900">
            No workflow instances match the selected status filter.
          </div>
        ) : (
          filteredInstances.map((wf) => {
            const isOwnRequest = wf.requesterId === activeUser?.uid;
            const isTerminal =
              wf.status === 'approved' ||
              wf.status === 'rejected' ||
              wf.status === 'cancelled' ||
              wf.status === 'completed';

            return (
              <article
                key={wf.id}
                className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                        {wf.resourceId}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="capitalize">{wf.module}</span>
                      <span aria-hidden="true">·</span>
                      <span>Requester: {wf.requesterName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatErpDate(wf.createdAt, calendarMode, locale)}</span>
                      {isOwnRequest && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-amber-700 dark:text-amber-400">
                            Your Request (Separation-of-Duties Active)
                          </span>
                        </>
                      )}
                    </div>
                    <h2 className="mt-1.5 text-base font-semibold text-slate-900 dark:text-slate-100">
                      {wf.title}
                    </h2>
                    {wf.decisionReason && (
                      <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                        Decision note: {wf.decisionReason}
                      </p>
                    )}
                  </div>

                  <div className="text-right">
                    <p className="font-mono text-lg font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                      {formatMinorCurrency(wf.amountMinor, wf.currencyCode, locale)}
                    </p>
                    <p
                      className={`mt-0.5 text-xs font-semibold capitalize ${
                        wf.status === 'approved' || wf.status === 'completed'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : wf.status === 'rejected' || wf.status === 'cancelled'
                          ? 'text-red-700 dark:text-red-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      Status: {wf.status.replace('_', ' ')} (Step {wf.currentStep})
                    </p>
                  </div>
                </div>

                {!isTerminal && (
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
                    <div className="min-w-[240px] flex-1">
                      <label htmlFor={`reason-${wf.id}`} className="sr-only">
                        Decision comment for {wf.resourceId}
                      </label>
                      <input
                        id={`reason-${wf.id}`}
                        type="text"
                        placeholder="Decision comment (required for reject or return)..."
                        value={reasonById[wf.id] ?? ''}
                        onChange={(e) =>
                          setReasonById((prev) => ({ ...prev, [wf.id]: e.target.value }))
                        }
                        className="w-full rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={busyId === wf.id}
                        onClick={() => void handleAction(wf, 'approve')}
                        aria-label={`Approve ${wf.resourceId}`}
                        className="inline-flex items-center gap-1 rounded-md bg-blue-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50"
                      >
                        <Check className="h-3.5 w-3.5" />
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={busyId === wf.id}
                        onClick={() => void handleAction(wf, 'return')}
                        aria-label={`Return ${wf.resourceId}`}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Return
                      </button>
                      <button
                        type="button"
                        disabled={busyId === wf.id}
                        onClick={() => void handleAction(wf, 'reject')}
                        aria-label={`Reject ${wf.resourceId}`}
                        className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 dark:border-red-900/60 dark:bg-slate-900 dark:text-red-400"
                      >
                        <X className="h-3.5 w-3.5" />
                        Reject
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })
        )}
      </div>

      {/* Configured Workflow Definitions */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
          <GitPullRequest className="h-4 w-4 text-blue-700 dark:text-blue-400" />
          <h2>Configured Workflow Definitions ({activeDataset.workflowDefinitions.length})</h2>
        </div>
        <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
          {activeDataset.workflowDefinitions.map((def) => (
            <div key={def.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs">
              <div>
                <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                  {def.code}
                </span>
                <span className="ml-2 font-medium text-slate-800 dark:text-slate-200">{def.name}</span>
                <p className="mt-0.5 text-slate-500">
                  Module: {def.module} · Version {def.version} · Separation of Duties:{' '}
                  {def.requireSeparationOfDuties ? 'Enforced' : 'Optional'}
                </p>
              </div>
              <div className="text-right font-mono text-slate-700 tabular-nums dark:text-slate-300">
                Threshold: {formatMinorCurrency(def.thresholdMinor, activeDataset.organization.currencyCode, locale)}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
