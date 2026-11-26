'use client';

import React, { useState } from 'react';
import { AlertCircle, Calculator, CheckCircle2, FileSpreadsheet, Lock } from 'lucide-react';
import { useErp } from '../ErpProvider';
import {
  calculateConfiguredPayroll,
  parseDecimalToMinorUnits,
  SAMPLE_ETHIOPIAN_PAYROLL_RULE,
} from '@/lib/erp/finance';
import { formatErpDate, formatMinorCurrency } from '@/lib/erp/localization';

export function FinanceView() {
  const { activeDataset, calendarMode, locale, submitJournalDraft } = useErp();

  const [periodId, setPeriodId] = useState(
    activeDataset?.fiscalPeriods.find((p) => p.status === 'open')?.id ??
      activeDataset?.fiscalPeriods[0]?.id ??
      ''
  );
  const [entryNumber, setEntryNumber] = useState('JV-2026-024');
  const [sourceDocRef, setSourceDocRef] = useState('INV-2026-905');
  const [description, setDescription] = useState('Raw material supplier accrual — Adama Plant');
  const [debitAccount, setDebitAccount] = useState('1210');
  const [creditAccount, setCreditAccount] = useState('2010');
  const [debitAmountMajor, setDebitAmountMajor] = useState('125000.00');
  const [creditAmountMajor, setCreditAmountMajor] = useState('125000.00');
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  if (!activeDataset) return null;

  const { organization, accounts, fiscalPeriods, journalEntries } = activeDataset;

  const handleValidateAndSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setValidationErrors([]);
    const drMinor = parseDecimalToMinorUnits(debitAmountMajor);
    const crMinor = parseDecimalToMinorUnits(creditAmountMajor);
    if (Number.isNaN(drMinor) || Number.isNaN(crMinor)) {
      setValidationErrors(['Enter valid decimal currency amounts (up to 2 decimal places).']);
      return;
    }

    const drAcct = accounts.find((a) => a.code === debitAccount);
    const crAcct = accounts.find((a) => a.code === creditAccount);

    setSubmitting(true);
    try {
      const res = await submitJournalDraft({
        fiscalPeriodId: periodId || fiscalPeriods[0]?.id || '',
        entryNumber,
        description,
        currencyCode: organization.currencyCode,
        exchangeRate: 1,
        sourceDocRef,
        idempotencyKey: `idem-${entryNumber}-${Date.now().toString(36)}`,
        lines: [
          {
            accountCode: debitAccount,
            accountName: drAcct?.name ?? debitAccount,
            debitMinor: drMinor,
            creditMinor: 0,
          },
          {
            accountCode: creditAccount,
            accountName: crAcct?.name ?? creditAccount,
            debitMinor: 0,
            creditMinor: crMinor,
          },
        ],
        totalDebitMinor: drMinor,
        totalCreditMinor: crMinor,
      });

      if (!res.ok) {
        setValidationErrors(res.errors ?? [res.error ?? 'Journal invariant check failed.']);
      } else {
        setEntryNumber(`JV-2026-0${Math.floor(25 + Math.random() * 70)}`);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4 dark:border-slate-800">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Finance & Accounting (Phase 2 Prototype)
        </h1>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Chart of accounts, fiscal periods, and server-validated double-entry journal drafts using exact integer minor-unit arithmetic (Santim / Cents).
        </p>
      </div>

      {/* Transparent Architecture Limitation Notice */}
      <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50/80 p-4 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
        <div>
          <p className="font-semibold">Prototype Financial Boundary — PostgreSQL Production Ledger Required</p>
          <p className="mt-0.5 leading-relaxed">
            Journal draft validation and balancing invariants run on the server using exact integer minor units. Authoritative general ledger posting, multi-currency revaluation, and concurrency-safe period closing require migrating to the transactional PostgreSQL adapter documented under System Administration before production accounting use.
          </p>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Double-Entry Journal Draft & Invariant Validator */}
        <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            <FileSpreadsheet className="h-4 w-4 text-blue-700 dark:text-blue-400" />
            <h2>Double-Entry Journal Draft & Invariant Validator</h2>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Test balancing rules and closed-period enforcement against <span className="font-mono">POST /api/erp/finance/validate-journal</span>.
          </p>

          <form onSubmit={handleValidateAndSave} className="mt-4 space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="je-period" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Accounting Period
                </label>
                <select
                  id="je-period"
                  value={periodId}
                  onChange={(e) => setPeriodId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {fiscalPeriods.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.name} ({p.status.toUpperCase()})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="je-num" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Journal Number & Source Ref
                </label>
                <div className="mt-1 grid grid-cols-2 gap-2">
                  <input
                    id="je-num"
                    type="text"
                    required
                    value={entryNumber}
                    onChange={(e) => setEntryNumber(e.target.value)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <input
                    type="text"
                    aria-label="Source document reference"
                    required
                    value={sourceDocRef}
                    onChange={(e) => setSourceDocRef(e.target.value)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>
            </div>

            <div>
              <label htmlFor="je-desc" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Voucher Description
              </label>
              <input
                id="je-desc"
                type="text"
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="grid gap-3 rounded-md border border-slate-200 bg-slate-50/70 p-3 sm:grid-cols-2 dark:border-slate-800 dark:bg-slate-950/60">
              <div>
                <label htmlFor="je-dr-acct" className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  Line 1 — Debit Account
                </label>
                <select
                  id="je-dr-acct"
                  value={debitAccount}
                  onChange={(e) => setDebitAccount(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                >
                  {accounts.map((a) => (
                    <option key={a.code} value={a.code}>
                      {a.code} — {a.name}
                    </option>
                  ))}
                </select>
                <label htmlFor="je-dr-amt" className="mt-2 block text-[11px] text-slate-500">
                  Debit Amount ({organization.currencyCode})
                </label>
                <input
                  id="je-dr-amt"
                  type="text"
                  value={debitAmountMajor}
                  onChange={(e) => setDebitAmountMajor(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                />
              </div>

              <div>
                <label htmlFor="je-cr-acct" className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  Line 2 — Credit Account
                </label>
                <select
                  id="je-cr-acct"
                  value={creditAccount}
                  onChange={(e) => setCreditAccount(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                >
                  {accounts.map((a) => (
                    <option key={a.code} value={a.code}>
                      {a.code} — {a.name}
                    </option>
                  ))}
                </select>
                <label htmlFor="je-cr-amt" className="mt-2 block text-[11px] text-slate-500">
                  Credit Amount ({organization.currencyCode})
                </label>
                <input
                  id="je-cr-amt"
                  type="text"
                  value={creditAmountMajor}
                  onChange={(e) => setCreditAmountMajor(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
            </div>

            {validationErrors.length > 0 && (
              <div
                role="alert"
                className="rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300"
              >
                {validationErrors.map((err, idx) => (
                  <p key={idx}>{err}</p>
                ))}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {submitting ? 'Validating Invariants...' : 'Validate & Save Balanced Draft'}
            </button>
          </form>
        </section>

        {/* Chart of Accounts & Fiscal Periods */}
        <section className="space-y-6 lg:col-span-6">
          <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Chart of Accounts ({accounts.length})
            </h2>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                    <th className="py-2 pr-2 font-semibold">Code</th>
                    <th className="py-2 pr-2 font-semibold">Account</th>
                    <th className="py-2 pr-2 font-semibold">Category</th>
                    <th className="py-2 pr-1 text-right font-semibold whitespace-nowrap">Sample Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {accounts.map((a) => (
                    <tr key={a.code}>
                      <td className="py-2 pr-2 font-mono font-medium whitespace-nowrap">{a.code}</td>
                      <td className="py-2 pr-2 text-slate-800 dark:text-slate-200">{a.name}</td>
                      <td className="py-2 pr-2 text-slate-500 whitespace-nowrap">{a.category}</td>
                      <td className="py-2 pr-1 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatMinorCurrency(a.balanceMinor, organization.currencyCode, locale)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Journal Register ({journalEntries.length})
            </h2>
            <ul className="mt-3 divide-y divide-slate-100 text-xs dark:divide-slate-800">
              {journalEntries.map((je) => (
                <li key={je.id} data-testid={`journal-row-${je.entryNumber}`} className="py-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {je.entryNumber}
                      </span>
                      <span className="ml-2 text-slate-700 dark:text-slate-300">{je.description}</span>
                      <p className="text-[11px] text-slate-500">
                        Ref: {je.sourceDocRef} · {formatErpDate(je.createdAt, calendarMode, locale)}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-mono font-medium tabular-nums">
                        {formatMinorCurrency(je.totalDebitMinor, je.currencyCode, locale)}
                      </p>
                      <p className="font-mono text-[10px] uppercase text-emerald-700 dark:text-emerald-400">
                        {je.status}
                      </p>
                    </div>
                  </div>
                  {je.lines.length > 0 && (
                    <div className="mt-1.5 space-y-0.5 rounded bg-slate-50 px-2.5 py-1.5 font-mono text-[10px] text-slate-600 dark:bg-slate-950/60 dark:text-slate-400">
                      {je.lines.map((line, idx) => (
                        <div key={`${je.id}-${idx}`} className="flex items-center justify-between gap-2">
                          <span className="truncate">
                            {line.debitMinor > 0 ? 'DR' : 'CR'} {line.accountCode} {line.accountName}
                          </span>
                          <span className="shrink-0 tabular-nums">
                            {formatMinorCurrency(
                              line.debitMinor > 0 ? line.debitMinor : line.creditMinor,
                              je.currencyCode,
                              locale
                            )}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </section>
      </div>
    </div>
  );
}

export function PayrollView() {
  const { activeDataset, locale, checkPermission } = useErp();
  const [baseSalary, setBaseSalary] = useState('18500.00');
  const [taxableAllow, setTaxableAllow] = useState('2500.00');
  const [nonTaxAllow, setNonTaxAllow] = useState('600.00');
  const [otherDed, setOtherDed] = useState('500.00');

  if (!activeDataset) return null;

  const canViewPayroll = checkPermission('payroll.view').allowed;
  if (!canViewPayroll) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
        <Lock className="mx-auto h-6 w-6 text-slate-400" />
        <h2 className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
          Payroll Access Restricted
        </h2>
        <p className="mx-auto mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
          Payroll calculations and compensation rule configurations are isolated from general employee directory permissions and require <span className="font-mono">payroll.view</span>.
        </p>
      </div>
    );
  }

  const baseMinor = parseDecimalToMinorUnits(baseSalary || '0') || 0;
  const taxAllowMinor = parseDecimalToMinorUnits(taxableAllow || '0') || 0;
  const nonTaxMinor = parseDecimalToMinorUnits(nonTaxAllow || '0') || 0;
  const dedMinor = parseDecimalToMinorUnits(otherDed || '0') || 0;

  const calc = calculateConfiguredPayroll(
    baseMinor,
    taxAllowMinor,
    nonTaxMinor,
    dedMinor,
    SAMPLE_ETHIOPIAN_PAYROLL_RULE
  );

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4 dark:border-slate-800">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Configurable Payroll Architecture (Ethiopia First)
        </h1>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Effective-dated jurisdiction rule tables supporting Ethiopian progressive income tax and pension rates without hardcoded legal constants.
        </p>
      </div>

      <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50/80 p-4 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
        <div>
          <p className="font-semibold">
            Unverified Demonstration Rule Version ({SAMPLE_ETHIOPIAN_PAYROLL_RULE.versionId}) — Professional Validation Required
          </p>
          <p className="mt-0.5">{SAMPLE_ETHIOPIAN_PAYROLL_RULE.validationNotice}</p>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            <Calculator className="h-4 w-4 text-blue-700 dark:text-blue-400" />
            <h2>Gross-to-Net Preview Calculator (ETB)</h2>
          </div>
          <div className="mt-4 space-y-3">
            <div>
              <label htmlFor="pay-base" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Monthly Basic Salary (ETB)
              </label>
              <input
                id="pay-base"
                type="text"
                value={baseSalary}
                onChange={(e) => setBaseSalary(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="pay-tax-allow" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Taxable Allowances (ETB)
              </label>
              <input
                id="pay-tax-allow"
                type="text"
                value={taxableAllow}
                onChange={(e) => setTaxableAllow(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="pay-nontax" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Non-Taxable Transport Allowance (ETB)
              </label>
              <input
                id="pay-nontax"
                type="text"
                value={nonTaxAllow}
                onChange={(e) => setNonTaxAllow(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="pay-ded" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Other Authorized Deductions (ETB)
              </label>
              <input
                id="pay-ded"
                type="text"
                value={otherDed}
                onChange={(e) => setOtherDed(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Calculated Breakdown (Rule Effective {SAMPLE_ETHIOPIAN_PAYROLL_RULE.effectiveFrom})
          </h2>
          <dl className="mt-4 divide-y divide-slate-100 text-xs dark:divide-slate-800">
            <div className="flex justify-between py-2.5">
              <dt className="text-slate-600 dark:text-slate-400">Gross Earnings</dt>
              <dd className="font-mono font-semibold tabular-nums">
                {formatMinorCurrency(calc.grossMinor, 'ETB', locale)}
              </dd>
            </div>
            <div className="flex justify-between py-2.5">
              <dt className="text-slate-600 dark:text-slate-400">Taxable Income</dt>
              <dd className="font-mono tabular-nums">
                {formatMinorCurrency(calc.taxableMinor, 'ETB', locale)}
              </dd>
            </div>
            <div className="flex justify-between py-2.5">
              <dt className="text-slate-600 dark:text-slate-400">Configured Progressive Income Tax</dt>
              <dd className="font-mono text-red-700 tabular-nums dark:text-red-400">
                − {formatMinorCurrency(calc.incomeTaxMinor, 'ETB', locale)}
              </dd>
            </div>
            <div className="flex justify-between py-2.5">
              <dt className="text-slate-600 dark:text-slate-400">
                Employee Pension Contribution ({SAMPLE_ETHIOPIAN_PAYROLL_RULE.employeePensionRateBps / 100}%)
              </dt>
              <dd className="font-mono text-red-700 tabular-nums dark:text-red-400">
                − {formatMinorCurrency(calc.employeePensionMinor, 'ETB', locale)}
              </dd>
            </div>
            <div className="flex justify-between py-2.5">
              <dt className="text-slate-600 dark:text-slate-400">
                Employer Pension Contribution ({SAMPLE_ETHIOPIAN_PAYROLL_RULE.employerPensionRateBps / 100}% — Employer Cost)
              </dt>
              <dd className="font-mono text-slate-500 tabular-nums">
                {formatMinorCurrency(calc.employerPensionMinor, 'ETB', locale)}
              </dd>
            </div>
            <div className="flex justify-between py-3 text-sm font-semibold">
              <dt className="text-slate-900 dark:text-slate-100">Estimated Net Pay</dt>
              <dd className="font-mono text-blue-700 tabular-nums dark:text-blue-400">
                {formatMinorCurrency(calc.netPayMinor, 'ETB', locale)}
              </dd>
            </div>
          </dl>
        </div>
      </div>
    </div>
  );
}
