'use client';

import React, { useMemo, useState } from 'react';
import { CheckCircle2, Plus, ShieldCheck, SlidersHorizontal, XCircle } from 'lucide-react';
import { useErp } from '../ErpProvider';
import { DataTable, type TableColumn } from '../DataTable';
import { PERMISSION_CATALOG } from '@/lib/erp/permissions';
import { CreateRoleSchema } from '@/lib/erp/schemas';
import { parseDecimalToMinorUnits } from '@/lib/erp/finance';
import { formatErpDate, formatMinorCurrency } from '@/lib/erp/localization';
import type { RoleDefinition } from '@/lib/erp/types';

export function RolesView() {
  const {
    activeDataset,
    activeOrgId,
    activeUser,
    organizations,
    mode,
    firebaseUser,
    calendarMode,
    locale,
    checkPermission,
    createRole,
    updateRole,
    recordAccessReview,
    exportDatasetCsv,
  } = useErp();

  const [tab, setTab] = useState<'roles' | 'create' | 'reviews' | 'policy-test'>('roles');
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null);

  // Create Role form
  const [roleName, setRoleName] = useState('');
  const [roleDesc, setRoleDesc] = useState('');
  const [roleLimitMajor, setRoleLimitMajor] = useState('500000');
  const [selectedPerms, setSelectedPerms] = useState<string[]>([
    'organization.settings.view',
    'workflow.request.view',
    'finance.invoice.view',
    'reports.view',
  ]);
  const [createError, setCreateError] = useState<string | null>(null);

  // Access review form
  const [reviewMemberId, setReviewMemberId] = useState('');
  const [reviewDecision, setReviewDecision] = useState<'confirmed' | 'revoked' | 'scope_reduced'>('confirmed');
  const [reviewNotes, setReviewNotes] = useState('');

  // Server-side policy tester state
  const [testOrgId, setTestOrgId] = useState(activeOrgId);
  const [testPermission, setTestPermission] = useState('finance.journal.post');
  const [testAmountMajor, setTestAmountMajor] = useState('2000000');
  const [testResult, setTestResult] = useState<{ allowed: boolean; code: string; reason: string } | null>(null);
  const [testingPolicy, setTestingPolicy] = useState(false);

  const groupedPermissions = useMemo(() => {
    const map = new Map<string, typeof PERMISSION_CATALOG>();
    for (const perm of PERMISSION_CATALOG) {
      const existing = map.get(perm.module) ?? [];
      existing.push(perm);
      map.set(perm.module, existing);
    }
    return Array.from(map.entries());
  }, []);

  if (!activeDataset) return null;

  const canManageRoles = checkPermission('security.roles.manage').allowed;
  const canReviewAccess = checkPermission('security.access_review.manage').allowed;
  const canExport = checkPermission('reports.export').allowed;

  const inspectedRole = activeDataset.roles.find((r) => r.id === selectedRoleId) ?? null;

  const togglePermissionKey = (key: string) => {
    setSelectedPerms((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const handleCreateRole = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    const capMinor = parseDecimalToMinorUnits(roleLimitMajor || '0');
    if (Number.isNaN(capMinor) || capMinor < 0) {
      setCreateError('Enter a valid non-negative approval limit.');
      return;
    }
    const parsed = CreateRoleSchema.safeParse({
      name: roleName,
      description: roleDesc,
      permissions: selectedPerms,
      maxApprovalLimitMinor: capMinor,
      isPlatformLevel: false,
    });
    if (!parsed.success) {
      setCreateError(parsed.error.issues[0]?.message ?? 'Invalid role definition.');
      return;
    }
    const res = await createRole(parsed.data);
    if (res.ok) {
      setRoleName('');
      setRoleDesc('');
      setTab('roles');
    } else if (res.error) {
      setCreateError(res.error);
    }
  };

  const handleRunPolicyCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    setTestingPolicy(true);
    setTestResult(null);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (mode === 'demo') {
        headers['x-erp-workspace-mode'] = 'demo';
      } else if (firebaseUser) {
        headers.authorization = `Bearer ${await firebaseUser.getIdToken()}`;
      }
      const amtMinor = parseDecimalToMinorUnits(testAmountMajor || '0');
      const res = await fetch('/api/erp/authorize', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          organizationId: testOrgId,
          permission: testPermission,
          amountMinor: Number.isNaN(amtMinor) ? 0 : amtMinor,
          demoPersonaId: activeUser?.uid,
        }),
      });
      const data = await res.json();
      setTestResult({
        allowed: Boolean(data.allowed),
        code: data.code ?? (res.ok ? 'ALLOWED' : 'DENIED'),
        reason: data.reason ?? data.error ?? 'Evaluated.',
      });
    } finally {
      setTestingPolicy(false);
    }
  };

  const roleColumns: TableColumn<RoleDefinition>[] = [
    {
      key: 'name',
      header: 'Role Name',
      sortable: true,
      sortValue: (r) => r.name,
      exportValue: (r) => r.name,
      render: (r) => (
        <div>
          <span className="font-medium text-slate-900 dark:text-slate-100">{r.name}</span>
          {r.isPlatformLevel && (
            <span className="ml-2 text-[11px] font-medium text-amber-700 dark:text-amber-400">
              Platform-Level
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'permissions',
      header: 'Permissions',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.permissions.length,
      exportValue: (r) => r.permissions.length,
      render: (r) => <span className="font-mono">{r.permissions.length} keys</span>,
    },
    {
      key: 'maxApprovalLimitMinor',
      header: 'Max Approval Cap',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.maxApprovalLimitMinor,
      exportValue: (r) => (r.maxApprovalLimitMinor / 100).toFixed(2),
      render: (r) => (
        <span className="font-mono">
          {formatMinorCurrency(r.maxApprovalLimitMinor, activeDataset.organization.currencyCode, locale)}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      exportValue: (r) => r.status,
      render: (r) => (
        <span
          className={
            r.status === 'active'
              ? 'font-medium text-emerald-700 dark:text-emerald-400'
              : 'text-slate-400'
          }
        >
          {r.status === 'active' ? 'Active' : 'Inactive'}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (r) => (
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => setSelectedRoleId(r.id === selectedRoleId ? null : r.id)}
            className="rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {r.id === selectedRoleId ? 'Close Matrix' : 'Inspect'}
          </button>
          {!r.isPlatformLevel && (
            <button
              type="button"
              disabled={!canManageRoles}
              onClick={() =>
                void updateRole(r.id, {
                  status: r.status === 'active' ? 'inactive' : 'active',
                })
              }
              className="rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300"
            >
              {r.status === 'active' ? 'Deactivate' : 'Activate'}
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Roles, Granular Permissions & Access Reviews
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Deny-by-default hybrid RBAC/ABAC administration. All roles are editable by authorized administrators; platform-level privileges remain isolated.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-md border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-slate-900">
          {(
            [
              ['roles', `Roles (${activeDataset.roles.length})`],
              ['create', 'Create Role'],
              ['reviews', 'Access Reviews'],
              ['policy-test', 'Server Policy Test'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                tab === id
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'roles' && (
        <div className="space-y-6">
          <DataTable
            title="Configurable Organization Roles"
            data={activeDataset.roles}
            columns={roleColumns}
            rowKey={(r) => r.id}
            searchPlaceholder="Search roles by name or description..."
            searchFilter={(r, q) =>
              `${r.name} ${r.description}`.toLowerCase().includes(q)
            }
            canExport={canExport}
            onExport={(rows) => void exportDatasetCsv('roles-catalog', rows)}
          />

          {inspectedRole && (
            <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Permission Matrix — {inspectedRole.name}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {inspectedRole.description}
                  </p>
                </div>
                <span className="font-mono text-xs text-slate-600 dark:text-slate-300">
                  {inspectedRole.permissions.length} / {PERMISSION_CATALOG.length} keys granted
                </span>
              </div>

              <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {groupedPermissions.map(([modName, perms]) => (
                  <div
                    key={modName}
                    className="rounded border border-slate-200 p-3 dark:border-slate-800"
                  >
                    <p className="text-xs font-semibold capitalize text-slate-800 dark:text-slate-200">
                      {modName}
                    </p>
                    <div className="mt-2 space-y-1.5">
                      {perms.map((p) => {
                        const granted = inspectedRole.permissions.includes(p.key);
                        return (
                          <label
                            key={p.key}
                            className="flex cursor-pointer items-start gap-2 text-xs text-slate-600 dark:text-slate-300"
                          >
                            <input
                              type="checkbox"
                              checked={granted}
                              disabled={!canManageRoles || inspectedRole.isPlatformLevel}
                              onChange={() => {
                                const next = granted
                                  ? inspectedRole.permissions.filter((k) => k !== p.key)
                                  : [...inspectedRole.permissions, p.key];
                                void updateRole(inspectedRole.id, { permissions: next });
                              }}
                              className="mt-0.5 rounded border-slate-300 text-blue-700"
                            />
                            <span className="min-w-0">
                              <span className="block font-mono text-[11px] text-slate-800 dark:text-slate-200">
                                {p.key}
                              </span>
                              <span className="text-[11px] text-slate-500">{p.label}</span>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'create' && (
        <form
          onSubmit={handleCreateRole}
          className="rounded-lg border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            <SlidersHorizontal className="h-4 w-4 text-blue-700 dark:text-blue-400" />
            <h2>Create Custom Organization Role</h2>
          </div>

          <div className="mt-4 grid gap-4 md:grid-cols-3">
            <div>
              <label htmlFor="new-role-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Role Name
              </label>
              <input
                id="new-role-name"
                type="text"
                required
                placeholder="e.g. Regional Cost Controller"
                value={roleName}
                onChange={(e) => setRoleName(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="new-role-limit" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Max Approval Limit ({activeDataset.organization.currencyCode})
              </label>
              <input
                id="new-role-limit"
                type="text"
                value={roleLimitMajor}
                onChange={(e) => setRoleLimitMajor(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="new-role-desc" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Role Purpose / Description
              </label>
              <input
                id="new-role-desc"
                type="text"
                placeholder="Controls branch budgets and reviews vouchers."
                value={roleDesc}
                onChange={(e) => setRoleDesc(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="mt-6">
            <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Select Stable Permission Keys ({selectedPerms.length} selected)
            </p>
            <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {groupedPermissions.map(([modName, perms]) => (
                <div
                  key={modName}
                  className="rounded border border-slate-200 p-3 dark:border-slate-800"
                >
                  <p className="text-xs font-semibold capitalize text-slate-800 dark:text-slate-200">
                    {modName}
                  </p>
                  <div className="mt-2 space-y-1.5">
                    {perms.map((p) => (
                      <label
                        key={p.key}
                        className="flex cursor-pointer items-start gap-2 text-xs text-slate-600 dark:text-slate-300"
                      >
                        <input
                          type="checkbox"
                          checked={selectedPerms.includes(p.key)}
                          onChange={() => togglePermissionKey(p.key)}
                          className="mt-0.5 rounded border-slate-300 text-blue-700"
                        />
                        <span>
                          <span className="block font-mono text-[11px] text-slate-800 dark:text-slate-200">
                            {p.key}
                          </span>
                          <span className="text-[11px] text-slate-500">{p.label}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {createError && (
            <p className="mt-4 text-xs text-red-600 dark:text-red-400">{createError}</p>
          )}

          <div className="mt-5 flex justify-end">
            <button
              type="submit"
              disabled={!canManageRoles}
              className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-45"
            >
              <Plus className="h-3.5 w-3.5" />
              {canManageRoles ? 'Create Custom Role' : 'Requires security.roles.manage'}
            </button>
          </div>
        </form>
      )}

      {tab === 'reviews' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Periodic Access Review History ({activeDataset.accessReviews.length})
            </h2>
            {activeDataset.accessReviews.length === 0 ? (
              <p className="mt-4 text-xs text-slate-500">No access certifications logged yet.</p>
            ) : (
              <ul className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
                {activeDataset.accessReviews.map((rev) => (
                  <li key={rev.id} className="py-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-slate-900 dark:text-slate-100">
                        {rev.targetUserName} — {rev.targetRoleName}
                      </span>
                      <span className="font-medium capitalize text-emerald-700 dark:text-emerald-400">
                        {rev.decision.replace('_', ' ')}
                      </span>
                    </div>
                    <p className="mt-1 text-slate-600 dark:text-slate-300">{rev.notes}</p>
                    <p className="mt-1 text-[11px] text-slate-400">
                      Reviewed by {rev.reviewerName} · {formatErpDate(rev.reviewedAt, calendarMode, locale)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Record Access Certification
            </h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const target =
                  activeDataset.memberships.find((m) => m.id === reviewMemberId) ??
                  activeDataset.memberships[0];
                if (!target) return;
                await recordAccessReview({
                  targetUserId: target.userId,
                  targetUserName: target.displayName,
                  targetRoleName: target.roleName,
                  decision: reviewDecision,
                  notes: reviewNotes || 'Quarterly access certification completed.',
                });
                setReviewNotes('');
              }}
              className="mt-4 space-y-3"
            >
              <div>
                <label htmlFor="rev-member" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Member Under Review
                </label>
                <select
                  id="rev-member"
                  value={reviewMemberId || activeDataset.memberships[0]?.id || ''}
                  onChange={(e) => setReviewMemberId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {activeDataset.memberships.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.displayName} ({m.roleName})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="rev-dec" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Certification Decision
                </label>
                <select
                  id="rev-dec"
                  value={reviewDecision}
                  onChange={(e) =>
                    setReviewDecision(e.target.value as 'confirmed' | 'revoked' | 'scope_reduced')
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="confirmed">Confirm Access</option>
                  <option value="scope_reduced">Reduce Scope</option>
                  <option value="revoked">Recommend Revocation</option>
                </select>
              </div>
              <div>
                <label htmlFor="rev-notes" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Audit Notes
                </label>
                <textarea
                  id="rev-notes"
                  rows={3}
                  required
                  placeholder="Document business justification or compliance finding..."
                  value={reviewNotes}
                  onChange={(e) => setReviewNotes(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <button
                type="submit"
                disabled={!canReviewAccess}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-45"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                Record Access Review
              </button>
            </form>
          </div>
        </div>
      )}

      {tab === 'policy-test' && (
        <div className="max-w-2xl rounded-lg border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Live Server-Side Authorization & Tenant Isolation Verifier
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Invokes <span className="font-mono">POST /api/erp/authorize</span> on the server using your active identity to verify deny-by-default rules, cross-tenant rejection, and monetary thresholds.
          </p>

          <form onSubmit={handleRunPolicyCheck} className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="pt-org" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Target Organization ID
              </label>
              <select
                id="pt-org"
                value={testOrgId}
                onChange={(e) => setTestOrgId(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {organizations.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.id} ({o.name})
                  </option>
                ))}
                <option value="org-unauthorized-external-demo">
                  org-unauthorized-external-demo (Cross-Tenant Probe)
                </option>
              </select>
            </div>
            <div>
              <label htmlFor="pt-perm" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Permission Key
              </label>
              <select
                id="pt-perm"
                value={testPermission}
                onChange={(e) => setTestPermission(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {PERMISSION_CATALOG.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.key}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="pt-amt" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Transaction Amount ({activeDataset.organization.currencyCode})
              </label>
              <input
                id="pt-amt"
                type="text"
                value={testAmountMajor}
                onChange={(e) => setTestAmountMajor(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div className="flex items-end">
              <button
                type="submit"
                disabled={testingPolicy}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50"
              >
                {testingPolicy ? 'Evaluating...' : 'Evaluate Server Policy'}
              </button>
            </div>
          </form>

          {testResult && (
            <div
              className={`mt-4 flex items-start gap-2.5 rounded-md border p-3.5 text-xs ${
                testResult.allowed
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-200'
                  : 'border-red-200 bg-red-50 text-red-900 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-200'
              }`}
            >
              {testResult.allowed ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <div>
                <p className="font-mono font-semibold">{testResult.code}</p>
                <p className="mt-0.5">{testResult.reason}</p>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
