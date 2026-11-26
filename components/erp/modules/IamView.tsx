'use client';

import React, { useState } from 'react';
import { ShieldOff, UserPlus } from 'lucide-react';
import { useErp } from '../ErpProvider';
import { DataTable, type TableColumn } from '../DataTable';
import { InviteMemberSchema } from '@/lib/erp/schemas';
import { parseDecimalToMinorUnits } from '@/lib/erp/finance';
import { formatMinorCurrency } from '@/lib/erp/localization';
import type { AuthorizationScopeType, OrganizationMembership } from '@/lib/erp/types';

export function IamView() {
  const {
    activeDataset,
    activeUser,
    locale,
    checkPermission,
    inviteMember,
    updateMemberAssignment,
    exportDatasetCsv,
  } = useErp();

  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [roleId, setRoleId] = useState('role-accountant');
  const [scopeType, setScopeType] = useState<AuthorizationScopeType>('organization');
  const [scopeId, setScopeId] = useState('');
  const [limitMajor, setLimitMajor] = useState('150000');
  const [formError, setFormError] = useState<string | null>(null);

  if (!activeDataset) return null;

  const canManageUsers = checkPermission('security.users.manage').allowed;
  const canExport = checkPermission('reports.export').allowed;

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const limitMinor = parseDecimalToMinorUnits(limitMajor || '0');
    if (Number.isNaN(limitMinor) || limitMinor < 0) {
      setFormError('Enter a valid non-negative monetary approval limit.');
      return;
    }

    const parsed = InviteMemberSchema.safeParse({
      displayName,
      email,
      roleId,
      scopeType,
      scopeId,
      approvalLimitMinor: limitMinor,
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Check member details.');
      return;
    }

    const res = await inviteMember(parsed.data);
    if (res.ok) {
      setDisplayName('');
      setEmail('');
    } else if (res.error) {
      setFormError(res.error);
    }
  };

  const columns: TableColumn<OrganizationMembership>[] = [
    {
      key: 'displayName',
      header: 'Member',
      sortable: true,
      sortValue: (m) => m.displayName,
      exportValue: (m) => m.displayName,
      render: (m) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{m.displayName}</p>
          <p className="font-mono text-[11px] text-slate-500">{m.emailMasked ?? m.userId}</p>
        </div>
      ),
    },
    {
      key: 'roleName',
      header: 'Assigned Role',
      sortable: true,
      sortValue: (m) => m.roleName,
      exportValue: (m) => m.roleName,
      render: (m) => (
        <div>
          <span className="font-medium text-slate-800 dark:text-slate-200">{m.roleName}</span>
          {m.isHrAuthorized && (
            <span className="ml-2 text-[11px] text-blue-700 dark:text-blue-400">HR-PII</span>
          )}
        </div>
      ),
    },
    {
      key: 'scopeType',
      header: 'Data Scope',
      exportValue: (m) => `${m.scopeType}${m.scopeId ? `:${m.scopeId}` : ''}`,
      render: (m) => (
        <span className="capitalize">
          {m.scopeType}
          {m.scopeId ? (
            <span className="ml-1 font-mono text-[11px] text-slate-500">({m.scopeId})</span>
          ) : null}
        </span>
      ),
    },
    {
      key: 'approvalLimitMinor',
      header: 'Approval Limit',
      align: 'right',
      sortable: true,
      sortValue: (m) => m.approvalLimitMinor,
      exportValue: (m) => (m.approvalLimitMinor / 100).toFixed(2),
      render: (m) => (
        <span className="font-mono">
          {formatMinorCurrency(m.approvalLimitMinor, activeDataset.organization.currencyCode, locale)}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      exportValue: (m) => m.status,
      render: (m) => (
        <span
          className={
            m.status === 'active'
              ? 'font-medium text-emerald-700 dark:text-emerald-400'
              : m.status === 'invited'
              ? 'font-medium text-amber-700 dark:text-amber-400'
              : 'font-medium text-red-700 dark:text-red-400'
          }
        >
          {m.status === 'active' ? 'Active' : m.status === 'invited' ? 'Invited' : 'Revoked'}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Access Control',
      align: 'right',
      render: (m) => {
        const isSelf = m.userId === activeUser?.uid;
        return (
          <div className="flex items-center justify-end gap-2">
            {m.status !== 'active' ? (
              <button
                type="button"
                disabled={!canManageUsers}
                onClick={() => void updateMemberAssignment(m.id, { status: 'active' })}
                className="rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-40 dark:border-slate-700 dark:text-emerald-400 dark:hover:bg-emerald-950/40"
              >
                Activate
              </button>
            ) : (
              <button
                type="button"
                disabled={!canManageUsers}
                onClick={() => void updateMemberAssignment(m.id, { status: 'revoked' })}
                title={isSelf ? 'Self-modification is blocked by anti-escalation policy' : `Revoke access for ${m.displayName}`}
                className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 disabled:opacity-40 dark:border-slate-700 dark:text-red-400 dark:hover:bg-red-950/40"
              >
                <ShieldOff className="h-3 w-3" />
                {isSelf ? 'Self-Locked' : 'Revoke'}
              </button>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4 dark:border-slate-800">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Identity & Organization Memberships
        </h1>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Manage tenant memberships, data scopes, approval thresholds, and account revocation. Self-privilege escalation and unverified identities are strictly blocked.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <DataTable
            title={`Tenant Members (${activeDataset.memberships.length})`}
            data={activeDataset.memberships}
            columns={columns}
            rowKey={(m) => m.id}
            searchPlaceholder="Search members by name, role, or scope..."
            searchFilter={(m, q) =>
              `${m.displayName} ${m.roleName} ${m.scopeType} ${m.status}`.toLowerCase().includes(q)
            }
            canExport={canExport}
            onExport={(rows) => void exportDatasetCsv('organization-members', rows)}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            <UserPlus className="h-4 w-4 text-blue-700 dark:text-blue-400" />
            <h2>Invite Member & Assign Scope</h2>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Invitations enforce role approval caps and prevent assigning platform-level roles.
          </p>

          <form onSubmit={handleInvite} className="mt-4 space-y-3">
            <div>
              <label htmlFor="inv-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Full Name
              </label>
              <input
                id="inv-name"
                type="text"
                required
                placeholder="e.g. Tigist Haile"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="inv-email" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Corporate Email
              </label>
              <input
                id="inv-email"
                type="email"
                required
                placeholder="tigist.haile@company.et"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="inv-role" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Role Assignment
              </label>
              <select
                id="inv-role"
                value={roleId}
                onChange={(e) => setRoleId(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {activeDataset.roles
                  .filter((r) => r.status === 'active')
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} {r.isPlatformLevel ? '(Platform-Restricted)' : ''}
                    </option>
                  ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="inv-scope" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Data Scope
                </label>
                <select
                  id="inv-scope"
                  value={scopeType}
                  onChange={(e) => setScopeType(e.target.value as AuthorizationScopeType)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="organization">Organization</option>
                  <option value="branch">Branch</option>
                  <option value="department">Department</option>
                  <option value="warehouse">Warehouse</option>
                  <option value="project">Project</option>
                  <option value="assigned">Assigned Records</option>
                </select>
              </div>
              <div>
                <label htmlFor="inv-limit" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Approval Limit ({activeDataset.organization.currencyCode})
                </label>
                <input
                  id="inv-limit"
                  type="text"
                  value={limitMajor}
                  onChange={(e) => setLimitMajor(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>
            {scopeType !== 'organization' && (
              <div>
                <label htmlFor="inv-scope-id" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Scope Target ({scopeType === 'branch' ? 'Branch' : 'Identifier'})
                </label>
                {scopeType === 'branch' ? (
                  <select
                    id="inv-scope-id"
                    value={scopeId}
                    onChange={(e) => setScopeId(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="">Select branch...</option>
                    {activeDataset.branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.code} — {b.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id="inv-scope-id"
                    type="text"
                    placeholder="e.g. dept-fin"
                    value={scopeId}
                    onChange={(e) => setScopeId(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                )}
              </div>
            )}

            {formError && <p className="text-xs text-red-600 dark:text-red-400">{formError}</p>}

            <button
              type="submit"
              disabled={!canManageUsers}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-45"
            >
              <UserPlus className="h-3.5 w-3.5" />
              {canManageUsers ? 'Send Authorized Invitation' : 'Requires security.users.manage'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
