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

const QTY_SCALE_BIG = 10_000n;
const RATE_DENOM_BIG = 1_000_000n; // 100 * 10^4
const MAX_SAFE_BIG = BigInt(Number.MAX_SAFE_INTEGER);

const halfUpDiv = (n: bigint, d: bigint): bigint => (n <= 0n || d <= 0n ? 0n : (n + d / 2n) / d);
const clampSafe = (v: bigint): number =>
  v <= 0n ? 0 : v >= MAX_SAFE_BIG ? Number.MAX_SAFE_INTEGER : Number(v);

/** Parses a decimal string into a non-negative integer scaled by `10^decimals` (half-up). */
export function parseDecimalToScaledInt(raw: string, decimals: number): number {
  const cleaned = raw.trim().replaceAll(',', '');
  if (!cleaned || cleaned.startsWith('-')) return 0;
  const m = /^(\d*)(?:\.(\d*))?$/.exec(cleaned.startsWith('+') ? cleaned.slice(1) : cleaned);
  if (!m) return 0;
  const intPart = m[1] ?? '';
  const fracPart = m[2] ?? '';
  if (!intPart && !fracPart) return 0;
  const kept = decimals > 0 ? fracPart.padEnd(decimals, '0').slice(0, decimals) : '';
  const next = fracPart.charAt(decimals);
  return clampSafe(
    (intPart ? BigInt(intPart) : 0n) * 10n ** BigInt(decimals) +
      (kept ? BigInt(kept) : 0n) +
      (next >= '5' && next <= '9' ? 1n : 0n),
  );
}

export const parsePriceToCents = (raw: string): number => parseDecimalToScaledInt(raw, 2);

function allocateDiscount(lineTotals: readonly number[], sub: number, disc: number): number[] {
  if (disc <= 0 || sub <= 0 || lineTotals.length === 0) return lineTotals.map(() => 0);
  const subB = BigInt(sub);
  const discB = BigInt(disc);
  const shares: number[] = [];
  const rems: { index: number; rem: bigint }[] = [];
  let allocated = 0;

  for (let i = 0; i < lineTotals.length; i++) {
    const prod = BigInt(lineTotals[i] ?? 0) * discB;
    const share = Number(prod / subB);
    shares.push(share);
    rems.push({ index: i, rem: prod % subB });
    allocated += share;
  }

  let left = disc - allocated;
  if (left > 0) {
    const ordered = rems.toSorted((a, b) =>
      a.rem === b.rem ? a.index - b.index : a.rem > b.rem ? -1 : 1,
    );
    for (const { index } of ordered) {
      if (left <= 0) break;
      const cur = shares[index] ?? 0;
      if (cur < (lineTotals[index] ?? 0)) {
        shares[index] = cur + 1;
        left -= 1;
      }
    }
  }
  return shares;
}

/** Computes exact integer-cents totals for an invoice draft with explicit half-up rounding. */
export function calculateInvoiceTotals(input: InvoiceMathInput): InvoiceTotals {
  const raw = input.lineItems.map((item) => {
    const quantityScaled = parseDecimalToScaledInt(item.quantity, 4);
    const unitPriceCents = parsePriceToCents(item.unitPrice);
    const lineTotalCents = clampSafe(
      halfUpDiv(BigInt(quantityScaled) * BigInt(unitPriceCents), QTY_SCALE_BIG),
    );
    return {
      id: item.id,
      quantityScaled,
      unitPriceCents,
      lineTotalCents,
      taxRateScaled: parseDecimalToScaledInt(item.taxRate, 4),
    };
  });

  const subtotalCents = clampSafe(raw.reduce((s, l) => s + BigInt(l.lineTotalCents), 0n));
  const discountCents =
    input.discountType === 'fixed'
      ? Math.min(subtotalCents, parsePriceToCents(input.discountValue))
      : input.discountType === 'percent'
        ? Math.min(
            subtotalCents,
            clampSafe(
              halfUpDiv(
                BigInt(subtotalCents) * BigInt(parseDecimalToScaledInt(input.discountValue, 4)),
                RATE_DENOM_BIG,
              ),
            ),
          )
        : 0;

  const taxableSubtotalCents = Math.max(0, subtotalCents - discountCents);
  const lineDiscs = allocateDiscount(
    raw.map((l) => l.lineTotalCents),
    subtotalCents,
    discountCents,
  );

  const perLine = input.taxMode === 'per-line';
  let taxBig = 0n;
  const lines: InvoiceComputedLine[] = raw.map((l, i) => {
    const lineDiscountCents = lineDiscs[i] ?? 0;
    const lineTaxCents = perLine
      ? clampSafe(
          halfUpDiv(
            BigInt(Math.max(0, l.lineTotalCents - lineDiscountCents)) * BigInt(l.taxRateScaled),
            RATE_DENOM_BIG,
          ),
        )
      : 0;
    taxBig += BigInt(lineTaxCents);
    return {
      id: l.id,
      quantityScaled: l.quantityScaled,
      unitPriceCents: l.unitPriceCents,
      lineTotalCents: l.lineTotalCents,
      lineDiscountCents,
      lineTaxCents,
    };
  });

  const taxCents = perLine
    ? clampSafe(taxBig)
    : clampSafe(
        halfUpDiv(
          BigInt(taxableSubtotalCents) * BigInt(parseDecimalToScaledInt(input.globalTaxRate, 4)),
          RATE_DENOM_BIG,
        ),
      );

  return {
    lines,
    subtotalCents,
    discountCents,
    taxableSubtotalCents,
    taxCents,
    totalCents: clampSafe(BigInt(taxableSubtotalCents) + BigInt(taxCents)),
  };
}

export function formatCents(cents: number, currencySymbol: string): string {
  const safe = Number.isFinite(cents) ? Math.trunc(cents) : 0;
  const abs = Math.abs(safe);
  const whole = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${safe < 0 ? '-' : ''}${currencySymbol || '$'}${whole}.${String(abs % 100).padStart(2, '0')}`;
}
