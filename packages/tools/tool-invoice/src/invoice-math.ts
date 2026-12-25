export type InvoiceTaxMode = 'global' | 'per-line';
export type InvoiceDiscountType = 'none' | 'percent' | 'fixed';

export interface InvoiceMathLineInput {
  readonly id: string;
  readonly description: string;
  readonly quantity: string;
  readonly unitPrice: string;
  readonly taxRate: string;
}

export interface InvoiceMathInput {
  readonly lineItems: readonly InvoiceMathLineInput[];
  readonly taxMode: InvoiceTaxMode;
  readonly globalTaxRate: string;
  readonly discountType: InvoiceDiscountType;
  readonly discountValue: string;
}

export interface InvoiceComputedLine {
  readonly id: string;
  readonly quantityScaled: number;
  readonly unitPriceCents: number;
  readonly lineTotalCents: number;
  readonly lineDiscountCents: number;
  readonly lineTaxCents: number;
}

export interface InvoiceTotals {
  readonly lines: readonly InvoiceComputedLine[];
  readonly subtotalCents: number;
  readonly discountCents: number;
  readonly taxableSubtotalCents: number;
  readonly taxCents: number;
  readonly totalCents: number;
}

const QTY_DECIMALS = 4;
const QTY_SCALE_BIG = 10_000n;
const RATE_DECIMALS = 4;
const RATE_PERCENT_DENOM_BIG = 1_000_000n; // 100 * 10^4
const MAX_SAFE_BIG = BigInt(Number.MAX_SAFE_INTEGER);

/**
 * Exact non-negative BigInt division with explicit round-half-up (ties round up).
 */
function halfUpDivNonNegative(numerator: bigint, denominator: bigint): bigint {
  if (numerator <= 0n || denominator <= 0n) {
    return 0n;
  }
  return (numerator + denominator / 2n) / denominator;
}

function clampToSafeNumber(value: bigint): number {
  if (value <= 0n) return 0;
  if (value >= MAX_SAFE_BIG) return Number.MAX_SAFE_INTEGER;
  return Number(value);
}

/**
 * Parses a decimal string into a non-negative integer scaled by `10^decimals`,
 * using pure decimal string arithmetic with explicit half-up rounding (zero IEEE-754 floats).
 */
export function parseDecimalToScaledInt(raw: string, decimals: number): number {
  const cleaned = raw.trim().replaceAll(',', '');
  if (!cleaned || cleaned.startsWith('-')) {
    return 0;
  }

  const normalized = cleaned.startsWith('+') ? cleaned.slice(1) : cleaned;
  const match = /^(\d*)(?:\.(\d*))?$/.exec(normalized);
  if (!match) {
    return 0;
  }

  const intPart = match[1] ?? '';
  const fracPart = match[2] ?? '';
  if (!intPart && !fracPart) {
    return 0;
  }

  const scale = 10n ** BigInt(decimals);
  const intBig = intPart ? BigInt(intPart) : 0n;
  const paddedFrac = fracPart.padEnd(decimals, '0');
  const keptFrac = decimals > 0 ? paddedFrac.slice(0, decimals) : '';
  const fracBig = keptFrac ? BigInt(keptFrac) : 0n;

  // Half-up check on the first discarded digit (5..9 rounds up)
  const nextDigitChar = fracPart.charAt(decimals);
  const roundUp = nextDigitChar >= '5' && nextDigitChar <= '9' ? 1n : 0n;

  return clampToSafeNumber(intBig * scale + fracBig + roundUp);
}

/**
 * Parses a currency price string into exact non-negative integer cents with half-up rounding.
 */
export function parsePriceToCents(raw: string): number {
  return parseDecimalToScaledInt(raw, 2);
}

/**
 * Distributes `discountCents` proportionally across line totals in exact integer cents
 * using largest-remainder allocation so the sum of allocated discounts equals `discountCents`.
 */
function allocateDiscountAcrossLines(
  lineTotals: readonly number[],
  subtotalCents: number,
  discountCents: number,
): number[] {
  if (discountCents <= 0 || subtotalCents <= 0 || lineTotals.length === 0) {
    return lineTotals.map(() => 0);
  }

  const subBig = BigInt(subtotalCents);
  const discBig = BigInt(discountCents);
  const shares: number[] = [];
  const remainders: { readonly index: number; readonly rem: bigint }[] = [];
  let allocated = 0;

  for (let i = 0; i < lineTotals.length; i++) {
    const lineTotal = lineTotals[i] ?? 0;
    const product = BigInt(lineTotal) * discBig;
    const floorShare = Number(product / subBig);
    const rem = product % subBig;
    shares.push(floorShare);
    remainders.push({ index: i, rem });
    allocated += floorShare;
  }

  let leftover = discountCents - allocated;
  if (leftover > 0) {
    remainders.sort((a, b) => {
      if (a.rem === b.rem) return a.index - b.index;
      return a.rem > b.rem ? -1 : 1;
    });
    for (const entry of remainders) {
      if (leftover <= 0) break;
      const lineTotal = lineTotals[entry.index] ?? 0;
      const current = shares[entry.index] ?? 0;
      if (current < lineTotal) {
        shares[entry.index] = current + 1;
        leftover -= 1;
      }
    }
  }

  return shares;
}

/**
 * Computes exact integer-cents totals for an invoice draft with explicit half-up rounding.
 */
export function calculateInvoiceTotals(input: InvoiceMathInput): InvoiceTotals {
  const rawLines = input.lineItems.map((item) => {
    const quantityScaled = parseDecimalToScaledInt(item.quantity, QTY_DECIMALS);
    const unitPriceCents = parsePriceToCents(item.unitPrice);
    const lineTotalBig = halfUpDivNonNegative(
      BigInt(quantityScaled) * BigInt(unitPriceCents),
      QTY_SCALE_BIG,
    );
    return {
      id: item.id,
      quantityScaled,
      unitPriceCents,
      lineTotalCents: clampToSafeNumber(lineTotalBig),
      taxRateScaled: parseDecimalToScaledInt(item.taxRate, RATE_DECIMALS),
    };
  });

  let subtotalBig = 0n;
  for (const line of rawLines) {
    subtotalBig += BigInt(line.lineTotalCents);
  }
  const subtotalCents = clampToSafeNumber(subtotalBig);

  let discountCents = 0;
  if (input.discountType === 'fixed') {
    discountCents = Math.min(subtotalCents, parsePriceToCents(input.discountValue));
  } else if (input.discountType === 'percent') {
    const rateScaled = parseDecimalToScaledInt(input.discountValue, RATE_DECIMALS);
    const rawDiscount = halfUpDivNonNegative(
      BigInt(subtotalCents) * BigInt(rateScaled),
      RATE_PERCENT_DENOM_BIG,
    );
    discountCents = Math.min(subtotalCents, clampToSafeNumber(rawDiscount));
  }

  const taxableSubtotalCents = Math.max(0, subtotalCents - discountCents);
  const lineDiscounts = allocateDiscountAcrossLines(
    rawLines.map((line) => line.lineTotalCents),
    subtotalCents,
    discountCents,
  );

  let taxCents = 0;
  const computedLines: InvoiceComputedLine[] = [];

  if (input.taxMode === 'per-line') {
    let totalTaxBig = 0n;
    for (let i = 0; i < rawLines.length; i++) {
      const line = rawLines[i];
      if (!line) continue;
      const lineDiscountCents = lineDiscounts[i] ?? 0;
      const lineNetCents = Math.max(0, line.lineTotalCents - lineDiscountCents);
      const lineTaxBig = halfUpDivNonNegative(
        BigInt(lineNetCents) * BigInt(line.taxRateScaled),
        RATE_PERCENT_DENOM_BIG,
      );
      const lineTaxCents = clampToSafeNumber(lineTaxBig);
      totalTaxBig += BigInt(lineTaxCents);
      computedLines.push({
        id: line.id,
        quantityScaled: line.quantityScaled,
        unitPriceCents: line.unitPriceCents,
        lineTotalCents: line.lineTotalCents,
        lineDiscountCents,
        lineTaxCents,
      });
    }
    taxCents = clampToSafeNumber(totalTaxBig);
  } else {
    const globalRateScaled = parseDecimalToScaledInt(input.globalTaxRate, RATE_DECIMALS);
    taxCents = clampToSafeNumber(
      halfUpDivNonNegative(
        BigInt(taxableSubtotalCents) * BigInt(globalRateScaled),
        RATE_PERCENT_DENOM_BIG,
      ),
    );
    for (let i = 0; i < rawLines.length; i++) {
      const line = rawLines[i];
      if (!line) continue;
      computedLines.push({
        id: line.id,
        quantityScaled: line.quantityScaled,
        unitPriceCents: line.unitPriceCents,
        lineTotalCents: line.lineTotalCents,
        lineDiscountCents: lineDiscounts[i] ?? 0,
        lineTaxCents: 0,
      });
    }
  }

  const totalCents = clampToSafeNumber(BigInt(taxableSubtotalCents) + BigInt(taxCents));

  return {
    lines: computedLines,
    subtotalCents,
    discountCents,
    taxableSubtotalCents,
    taxCents,
    totalCents,
  };
}

/**
 * Formats integer cents deterministically using integer arithmetic (never floating-point division).
 */
export function formatCents(cents: number, currencySymbol: string): string {
  const safeCents = Number.isFinite(cents) ? Math.trunc(cents) : 0;
  const negative = safeCents < 0;
  const abs = Math.abs(safeCents);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;

  const wholeStr = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fracStr = String(frac).padStart(2, '0');
  const symbol = currencySymbol || '$';
  return `${negative ? '-' : ''}${symbol}${wholeStr}.${fracStr}`;
}
