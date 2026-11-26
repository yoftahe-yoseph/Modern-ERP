import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildReversalJournalEntry,
  calculateConfiguredPayroll,
  parseDecimalToMinorUnits,
  SAMPLE_ETHIOPIAN_PAYROLL_RULE,
  validateJournalDraft,
  validateStockTransfer,
} from './finance';
import { formatMinorCurrency, isValidEthiopianTin, toEthiopianDate } from './localization';
import { buildDemoSeedData } from './demo-data';

test('parses decimal currency strings to exact integer minor units without floating-point drift', () => {
  assert.equal(parseDecimalToMinorUnits('19.99'), 1999);
  assert.equal(parseDecimalToMinorUnits('0.10'), 10);
  assert.equal(parseDecimalToMinorUnits('1240000.55'), 124000055);
  assert.equal(Number.isNaN(parseDecimalToMinorUnits('12.345')), true);
});

test('enforces double-entry balance, open fiscal period, and idempotency invariants', () => {
  const seed = buildDemoSeedData()['org-abyssinia-demo'];

  const unbalanced = validateJournalDraft(
    {
      fiscalPeriodId: 'fp-2019-p05',
      description: 'Unbalanced voucher test',
      currencyCode: 'ETB',
      exchangeRate: 1,
      sourceDocRef: 'INV-100',
      lines: [
        { accountCode: '1020', accountName: 'CBE Operating', debitMinor: 500_00, creditMinor: 0 },
        { accountCode: '4010', accountName: 'Sales Revenue', debitMinor: 0, creditMinor: 499_00 },
      ],
    },
    seed.fiscalPeriods
  );
  assert.equal(unbalanced.valid, false);
  assert.ok(unbalanced.errors.some((e) => e.includes('out of balance')));

  const closedPeriod = validateJournalDraft(
    {
      fiscalPeriodId: 'fp-2019-p04', // Closed period!
      description: 'Backdated posting test',
      currencyCode: 'ETB',
      exchangeRate: 1,
      sourceDocRef: 'INV-101',
      lines: [
        { accountCode: '1020', accountName: 'CBE Operating', debitMinor: 1000_00, creditMinor: 0 },
        { accountCode: '4010', accountName: 'Sales Revenue', debitMinor: 0, creditMinor: 1000_00 },
      ],
    },
    seed.fiscalPeriods
  );
  assert.equal(closedPeriod.valid, false);
  assert.ok(closedPeriod.errors.some((e) => e.includes('closed')));

  const duplicate = validateJournalDraft(
    {
      fiscalPeriodId: 'fp-2019-p05',
      description: 'Duplicate submission test',
      currencyCode: 'ETB',
      exchangeRate: 1,
      sourceDocRef: 'INV-102',
      idempotencyKey: 'idem-001',
      lines: [
        { accountCode: '1020', accountName: 'CBE Operating', debitMinor: 1000_00, creditMinor: 0 },
        { accountCode: '4010', accountName: 'Sales Revenue', debitMinor: 0, creditMinor: 1000_00 },
      ],
    },
    seed.fiscalPeriods,
    new Set(['idem-001'])
  );
  assert.equal(duplicate.valid, false);
  assert.ok(duplicate.errors.some((e) => e.includes('Duplicate request')));

  const valid = validateJournalDraft(
    {
      fiscalPeriodId: 'fp-2019-p05',
      description: 'Valid customer receipt entry',
      currencyCode: 'ETB',
      exchangeRate: 1,
      sourceDocRef: 'RCP-2026-500',
      idempotencyKey: 'idem-002',
      lines: [
        { accountCode: '1020', accountName: 'CBE Operating', debitMinor: 2500_00, creditMinor: 0 },
        { accountCode: '1110', accountName: 'Accounts Receivable', debitMinor: 0, creditMinor: 2500_00 },
      ],
    },
    seed.fiscalPeriods
  );
  assert.equal(valid.valid, true);
  assert.equal(valid.totalDebitMinor, 2500_00);
});

test('generates controlled balanced reversal for posted journal entry', () => {
  const seed = buildDemoSeedData()['org-abyssinia-demo'];
  const posted = seed.journalEntries[0];
  const rev = buildReversalJournalEntry(
    posted,
    'je-rev-01',
    'REV-JV-2026-018',
    'demo-finance-02',
    'fp-2019-p05',
    '2026-11-26T11:00:00.000Z'
  );
  assert.equal(rev.ok, true);
  assert.equal(rev.reversal?.totalDebitMinor, posted.totalCreditMinor);
  assert.equal(rev.reversal?.lines[0].creditMinor, posted.lines[0].debitMinor);
});

test('enforces inventory stock transfer availability and unreserved balance guards', () => {
  const insufficient = validateStockTransfer({
    sourceAvailableQty: 50,
    reservedQty: 40,
    transferQty: 15,
    sourceWarehouseId: 'wh-1',
    targetWarehouseId: 'wh-2',
  });
  assert.equal(insufficient.valid, false);

  const valid = validateStockTransfer({
    sourceAvailableQty: 50,
    reservedQty: 20,
    transferQty: 15,
    sourceWarehouseId: 'wh-1',
    targetWarehouseId: 'wh-2',
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.remainingAvailable, 15);
});

test('calculates configurable Ethiopian payroll with validation notice and converts Ethiopian calendar', () => {
  const payroll = calculateConfiguredPayroll(
    15_000_00, // ETB 15,000.00 base salary
    2_000_00,  // ETB 2,000.00 taxable allowance
    600_00,    // ETB 600.00 non-taxable transport allowance
    0,
    SAMPLE_ETHIOPIAN_PAYROLL_RULE
  );
  assert.equal(payroll.requiresProfessionalValidation, true);
  assert.equal(payroll.grossMinor, 17_600_00);
  assert.equal(payroll.employeePensionMinor, 1_050_00); // 7% of 15,000
  assert.equal(payroll.employerPensionMinor, 1_650_00); // 11% of 15,000
  assert.equal(payroll.incomeTaxMinor, 4_450_00); // 35% of 17,000 - 1,500 = 5,950 - 1,500 = 4,450

  // Ethiopian calendar check: 2026-09-11 Gregorian is Meskerem 1, 2019 E.C.
  const ethNewYear = toEthiopianDate('2026-09-11');
  assert.equal(ethNewYear.year, 2019);
  assert.equal(ethNewYear.month, 1);
  assert.equal(ethNewYear.day, 1);
  assert.equal(ethNewYear.monthNameEn, 'Meskerem');

  assert.equal(isValidEthiopianTin('0041928374'), true);
  assert.equal(isValidEthiopianTin('12345'), false);
  assert.equal(formatMinorCurrency(125000, 'ETB', 'en'), 'ETB 1,250.00');
});
