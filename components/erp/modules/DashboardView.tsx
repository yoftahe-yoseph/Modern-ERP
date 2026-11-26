'use client';

import React from 'react';
import {
  ArrowRight,
  Building2,
  ClipboardCheck,
  FileCheck2,
  Lock,
  ShieldAlert,
  Users,
  Wallet,
} from 'lucide-react';
import { useErp } from '../ErpProvider';
import { formatErpDate, formatMinorCurrency } from '@/lib/erp/localization';

export function DashboardView() {
  const {
    activeDataset,
    activeRole,
    activeMembership,
    activePermissions,
    calendarMode,
    locale,
    selectedBranchId,
    setActiveModule,
    checkPermission,
  } = useErp();

  if (!activeDataset) return null;

  const { organization, branches, departments, roles, memberships, workflowInstances, auditEvents, accounts, fiscalPeriods } =
    activeDataset;

  const canViewFinance = checkPermission('finance.invoice.view').allowed;
  const canViewAudit = checkPermission('audit.events.view').allowed;
  const canViewUsers = checkPermission('security.users.view').allowed;
  const canViewHrConfidential = checkPermission('hr.confidential.view').allowed;

  const branchFilteredWorkflows =
    selectedBranchId === 'all'
      ? workflowInstances
      : workflowInstances.filter((w) => !w.branchId || w.branchId === selectedBranchId);

  const pendingApprovals = branchFilteredWorkflows.filter(
    (w) => w.status === 'submitted' || w.status === 'under_review'
  );

  const cashPositionMinor = accounts
    .filter((a) => a.code.startsWith('10'))
    .reduce((sum, a) => sum + a.balanceMinor, 0);
  const receivablesMinor = accounts
    .filter((a) => a.code.startsWith('11'))
    .reduce((sum, a) => sum + a.balanceMinor, 0);
  const payablesMinor = accounts
    .filter((a) => a.code.startsWith('20'))
    .reduce((sum, a) => sum + a.balanceMinor, 0);
  const revenueMinor = accounts
    .filter((a) => a.category === 'Revenue')
    .reduce((sum, a) => sum + a.balanceMinor, 0);

  const activeMembersCount = memberships.filter((m) => m.status === 'active').length;
  const deniedAuditCount = auditEvents.filter((e) => e.outcome === 'denied').length;
  const openPeriodsCount = fiscalPeriods.filter((p) => p.status === 'open').length;

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {organization.name} — Operations Overview
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {organization.legalName} · TIN {organization.tinNumber || 'Pending'} · Active Role:{' '}
            <span className="font-medium text-slate-800 dark:text-slate-200">
              {activeRole?.name ?? 'Unassigned'}
            </span>{' '}
            · Scope: <span className="capitalize">{activeMembership?.scopeType ?? 'none'}</span> ·{' '}
            {formatErpDate(new Date().toISOString(), calendarMode, locale)}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveModule('workflows')}
            className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-800 whitespace-nowrap shrink-0"
          >
            Review Approval Queue ({pendingApprovals.length})
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Role-Scoped KPI Grid */}
      <section aria-label="Role-scoped key metrics" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {canViewFinance ? (
          <>
            <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>Cash & Bank Position</span>
                <Wallet className="h-4 w-4 text-blue-700 dark:text-blue-400" />
              </div>
              <p className="mt-2 font-mono text-xl font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                {formatMinorCurrency(cashPositionMinor, organization.currencyCode, locale)}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {openPeriodsCount} open fiscal period · {organization.currencyCode} ledger
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>Receivables / Payables</span>
                <FileCheck2 className="h-4 w-4 text-blue-700 dark:text-blue-400" />
              </div>
              <p className="mt-2 font-mono text-xl font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                {formatMinorCurrency(receivablesMinor, organization.currencyCode, locale)}
              </p>
              <p className="mt-1 font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                AP: {formatMinorCurrency(payablesMinor, organization.currencyCode, locale)} · Rev:{' '}
                {formatMinorCurrency(revenueMinor, organization.currencyCode, locale)}
              </p>
            </div>
          </>
        ) : (
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 sm:col-span-2 dark:border-slate-800 dark:bg-slate-900/60">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
              <Lock className="h-4 w-4 text-slate-400" />
              <span>Financial KPIs Restricted by Active Role Policy</span>
            </div>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
              Your active role ({activeRole?.name}) does not include{' '}
              <span className="font-mono">finance.invoice.view</span>. Aggregated cash, receivables,
              and revenue metrics are suppressed to prevent unauthorized financial disclosure.
            </p>
          </div>
        )}

        <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Pending Workflow Approvals</span>
            <ClipboardCheck className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          </div>
          <p className="mt-2 font-mono text-xl font-semibold text-slate-900 tabular-nums dark:text-slate-100">
            {pendingApprovals.length}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Approval cap:{' '}
            <span className="font-mono tabular-nums">
              {formatMinorCurrency(activeMembership?.approvalLimitMinor ?? 0, organization.currencyCode, locale)}
            </span>
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Governance & Structure</span>
            <Building2 className="h-4 w-4 text-blue-700 dark:text-blue-400" />
          </div>
          <p className="mt-2 font-mono text-lg font-semibold text-slate-900 tabular-nums whitespace-nowrap dark:text-slate-100">
            {branches.length} Branches · {departments.length} Depts
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {canViewUsers ? `${activeMembersCount} active members · ` : ''}
            {roles.filter((r) => r.status === 'active').length} active roles
          </p>
        </div>
      </section>

      {/* Main 2-Column Workspace Panels */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Pending Approval Queue */}
        <section className="min-w-0 rounded-lg border border-slate-200 bg-white lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3.5 sm:px-5 dark:border-slate-800">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Active Workflow & Approval Queue
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Separation-of-duties and spending limits are enforced server-side on every action.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveModule('workflows')}
              className="text-xs font-medium text-blue-700 hover:underline dark:text-blue-400 whitespace-nowrap shrink-0"
            >
              Open Workflows
            </button>
          </div>

          {pendingApprovals.length === 0 ? (
            <div className="px-5 py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              No pending approval items for the selected organization and branch filter.
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {pendingApprovals.map((wf) => (
                <li
                  key={wf.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 hover:bg-slate-50/70 sm:px-5 dark:hover:bg-slate-800/30"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono font-medium text-slate-700 dark:text-slate-300">
                        {wf.resourceId}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="capitalize">{wf.module}</span>
                      <span aria-hidden="true">·</span>
                      <span>Requested by {wf.requesterName}</span>
                    </div>
                    <p className="mt-1 truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                      {wf.title}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-mono text-sm font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                      {formatMinorCurrency(wf.amountMinor, wf.currencyCode, locale)}
                    </p>
                    <p className="mt-0.5 text-xs font-medium text-amber-700 capitalize dark:text-amber-400">
                      {wf.status.replace('_', ' ')}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Security, Audit & Role Scope Summary */}
        <section className="flex min-w-0 flex-col gap-6 lg:col-span-5">
          <div className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-blue-700 dark:text-blue-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Recent Audit & Policy Events
                </h2>
              </div>
              {canViewAudit && (
                <button
                  type="button"
                  onClick={() => setActiveModule('audit')}
                  className="text-xs font-medium text-blue-700 hover:underline dark:text-blue-400"
                >
                  Full Log
                </button>
              )}
            </div>

            {!canViewAudit ? (
              <div className="px-5 py-8 text-xs text-slate-500 dark:text-slate-400">
                Audit events require <span className="font-mono">audit.events.view</span> permission.
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {auditEvents.slice(0, 5).map((evt) => (
                  <li key={evt.id} className="px-5 py-3">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
                        {evt.action}
                      </span>
                      <span
                        className={
                          evt.outcome === 'denied'
                            ? 'font-semibold text-red-700 dark:text-red-400'
                            : 'font-medium text-emerald-700 dark:text-emerald-400'
                        }
                      >
                        {evt.outcome === 'denied' ? 'Denied' : 'Recorded'}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{evt.summary}</p>
                    <p className="mt-1 text-[11px] text-slate-400">
                      {evt.actorName} · {formatErpDate(evt.createdAt, calendarMode, locale)} ·{' '}
                      <span className="font-mono">{evt.correlationId}</span>
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <Users className="h-4 w-4 text-blue-700 dark:text-blue-400" />
              <span>Active Session Authorization Summary</span>
            </div>
            <dl className="mt-3 space-y-2 text-xs">
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">Granted Permission Keys</dt>
                <dd className="font-mono font-medium text-slate-900 tabular-nums dark:text-slate-100">
                  {activePermissions.length}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">Confidential HR / Payroll Access</dt>
                <dd className="font-medium text-slate-900 dark:text-slate-100">
                  {canViewHrConfidential ? 'Authorized' : 'Isolated (Denied)'}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">Blocked Policy Events Logged</dt>
                <dd className="font-mono font-medium text-slate-900 tabular-nums dark:text-slate-100">
                  {deniedAuditCount}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">Fiscal Year Start</dt>
                <dd className="text-slate-900 dark:text-slate-100">
                  {organization.fiscalYearStartMonth === 7 ? 'Hamle 1 (Ethiopian FY — July)' : `Month ${organization.fiscalYearStartMonth}`}
                </dd>
              </div>
            </dl>
          </div>
        </section>
      </div>
    </div>
  );
}
