'use client';

import React, { useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Clock,
  Database,
  Download,
  Lock,
  Server,
  ShieldAlert,
} from 'lucide-react';
import { useErp } from '../ErpProvider';
import { MODULE_REGISTRY } from '@/lib/erp/permissions';
import { formatErpDate, formatMinorCurrency } from '@/lib/erp/localization';
import type { ModuleId } from '@/lib/erp/types';

const POSTGRES_SCHEMA_OVERVIEW = `-- Implemented PostgreSQL Production Migrations:
--   1. db/migrations/0001_initial_erp_schema.sql
--      Core (organizations, branches, departments, warehouses, roles, memberships)
--      Finance (accounts, fiscal_periods, journal_entries, journal_lines)
--      Inventory (stock_items, stock_movements with CHECK reserved_qty <= on_hand_qty)
--      Procurement (suppliers, purchase_requisitions, purchase_orders, goods_receipts, supplier_invoices, supplier_payments)
--      Sales (customers, sales_orders, sales_deliveries, sales_invoices, customer_payments)
--      Governance (idempotency_keys, audit_events with SHA-256 chain, outbox_events)
--      All monetary fields use NUMERIC(19,4); all FKs are tenant-composite (organization_id, id).
--   2. db/migrations/0002_rls_and_integrity_triggers.sql
--      DEFERRABLE INITIALLY DEFERRED double-entry balance & open-period triggers,
--      append-only ledger immutability triggers, FORCE ROW LEVEL SECURITY across every table,
--      and least-privilege erp_app_role (NOSUPERUSER, NOBYPASSRLS).
--   3. Migration Runbook: docs/POSTGRES_MIGRATION.md | CLI: npx tsx scripts/migrate-postgres.ts`;

export function SystemAdminView() {
  const { locale, setLocale, calendarMode, setCalendarMode, theme, toggleTheme, firestoreHealth } = useErp();
  const [healthStatus, setHealthStatus] = useState<string | null>(null);

  const checkHealthEndpoint = async () => {
    const res = await fetch('/api/health');
    const data = await res.json();
    setHealthStatus(JSON.stringify(data, null, 2));
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4 dark:border-slate-800">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          System Administration, Localization & Production Migration Plan
        </h1>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Configure Ethiopian localization defaults, inspect phased implementation progress, review architecture boundaries, and verify health endpoints.
        </p>
      </div>

      {/* Localization & Display Preferences */}
      <section className="grid gap-6 lg:grid-cols-12">
        <div className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-6 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Ethiopian Localization & Internationalization Controls
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Internal dates remain ISO-8601 UTC and transaction values stay in exact integer minor units; localization strictly governs presentation.
          </p>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="sys-locale" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Interface Language
              </label>
              <select
                id="sys-locale"
                value={locale}
                onChange={(e) => setLocale(e.target.value as 'en' | 'am' | 'om')}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="en">English (Global / ET)</option>
                <option value="am">አማርኛ (Amharic)</option>
                <option value="om">Afaan Oromoo (Architecture Scaffold)</option>
              </select>
            </div>

            <div>
              <label htmlFor="sys-cal" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Calendar Display System
              </label>
              <select
                id="sys-cal"
                value={calendarMode}
                onChange={(e) => setCalendarMode(e.target.value as 'gregorian' | 'ethiopian')}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="gregorian">Gregorian Calendar</option>
                <option value="ethiopian">Ethiopian Calendar (E.C. / ዓ.ም)</option>
              </select>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 text-xs dark:border-slate-800">
            <span>
              Today in active display:{' '}
              <strong className="font-mono text-slate-900 dark:text-slate-100">
                {formatErpDate(new Date().toISOString(), calendarMode, locale)}
              </strong>
            </span>
            <button
              type="button"
              onClick={toggleTheme}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Switch to {theme === 'light' ? 'Dark' : 'Light'} Theme
            </button>
          </div>
        </div>

        {/* Health & Deployment Verification */}
        <div className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <Server className="h-4 w-4 text-blue-700 dark:text-blue-400" />
              <h2>Backend Health & Managed vs. Self-Hosted Boundary</h2>
            </div>
            <button
              type="button"
              onClick={() => void checkHealthEndpoint()}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Probe /api/health
            </button>
          </div>

          <ul className="mt-3 space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
            <li>
              <strong>Managed Cloud Services (Phase 1):</strong> Firebase Authentication (Google SSO), Cloud Firestore ({firestoreHealth}), Firebase Security Rules.
            </li>
            <li>
              <strong>Customer-Controlled Infrastructure Ready:</strong> Next.js standalone container (<span className="font-mono">Dockerfile</span>), <span className="font-mono">docker-compose.yml</span> with PostgreSQL 16 + Redis + Nginx TLS reverse proxy, backup scripts (<span className="font-mono">scripts/backup-postgres.sh</span>).
            </li>
            <li>
              <strong>Replaceable Persistence Adapters:</strong> Active prototype preserved via <span className="font-mono">FirestoreErpRepository</span> (<span className="font-mono">ERP_STORAGE_DRIVER=firebase</span>); switch to <span className="font-mono">PostgresErpRepository</span> (<span className="font-mono">ERP_STORAGE_DRIVER=postgres</span>) following <span className="font-mono">docs/POSTGRES_MIGRATION.md</span>.
            </li>
          </ul>

          {healthStatus && (
            <pre className="mt-3 overflow-x-auto rounded border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
              {healthStatus}
            </pre>
          )}
        </div>
      </section>

      {/* Phased Implementation Checklist & Honest Status Matrix */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Phased Implementation Checklist & Transparent Status
        </h2>
        <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {[
            {
              phase: 'Phase 1 — Foundation (Implemented)',
              done: true,
              items: [
                'Modular monolith & 16-module navigation',
                'Firebase Auth + Cloud Firestore + Hardened Security Rules',
                'Multi-company isolation & organization/branch/dept setup',
                'Configurable RBAC roles, 46 permission keys & approval limits',
                'Reusable workflow engine with separation of duties',
                'Append-only audit trail & permission-gated CSV export',
                'Automated security, workflow & finance unit tests',
              ],
            },
            {
              phase: 'Phase 2 — Core Finance (Prototype / Next)',
              done: false,
              items: [
                'Interactive Chart of Accounts, Periods & Journal Validator (Live Prototype)',
                'PostgreSQL ACID transactional ledger adapter (Contract + DDL Ready)',
                'Full AP/AR invoicing, bank reconciliation & financial statements (Pending PG)',
              ],
            },
            {
              phase: 'Phase 3 — Supply Chain & Sales (Blueprint)',
              done: false,
              items: [
                'RFQ quotation comparison, POs & 3-way matching',
                'Transactional multi-warehouse stock ledger & batch/expiry tracking',
                'CRM pipeline, sales orders & credit-limit enforcement',
              ],
            },
            {
              phase: 'Phase 4–5 — HR, Payroll & Pilot (Blueprint)',
              done: false,
              items: [
                'Confidential HR PII split-storage enforced in rules',
                'Configurable Ethiopian tax/pension simulator (Requires legal validation)',
                'Object storage signed URLs, penetration testing & customer pilot',
              ],
            },
          ].map((col) => (
            <div key={col.phase} className="rounded border border-slate-200 p-4 dark:border-slate-800">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                {col.done ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <Clock className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                )}
                <span>{col.phase}</span>
              </div>
              <ul className="mt-2.5 space-y-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                {col.items.map((item) => (
                  <li key={item}>· {item}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      {/* PostgreSQL Production Schema & Migrations Summary */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
          <Database className="h-4 w-4 text-blue-700 dark:text-blue-400" />
          <h2>PostgreSQL Production Adapter &amp; Relational Migrations</h2>
        </div>
        <pre className="mt-3 overflow-x-auto rounded border border-slate-200 bg-slate-50 p-4 font-mono text-[11px] leading-relaxed text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
          {POSTGRES_SCHEMA_OVERVIEW}
        </pre>
      </section>
    </div>
  );
}

export function NotificationsView() {
  const { activeDataset, calendarMode, locale, markNotificationRead } = useErp();
  if (!activeDataset) return null;

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4 dark:border-slate-800">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Notifications & Security Alerts
        </h1>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          User-scoped workflow and security notifications governed by <span className="font-mono">/notifications/{'{notificationId}'}</span> ownership rules.
        </p>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        {activeDataset.notifications.length === 0 ? (
          <div className="px-6 py-12 text-center text-xs text-slate-500">
            No unread notifications for your active account in {activeDataset.organization.name}.
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {activeDataset.notifications.map((n) => (
              <li key={n.id} className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
                <div className="flex items-start gap-3">
                  <Bell className="mt-0.5 h-4 w-4 shrink-0 text-blue-700 dark:text-blue-400" />
                  <div>
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">{n.title}</p>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">{n.message}</p>
                    <p className="mt-1 text-[11px] text-slate-400">
                      {n.category} · {formatErpDate(n.createdAt, calendarMode, locale)}
                    </p>
                  </div>
                </div>
                {!n.read ? (
                  <button
                    type="button"
                    onClick={() => markNotificationRead(n.id)}
                    className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                  >
                    Mark Read
                  </button>
                ) : (
                  <span className="text-xs text-slate-400">Read</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export function ReportsView() {
  const { activeDataset, locale, checkPermission, exportDatasetCsv } = useErp();
  if (!activeDataset) return null;

  const canExport = checkPermission('reports.export').allowed;
  const canViewFinance = checkPermission('finance.invoice.view').allowed;
  const canViewHrConfidential = checkPermission('hr.confidential.view').allowed;

  const handleExportSampleEmployees = async () => {
    // Demonstrates server-side PII/Salary redaction when caller lacks hr.confidential.view
    const syntheticRows = [
      {
        employeeCode: 'EMP-ET-001',
        fullName: 'Selamawit Tadesse',
        department: 'Corporate Finance & Treasury',
        branch: 'ADD-HQ',
        baseSalaryMinor: 4200000,
        tinNumber: '0041920001',
      },
      {
        employeeCode: 'EMP-ET-002',
        fullName: 'Bereket Alemu',
        department: 'Procurement & Supply Chain',
        branch: 'ADD-HQ',
        baseSalaryMinor: 2850000,
        tinNumber: '0041920002',
      },
    ];
    await exportDatasetCsv('employee-directory-report', syntheticRows);
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4 dark:border-slate-800">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Role-Scoped Reporting & Controlled Exports
        </h1>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Exports pass through <span className="font-mono">POST /api/erp/export</span> with permission enforcement, CSV formula-injection neutralization, confidential column redaction, and audit logging.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Governance & Access Report
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Active memberships ({activeDataset.memberships.length}), roles ({activeDataset.roles.length}), and approval limits.
          </p>
          <button
            type="button"
            onClick={() =>
              void exportDatasetCsv(
                'governance-memberships',
                activeDataset.memberships.map((m) => ({
                  displayName: m.displayName,
                  roleName: m.roleName,
                  scopeType: m.scopeType,
                  approvalLimit: (m.approvalLimitMinor / 100).toFixed(2),
                  status: m.status,
                }))
              )
            }
            className="mt-4 inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
          >
            <Download className="h-3.5 w-3.5" />
            {canExport ? 'Export CSV' : 'Export (Permission Checked)'}
          </button>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Trial Balance Summary (Prototype)
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {canViewFinance
              ? `${activeDataset.accounts.length} active general ledger accounts in ${activeDataset.organization.currencyCode}.`
              : 'Suppressed: requires finance.invoice.view permission.'}
          </p>
          <button
            type="button"
            disabled={!canViewFinance}
            onClick={() =>
              void exportDatasetCsv(
                'trial-balance-prototype',
                activeDataset.accounts.map((a) => ({
                  code: a.code,
                  name: a.name,
                  category: a.category,
                  balance: formatMinorCurrency(a.balanceMinor, activeDataset.organization.currencyCode, locale),
                }))
              )
            }
            className="mt-4 inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200"
          >
            <Download className="h-3.5 w-3.5" />
            Export Trial Balance
          </button>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            HR Directory Export (PII-Redacted)
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {canViewHrConfidential
              ? 'Your role holds hr.confidential.view; salary & TIN columns permitted.'
              : 'Salary and TIN fields are automatically stripped server-side before download.'}
          </p>
          <button
            type="button"
            onClick={() => void handleExportSampleEmployees()}
            className="mt-4 inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
          >
            <Download className="h-3.5 w-3.5" />
            Test Confidential-Filtered Export
          </button>
        </div>
      </div>
    </div>
  );
}

export function ModuleBlueprintView({ moduleId }: { moduleId: ModuleId }) {
  const { activeDataset, checkPermission, setActiveModule } = useErp();
  const meta = MODULE_REGISTRY.find((m) => m.id === moduleId);
  if (!meta || !activeDataset) return null;

  const canViewHrConfidential = checkPermission('hr.confidential.view').allowed;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {meta.defaultTitle}
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Planned Delivery: <span className="font-mono uppercase">{meta.phase}</span> · Status:{' '}
            <span className="font-medium text-slate-800 dark:text-slate-200">{meta.statusLabel}</span> ·
            Required Permission: <span className="font-mono">{meta.requiredPermission ?? 'authenticated'}</span>
          </p>
        </div>

        <button
          type="button"
          onClick={() => setActiveModule('workflows')}
          className="rounded-md bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800"
        >
          Open Active Workflow Engine
        </button>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-start gap-3">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-blue-700 dark:text-blue-400" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Module Architecture Contract (Not Yet Production-Implemented)
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              {meta.description} Per the phased delivery roadmap, Phase 1 delivers the full security,
              multi-tenant, RBAC, workflow, audit, and localization foundation first so this module
              inherits server-enforced authorization and audit trails without mocked transaction claims.
            </p>
          </div>
        </div>

        <div className="mt-6 grid gap-4 border-t border-slate-100 pt-5 sm:grid-cols-2 dark:border-slate-800">
          <div>
            <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Documented Module Relationships
            </h3>
            <ul className="mt-2 space-y-1 text-xs text-slate-600 dark:text-slate-300">
              {meta.relationships.map((rel) => {
                const target = MODULE_REGISTRY.find((m) => m.id === rel);
                return (
                  <li key={rel}>
                    · Connects to{' '}
                    <button
                      type="button"
                      onClick={() => setActiveModule(rel as ModuleId)}
                      className="font-medium text-blue-700 hover:underline dark:text-blue-400"
                    >
                      {target?.defaultTitle ?? rel}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          <div>
            <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Enforced Security & Integrity Prerequisites
            </h3>
            <ul className="mt-2 space-y-1 text-xs text-slate-600 dark:text-slate-300">
              <li>· Organization ID isolation enforced in Firestore rules & backend APIs</li>
              <li>· Approval actions routed through the centralized Workflow Engine</li>
              <li>· Append-only audit events generated on every state change</li>
              {moduleId === 'hr' && (
                <li>
                  · Confidential HR PII Status:{' '}
                  <strong className={canViewHrConfidential ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}>
                    {canViewHrConfidential ? 'Authorized (hr.confidential.view)' : 'Blocked for active role'}
                  </strong>
                </li>
              )}
              {moduleId === 'inventory' && (
                <li>· Stock transfers require atomic PostgreSQL transactions in Phase 3</li>
              )}
              {moduleId === 'documents' && (
                <li>· Private object storage with short-lived authorized signed URLs (no base64 in Firestore)</li>
              )}
            </ul>
          </div>
        </div>
      </div>

      {moduleId === 'hr' && !canViewHrConfidential && (
        <div className="flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
          <Lock className="h-4 w-4 shrink-0 text-slate-400" />
          <span>
            Confidential salary, TIN, and contract fields under <span className="font-mono">/organizations/{activeDataset.organization.id}/hrConfidential</span> are strictly denied to your active role.
          </span>
        </div>
      )}
    </div>
  );
}
