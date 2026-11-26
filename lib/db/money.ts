import { createHash } from 'node:crypto';

/**
 * Fixed-point decimal monetary and quantity helpers backed by BigInt (4 decimal places = 10_000 scale).
 * Matches PostgreSQL NUMERIC(19, 4) and NUMERIC(18, 4) columns with zero IEEE-754 floating-point drift.
 */

const ZERO = BigInt(0);
const TWO = BigInt(2);
const FIFTY = BigInt(50);
const HUNDRED = BigInt(100);
const FIVE_THOUSAND = BigInt(5000);
const SCALE_4 = BigInt(10000);
const DECIMAL_4_REGEX = /^(-?)(\d+)(?:\.(\d{1,4}))?$/;

export function parseDecimal4ToScaled(value: string | number | bigint): bigint {
  if (typeof value === 'bigint') return value;
  const raw = typeof value === 'number' ? value.toFixed(4) : value.trim();
  const match = DECIMAL_4_REGEX.exec(raw);
  if (!match) {
    throw new Error(`Invalid decimal(19,4) value: '${String(value)}'`);
  }
  const [, sign, whole, frac = ''] = match;
  const paddedFrac = (frac + '0000').slice(0, 4);
  const abs = BigInt(whole) * SCALE_4 + BigInt(paddedFrac);
  return sign === '-' ? -abs : abs;
}

export function formatScaledToDecimal4(scaled: bigint): string {
  const negative = scaled < ZERO;
  const abs = negative ? -scaled : scaled;
  const whole = abs / SCALE_4;
  const frac = (abs % SCALE_4).toString().padStart(4, '0');
  return `${negative ? '-' : ''}${whole.toString()}.${frac}`;
}

/**
 * Converts integer minor units (1/100 of major currency unit, e.g. Ethiopian Santim)
 * into a canonical PostgreSQL NUMERIC(19,4) string (e.g. 125050 -> "1250.5000").
 */
export function minorUnitsToDecimal4(minorUnits: number): string {
  if (!Number.isInteger(minorUnits)) {
    throw new Error(`Minor units must be an integer, received ${minorUnits}`);
  }
  return formatScaledToDecimal4(BigInt(minorUnits) * HUNDRED);
}

/**
 * Converts a PostgreSQL NUMERIC(19,4) string into integer minor units (rounded half-up to 2 decimal places).
 */
export function decimal4ToMinorUnits(decimalStr: string): number {
  const scaled = parseDecimal4ToScaled(decimalStr);
  const negative = scaled < ZERO;
  const abs = negative ? -scaled : scaled;
  const roundedMinor = (abs + FIFTY) / HUNDRED;
  const result = Number(negative ? -roundedMinor : roundedMinor);
  if (!Number.isSafeInteger(result)) {
    throw new Error(`Monetary amount '${decimalStr}' exceeds safe integer minor-unit range.`);
  }
  return result;
}

export function addDecimal4(a: string, b: string): string {
  return formatScaledToDecimal4(parseDecimal4ToScaled(a) + parseDecimal4ToScaled(b));
}

export function subDecimal4(a: string, b: string): string {
  return formatScaledToDecimal4(parseDecimal4ToScaled(a) - parseDecimal4ToScaled(b));
}

export function sumDecimal4(values: string[]): string {
  let total = ZERO;
  for (const v of values) {
    total += parseDecimal4ToScaled(v);
  }
  return formatScaledToDecimal4(total);
}

export function compareDecimal4(a: string, b: string): -1 | 0 | 1 {
  const sa = parseDecimal4ToScaled(a);
  const sb = parseDecimal4ToScaled(b);
  if (sa < sb) return -1;
  if (sa > sb) return 1;
  return 0;
}

/**
 * Exact multiplication of quantity (scale 4) by unit price (scale 4), rounded half-up to scale 4.
 */
export function multiplyDecimal4(qty: string, unitPrice: string): string {
  const sq = parseDecimal4ToScaled(qty);
  const sp = parseDecimal4ToScaled(unitPrice);
  const product = sq * sp;
  const negative = product < ZERO;
  const abs = negative ? -product : product;
  const rounded = (abs + SCALE_4 / TWO) / SCALE_4;
  return formatScaledToDecimal4(negative ? -rounded : rounded);
}

/**
 * Exact VAT computation using basis points (e.g., 1500 = 15.00%), rounded half-up to 2 decimal places (scale 4 string).
 */
export function computeVatDecimal4(subtotal: string, vatRateBps: number): string {
  if (!Number.isInteger(vatRateBps) || vatRateBps < 0 || vatRateBps > 10_000) {
    throw new Error(`Invalid VAT rate basis points: ${vatRateBps}`);
  }
  const subScaled = parseDecimal4ToScaled(subtotal);
  // Multiply by bps, divide by 10_000, round to 2 decimal places (100 scaled units = 0.0100)
  const rawVatScaled = (subScaled * BigInt(vatRateBps) + FIVE_THOUSAND) / SCALE_4;
  const roundedToCents = ((rawVatScaled + FIFTY) / HUNDRED) * HUNDRED;
  return formatScaledToDecimal4(roundedToCents);
}

/**
 * Exact weighted average unit cost calculation: (oldValue + addedValue) / (oldQty + addedQty).
 */
export function computeWeightedAvgCostDecimal4(params: {
  existingQty: string;
  existingTotalValue: string;
  addedQty: string;
  addedValue: string;
}): { newQty: string; newTotalValue: string; newWeightedAvgCost: string } {
  const oldQ = parseDecimal4ToScaled(params.existingQty);
  const addQ = parseDecimal4ToScaled(params.addedQty);
  const newQ = oldQ + addQ;
  const oldV = parseDecimal4ToScaled(params.existingTotalValue);
  const addV = parseDecimal4ToScaled(params.addedValue);
  const newV = oldV + addV;

  if (newQ <= ZERO) {
    return {
      newQty: formatScaledToDecimal4(newQ),
      newTotalValue: '0.0000',
      newWeightedAvgCost: '0.0000',
    };
  }

  const avgScaled = (newV * SCALE_4 + newQ / TWO) / newQ;
  return {
    newQty: formatScaledToDecimal4(newQ),
    newTotalValue: formatScaledToDecimal4(newV),
    newWeightedAvgCost: formatScaledToDecimal4(avgScaled),
  };
}

/**
 * Deterministic canonical JSON serialization + SHA-256 digest for idempotency payload checks
 * and tamper-evident audit event hash chaining.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
  }
  const keys = Object.keys(value as Record<string, unknown>).sort();
  const entries = keys
    .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`);
  return `{${entries.join(',')}}`;
}

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

export function hashPayload(payload: unknown): string {
  return sha256Hex(canonicalJson(payload));
}
