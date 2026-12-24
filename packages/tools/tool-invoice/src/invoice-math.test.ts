import { describe, expect, it } from 'vite-plus/test';
import {
  calculateInvoiceTotals,
  formatCents,
  parseDecimalToScaledInt,
  parsePriceToCents,
} from './invoice-math.ts';

describe('invoice integer-cents arithmetic', () => {
  it('parses decimal prices into exact integer cents with explicit half-up rounding and zero IEEE-754 drift', () => {
    expect(parsePriceToCents('0.1')).toBe(10);
    expect(parsePriceToCents('0.2')).toBe(20);
    expect(parsePriceToCents('0.1') + parsePriceToCents('0.2')).toBe(30);
    // In IEEE-754 float: 1.005 * 100 === 100.49999999999999 -> Math.round gives 100 (wrong)
    expect(parsePriceToCents('1.005')).toBe(101);
    expect(parsePriceToCents('2.675')).toBe(268);
    expect(parsePriceToCents('19.99')).toBe(1999);
    expect(parsePriceToCents('1,234.56')).toBe(123_456);
    expect(parsePriceToCents('  42  ')).toBe(4200);
    expect(parsePriceToCents('')).toBe(0);
    expect(parsePriceToCents('not-a-number')).toBe(0);
    expect(parsePriceToCents('-10.00')).toBe(0);
  });

  it('parses fractional quantities and rates to scaled integers without float error', () => {
    expect(parseDecimalToScaledInt('1.5', 4)).toBe(15_000);
    expect(parseDecimalToScaledInt('0.3333', 4)).toBe(3333);
    expect(parseDecimalToScaledInt('8.875', 4)).toBe(88_750);
    expect(parseDecimalToScaledInt('0.00005', 4)).toBe(1); // half-up at 5th decimal
  });

  it('computes line totals, subtotal, discount, global tax, and grand total in exact cents', () => {
    const result = calculateInvoiceTotals({
      lineItems: [
        { id: '1', description: 'Hours', quantity: '1.5', unitPrice: '33.33', taxRate: '' }, // 4999.5 -> 5000
        { id: '2', description: 'Widgets', quantity: '3', unitPrice: '19.99', taxRate: '' }, // 5997
        { id: '3', description: 'Fraction', quantity: '0.3333', unitPrice: '100.00', taxRate: '' }, // 3333
      ],
      taxMode: 'global',
      globalTaxRate: '8.875',
      discountType: 'percent',
      discountValue: '10',
    });

    // Subtotal = 5000 + 5997 + 3333 = 14330 cents ($143.30)
    expect(result.lines.map((line) => line.lineTotalCents)).toEqual([5000, 5997, 3333]);
    expect(result.subtotalCents).toBe(14_330);
    // 10% of 14330 = 1433 cents
    expect(result.discountCents).toBe(1433);
    // Taxable = 14330 - 1433 = 12897 cents
    expect(result.taxableSubtotalCents).toBe(12_897);
    // 8.875% of 12897 = 1144.60875 -> half-up = 1145 cents
    expect(result.taxCents).toBe(1145);
    // Grand total = 12897 + 1145 = 14042 cents ($140.42)
    expect(result.totalCents).toBe(14_042);
  });

  it('applies exact half-up rounding on exact .5-cent tax boundaries', () => {
    const result = calculateInvoiceTotals({
      lineItems: [{ id: '1', description: 'Item', quantity: '1', unitPrice: '10.00', taxRate: '' }],
      taxMode: 'global',
      globalTaxRate: '7.55', // 1000 * 7.55% = 75.5 -> 76 cents
      discountType: 'none',
      discountValue: '',
    });

    expect(result.subtotalCents).toBe(1000);
    expect(result.taxCents).toBe(76);
    expect(result.totalCents).toBe(1076);
  });

  it('clamps fixed and percent discounts so total never drops below zero', () => {
    const fixed = calculateInvoiceTotals({
      lineItems: [{ id: '1', description: 'Item', quantity: '1', unitPrice: '50.00', taxRate: '' }],
      taxMode: 'global',
      globalTaxRate: '10',
      discountType: 'fixed',
      discountValue: '125.00',
    });
    expect(fixed.discountCents).toBe(5000);
    expect(fixed.taxCents).toBe(0);
    expect(fixed.totalCents).toBe(0);

    const pct = calculateInvoiceTotals({
      lineItems: [{ id: '1', description: 'Item', quantity: '1', unitPrice: '50.00', taxRate: '' }],
      taxMode: 'global',
      globalTaxRate: '10',
      discountType: 'percent',
      discountValue: '150',
    });
    expect(pct.discountCents).toBe(5000);
    expect(pct.totalCents).toBe(0);
  });

  it('computes per-line tax accurately with and without global discount', () => {
    const noDiscount = calculateInvoiceTotals({
      lineItems: [
        { id: '1', description: 'Taxable', quantity: '1', unitPrice: '100.00', taxRate: '10' },
        { id: '2', description: 'Exempt', quantity: '1', unitPrice: '50.00', taxRate: '0' },
      ],
      taxMode: 'per-line',
      globalTaxRate: '99', // ignored in per-line mode
      discountType: 'none',
      discountValue: '',
    });
    expect(noDiscount.subtotalCents).toBe(15_000);
    expect(noDiscount.taxCents).toBe(1000);
    expect(noDiscount.totalCents).toBe(16_000);

    const withDiscount = calculateInvoiceTotals({
      lineItems: [
        { id: '1', description: 'Taxable', quantity: '1', unitPrice: '100.00', taxRate: '10' },
        { id: '2', description: 'Exempt', quantity: '1', unitPrice: '50.00', taxRate: '0' },
      ],
      taxMode: 'per-line',
      globalTaxRate: '0',
      discountType: 'fixed',
      discountValue: '30.00', // 20% off each line proportionally: $20 off line 1 -> $80 * 10% = $8
    });
    expect(withDiscount.discountCents).toBe(3000);
    expect(withDiscount.taxCents).toBe(800);
    expect(withDiscount.totalCents).toBe(12_800);
  });

  it('formats integer cents deterministically without floating-point division', () => {
    expect(formatCents(0, '$')).toBe('$0.00');
    expect(formatCents(30, '$')).toBe('$0.30');
    expect(formatCents(1_234_567, '€')).toBe('€12,345.67');
    expect(formatCents(-505, '$')).toBe('-$5.05');
    expect(formatCents(100, 'CHF ')).toBe('CHF 1.00');
  });
});
