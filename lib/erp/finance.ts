import type { FiscalPeriod, JournalEntry, JournalLine, PayrollTaxRuleVersion } from './types';

export interface JournalValidationResult {
  valid: boolean;
  errors: string[];
  totalDebitMinor: number;
  totalCreditMinor: number;
}

/**
 * Exact integer minor-unit (e.g., Ethiopian Santim = 1/100 ETB) conversion from decimal string.
 * Avoids floating-point arithmetic drift for monetary calculations.
 */
export function parseDecimalToMinorUnits(amountInput: string | number): number {
  const raw = typeof amountInput === 'number' ? amountInput.toFixed(2) : amountInput.trim();
  if (!/^-?\d+(\.\d{1,2})?$/.test(raw)) {
    return NaN;
  }
  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;
  const [wholePart, fracPart = ''] = unsigned.split('.');
  const paddedFrac = (fracPart + '00').slice(0, 2);
  const value = Number.parseInt(wholePart, 10) * 100 + Number.parseInt(paddedFrac, 10);
  return negative ? -value : value;
}

/**
 * Validates double-entry financial invariants:
 * - At least 2 journal lines
 * - Exact integer minor-unit balancing (totalDebitMinor === totalCreditMinor > 0)
 * - No negative amounts or simultaneous debit+credit on the same line
 * - Target fiscal period must exist and be 'open' (prevents posting into closed periods)
 * - Source document reference preserved
 * - Idempotency key deduplication
 */
export function validateJournalDraft(
  entry: Pick<JournalEntry, 'fiscalPeriodId' | 'description' | 'currencyCode' | 'exchangeRate' | 'lines' | 'sourceDocRef' | 'idempotencyKey'>,
  periods: FiscalPeriod[],
  processedIdempotencyKeys: ReadonlySet<string> = new Set()
): JournalValidationResult {
  const errors: string[] = [];

  if (!entry.description || entry.description.trim().length < 3) {
    errors.push('Journal description must be at least 3 characters.');
  }

  if (!entry.sourceDocRef || entry.sourceDocRef.trim().length < 2) {
    errors.push('Source document reference is mandatory for audit traceability.');
  }

  if (!Number.isFinite(entry.exchangeRate) || entry.exchangeRate <= 0) {
    errors.push('Exchange rate must be a positive number.');
  }

  if (entry.idempotencyKey && processedIdempotencyKeys.has(entry.idempotencyKey)) {
    errors.push(`Duplicate request detected: idempotency key '${entry.idempotencyKey}' was already processed.`);
  }

  const period = periods.find((p) => p.id === entry.fiscalPeriodId);
  if (!period) {
    errors.push(`Fiscal period '${entry.fiscalPeriodId}' was not found.`);
  } else if (period.status !== 'open') {
    errors.push(`Accounting period '${period.name}' is ${period.status}. Posting into closed or locked periods is prohibited.`);
  }

  if (!Array.isArray(entry.lines) || entry.lines.length < 2) {
    errors.push('Double-entry journal requires at least 2 lines.');
  }

  let totalDebitMinor = 0;
  let totalCreditMinor = 0;

  for (let i = 0; i < (entry.lines?.length ?? 0); i++) {
    const line: JournalLine = entry.lines[i];
    if (!line.accountCode || line.accountCode.trim().length === 0) {
      errors.push(`Line ${i + 1}: account code is required.`);
    }
    if (!Number.isInteger(line.debitMinor) || !Number.isInteger(line.creditMinor)) {
      errors.push(`Line ${i + 1}: debit and credit must be exact integer minor units (no floating-point decimals).`);
    }
    if (line.debitMinor < 0 || line.creditMinor < 0) {
      errors.push(`Line ${i + 1}: negative debit or credit values are forbidden.`);
    }
    if (line.debitMinor > 0 && line.creditMinor > 0) {
      errors.push(`Line ${i + 1}: a single journal line cannot contain both debit and credit amounts.`);
    }
    if (line.debitMinor === 0 && line.creditMinor === 0) {
      errors.push(`Line ${i + 1}: line must have either a positive debit or positive credit.`);
    }
    totalDebitMinor += line.debitMinor;
    totalCreditMinor += line.creditMinor;
  }

  if (totalDebitMinor <= 0) {
    errors.push('Total journal value must be greater than zero.');
  }

  if (totalDebitMinor !== totalCreditMinor) {
    const diffMinor = Math.abs(totalDebitMinor - totalCreditMinor);
    errors.push(
      `Journal entry is out of balance by ${(diffMinor / 100).toFixed(2)} ${entry.currencyCode}. Total debits must strictly equal total credits.`
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    totalDebitMinor,
    totalCreditMinor,
  };
}

/**
 * Generates a controlled reversing entry instead of silently editing a posted journal.
 */
export function buildReversalJournalEntry(
  original: JournalEntry,
  reversalId: string,
  reversalNumber: string,
  actorId: string,
  openPeriodId: string,
  nowIso: string
): { ok: boolean; error?: string; reversal?: JournalEntry } {
  if (original.status !== 'posted') {
    return { ok: false, error: 'Only posted journal entries can be reversed.' };
  }
  if (original.reversedByEntryId) {
    return { ok: false, error: `Journal entry '${original.entryNumber}' has already been reversed by '${original.reversedByEntryId}'.` };
  }

  const reversedLines: JournalLine[] = original.lines.map((line) => ({
    ...line,
    debitMinor: line.creditMinor,
    creditMinor: line.debitMinor,
    memo: `Reversal of ${original.entryNumber}${line.memo ? `: ${line.memo}` : ''}`,
  }));

  return {
    ok: true,
    reversal: {
      id: reversalId,
      organizationId: original.organizationId,
      fiscalPeriodId: openPeriodId,
      entryNumber: reversalNumber,
      description: `Reversal of ${original.entryNumber}: ${original.description}`,
      currencyCode: original.currencyCode,
      exchangeRate: original.exchangeRate,
      lines: reversedLines,
      totalDebitMinor: original.totalCreditMinor,
      totalCreditMinor: original.totalDebitMinor,
      status: 'posted',
      sourceDocRef: `REV:${original.entryNumber}`,
      createdBy: actorId,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  };
}

/**
 * Concurrency-safe stock balance check (pure domain guard before transactional write).
 */
export function validateStockTransfer(input: {
  sourceAvailableQty: number;
  reservedQty: number;
  transferQty: number;
  sourceWarehouseId: string;
  targetWarehouseId: string;
}): { valid: boolean; error?: string; remainingAvailable: number } {
  if (input.sourceWarehouseId === input.targetWarehouseId) {
    return { valid: false, error: 'Source and destination warehouses must be different.', remainingAvailable: input.sourceAvailableQty };
  }
  if (!Number.isFinite(input.transferQty) || input.transferQty <= 0) {
    return { valid: false, error: 'Transfer quantity must be greater than zero.', remainingAvailable: input.sourceAvailableQty };
  }
  const freeQty = input.sourceAvailableQty - input.reservedQty;
  if (input.transferQty > freeQty) {
    return {
      valid: false,
      error: `Insufficient unreserved stock. Requested ${input.transferQty}, available unreserved ${freeQty}.`,
      remainingAvailable: freeQty,
    };
  }
  return { valid: true, remainingAvailable: freeQty - input.transferQty };
}

/**
 * Configurable, effective-dated Ethiopian payroll tax & pension rule sample.
 * NOT hardcoded as permanent law — must be versioned and professionally validated before production payroll runs.
 */
export const SAMPLE_ETHIOPIAN_PAYROLL_RULE: PayrollTaxRuleVersion = {
  versionId: 'ET-PROCLAMATION-DEMO-2026-V1',
  jurisdiction: 'ET',
  effectiveFrom: '2025-07-08',
  requiresProfessionalValidation: true,
  validationNotice:
    'Demonstration rule table only. Verify current Ethiopian Income Tax Proclamation, Pension Proclamation, and Ministry of Revenues directives with a licensed Ethiopian tax professional before production payroll execution.',
  employeePensionRateBps: 700, // 7%
  employerPensionRateBps: 1100, // 11%
  brackets: [
    { minMinor: 0, maxMinor: 600_00, rateBps: 0, deductionMinor: 0 },
    { minMinor: 600_01, maxMinor: 1_650_00, rateBps: 1000, deductionMinor: 60_00 },
    { minMinor: 1_650_01, maxMinor: 3_200_00, rateBps: 1500, deductionMinor: 142_50 },
    { minMinor: 3_200_01, maxMinor: 5_250_00, rateBps: 2000, deductionMinor: 302_50 },
    { minMinor: 5_250_01, maxMinor: 7_800_00, rateBps: 2500, deductionMinor: 565_00 },
    { minMinor: 7_800_01, maxMinor: 10_900_00, rateBps: 3000, deductionMinor: 955_00 },
    { minMinor: 10_900_01, maxMinor: null, rateBps: 3500, deductionMinor: 1_500_00 },
  ],
};

export interface PayrollCalculationOutput {
  grossMinor: number;
  taxableMinor: number;
  incomeTaxMinor: number;
  employeePensionMinor: number;
  employerPensionMinor: number;
  netPayMinor: number;
  ruleVersionId: string;
  requiresProfessionalValidation: boolean;
}

export function calculateConfiguredPayroll(
  baseSalaryMinor: number,
  taxableAllowancesMinor: number,
  nonTaxableAllowancesMinor: number,
  otherDeductionsMinor: number,
  rule: PayrollTaxRuleVersion
): PayrollCalculationOutput {
  const grossMinor = Math.max(0, Math.round(baseSalaryMinor + taxableAllowancesMinor + nonTaxableAllowancesMinor));
  const taxableMinor = Math.max(0, Math.round(baseSalaryMinor + taxableAllowancesMinor));

  const bracket =
    rule.brackets.find(
      (b) => taxableMinor >= b.minMinor && (b.maxMinor === null || taxableMinor <= b.maxMinor)
    ) ?? rule.brackets[0];

  const incomeTaxMinor = Math.max(
    0,
    Math.round((taxableMinor * bracket.rateBps) / 10_000) - bracket.deductionMinor
  );
  const employeePensionMinor = Math.round((Math.max(0, baseSalaryMinor) * rule.employeePensionRateBps) / 10_000);
  const employerPensionMinor = Math.round((Math.max(0, baseSalaryMinor) * rule.employerPensionRateBps) / 10_000);
  const netPayMinor = Math.max(
    0,
    grossMinor - incomeTaxMinor - employeePensionMinor - Math.max(0, Math.round(otherDeductionsMinor))
  );

  return {
    grossMinor,
    taxableMinor,
    incomeTaxMinor,
    employeePensionMinor,
    employerPensionMinor,
    netPayMinor,
    ruleVersionId: rule.versionId,
    requiresProfessionalValidation: rule.requiresProfessionalValidation,
  };
}
