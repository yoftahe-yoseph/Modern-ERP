'use client';

import React, { useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Globe2,
  Lock,
  LogOut,
  ShieldCheck,
  ArrowRight,
} from 'lucide-react';
import { useErp } from './ErpProvider';
import { CreateOrganizationSchema } from '@/lib/erp/schemas';
import { getFirebaseProjectMeta } from '@/lib/firebase/client';

export function AuthPortal() {
  const {
    mode,
    activeUser,
    organizations,
    loadingData,
    firestoreHealth,
    signInWithGoogle,
    enterDemoWorkspace,
    signOutWorkspace,
    createOrganization,
    banner,
    clearBanner,
  } = useErp();

  const [orgName, setOrgName] = useState('Abyssinia Industrial & Trading');
  const [legalName, setLegalName] = useState('Abyssinia Industrial & Trading PLC');
  const [tinNumber, setTinNumber] = useState('0041928374');
  const [vatNumber, setVatNumber] = useState('VAT-ET-1048291');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const projectMeta = getFirebaseProjectMeta();

  const handleProvisionOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const parsed = CreateOrganizationSchema.safeParse({
      name: orgName,
      legalName,
      tinNumber,
      vatNumber,
      countryCode: 'ET',
      currencyCode: 'ETB',
      calendarMode: 'gregorian',
      fiscalYearStartMonth: 7,
      brandingName: orgName,
      brandingMonogram: orgName
        .split(/\s+/)
        .map((w) => w[0])
        .join('')
        .slice(0, 2)
        .toUpperCase(),
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message || 'Check organization fields.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await createOrganization(parsed.data);
      if (!res.ok && res.error) setFormError(res.error);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to create organization.');
    } finally {
      setSubmitting(false);
    }
  };

  // Authenticated via Firebase Auth, but has zero active organization memberships yet:
  // Demonstrates authenticated identity != automatic access to any tenant records.
  if (mode === 'firebase' && activeUser && organizations.length === 0) {
    return (
      <div className="flex min-h-screen flex-col bg-slate-50 dark:bg-slate-950 lg:flex-row">
        <aside className="flex flex-col justify-between bg-[#0F1E3A] p-8 text-slate-100 lg:w-[420px] lg:p-10">
          <div>
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-md bg-blue-600 font-display text-sm font-bold text-white">
                EE
              </div>
              <span className="font-display text-lg font-semibold tracking-tight text-white">
                Enterprise ERP
              </span>
            </div>
            <h1 className="mt-10 font-display text-2xl font-semibold tracking-tight text-white">
              Authenticated Identity Verified — Organization Access Required
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-slate-300">
              Signing in verifies your identity through Firebase Authentication, but does not
              automatically grant access to any company tenant. Provision your first isolated
              organization below or request an invitation from an existing Company Owner.
            </p>
          </div>
          <div className="mt-8 border-t border-slate-700/80 pt-5 text-xs text-slate-400">
            <p className="font-medium text-slate-200">{activeUser.displayName}</p>
            <p className="mt-0.5 font-mono">{activeUser.email}</p>
            <p className="mt-1 font-mono text-[11px] text-slate-400">UID: {activeUser.uid}</p>
          </div>
        </aside>

        <main className="flex flex-1 items-center justify-center p-6 lg:p-12">
          <div className="w-full max-w-xl rounded-lg border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 sm:p-8">
            <div className="flex items-center justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  Provision Initial Organization Tenant
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Creates an isolated Firestore tenant with Ethiopian defaults and 17 configurable RBAC roles.
                </p>
              </div>
              <button
                type="button"
                onClick={signOutWorkspace}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            </div>

            {loadingData ? (
              <div className="py-10 text-center text-sm text-slate-500">
                Checking organization memberships in Cloud Firestore...
              </div>
            ) : (
              <form onSubmit={handleProvisionOrg} className="mt-5 space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="provision-org-name"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Company Short Name
                    </label>
                    <input
                      id="provision-org-name"
                      type="text"
                      required
                      value={orgName}
                      onChange={(e) => setOrgName(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="provision-tin"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Ethiopian TIN (10 Digits)
                    </label>
                    <input
                      id="provision-tin"
                      type="text"
                      value={tinNumber}
                      onChange={(e) => setTinNumber(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="provision-legal-name"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Registered Legal Entity Name
                    </label>
                    <input
                      id="provision-legal-name"
                      type="text"
                      required
                      value={legalName}
                      onChange={(e) => setLegalName(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="provision-vat"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      VAT Registration Number
                    </label>
                    <input
                      id="provision-vat"
                      type="text"
                      value={vatNumber}
                      onChange={(e) => setVatNumber(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                </div>

                {formError && (
                  <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/50 dark:text-red-300">
                    {formError}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <button
                    type="button"
                    onClick={enterDemoWorkspace}
                    className="text-xs font-medium text-blue-700 hover:underline dark:text-blue-400"
                  >
                    Or explore synthetic Demonstration Workspace
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-50"
                  >
                    {submitting ? 'Provisioning...' : 'Provision Organization in Firestore'}
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </form>
            )}
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 dark:bg-slate-950 lg:flex-row">
      {/* Left Enterprise Architecture Panel */}
      <div className="flex flex-col justify-between bg-[#0F1E3A] p-8 text-slate-100 lg:w-[46%] lg:p-14">
        <div>
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-md bg-blue-600 font-display text-sm font-bold text-white">
              EE
            </div>
            <div>
              <span className="font-display text-lg font-semibold tracking-tight text-white">
                Enterprise ERP
              </span>
              <p className="text-xs text-slate-400">Ethiopia First · Global Ready</p>
            </div>
          </div>

          <h1 className="mt-12 max-w-lg font-display text-3xl font-semibold leading-tight tracking-tight text-white lg:text-4xl">
            Unified Enterprise Governance, Finance, and Operations
          </h1>
          <p className="mt-4 max-w-lg text-sm leading-relaxed text-slate-300">
            Modular ERP workspace architected for Ethiopian enterprises with Ethiopian Birr (ETB)
            accounting, configurable Gregorian and Ethiopian Calendar display, Amharic and English
            localization, strict multi-company tenant isolation, and deny-by-default RBAC.
          </p>

          <dl className="mt-10 grid gap-5 border-t border-slate-700/70 pt-8 sm:grid-cols-2">
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-blue-400" />
              <div>
                <dt className="text-xs font-semibold text-white">Granular RBAC & ABAC</dt>
                <dd className="mt-1 text-xs leading-relaxed text-slate-400">
                  46 stable permission keys, 18 editable roles, branch/department scopes, and server-verified approval limits.
                </dd>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-400" />
              <div>
                <dt className="text-xs font-semibold text-white">Multi-Tenant Isolation</dt>
                <dd className="mt-1 text-xs leading-relaxed text-slate-400">
                  Organization-scoped Firestore rules and membership Master Gates prevent cross-company access.
                </dd>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-blue-400" />
              <div>
                <dt className="text-xs font-semibold text-white">Separation of Duties</dt>
                <dd className="mt-1 text-xs leading-relaxed text-slate-400">
                  Reusable approval workflows block self-approval, lock terminal states, and emit immutable audit logs.
                </dd>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Globe2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-400" />
              <div>
                <dt className="text-xs font-semibold text-white">Ethiopia First, Global Ready</dt>
                <dd className="mt-1 text-xs leading-relaxed text-slate-400">
                  ETB minor-unit precision, Ethiopian fiscal calendar, Amharic/Afaan Oromo architecture, and PostgreSQL ledger plan.
                </dd>
              </div>
            </div>
          </dl>
        </div>

        <div className="mt-12 border-t border-slate-800 pt-6 text-xs text-slate-400">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>Firebase Project: <span className="font-mono text-slate-300">{projectMeta.projectId}</span></span>
            <span aria-hidden="true">·</span>
            <span>Firestore Connection: <span className="text-slate-300">{firestoreHealth === 'offline' ? 'Offline' : 'Configured'}</span></span>
          </div>
        </div>
      </div>

      {/* Right Access Card */}
      <div className="flex flex-1 items-center justify-center p-6 lg:p-14">
        <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-8 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
            Access Enterprise Workspace
          </h2>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
            Sign in with your verified Google corporate identity for Cloud Firestore persistence, or
            launch the isolated Demonstration Workspace with synthetic Ethiopian data.
          </p>

          {banner && (
            <div
              role="alert"
              className="mt-4 flex items-start justify-between gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/60 dark:text-red-300"
            >
              <span>{banner.message}</span>
              <button
                type="button"
                onClick={clearBanner}
                className="font-medium underline"
              >
                Dismiss
              </button>
            </div>
          )}

          <div className="mt-6 space-y-3">
            <button
              type="button"
              onClick={signInWithGoogle}
              className="flex w-full items-center justify-center gap-2.5 rounded-md bg-blue-700 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              <ShieldCheck className="h-4 w-4" />
              Sign in with Google (Firebase Auth)
            </button>

            <div className="relative py-2">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-slate-200 dark:border-slate-800" />
              </div>
              <div className="relative flex justify-center text-xs">
                <span className="bg-white px-3 text-slate-500 dark:bg-slate-900 dark:text-slate-400">
                  Interactive Phase 1 Sandbox
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={enterDemoWorkspace}
              className="flex w-full items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-800"
            >
              Launch Demonstration Workspace
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-6 space-y-2 border-t border-slate-200 pt-5 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>Two pre-seeded Ethiopian companies for live tenant-isolation testing</span>
            </div>
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>5 switchable demonstration personas to verify RBAC & separation of duties</span>
            </div>
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>Synthetic demonstration data only — no real financial or personal records</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
