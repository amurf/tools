import { describe, expect, it } from 'vite-plus/test';
import {
  buildInvoiceFilename,
  createDefaultInvoiceDraft,
  findUnsupportedInvoiceWinAnsiChars,
  INVOICE_SCHEMA_VERSION,
  MAX_INVOICE_JSON_BYTES,
  parseInvoiceTemplateJson,
  serializeInvoiceTemplate,
} from './invoice-schema.ts';

// Permanent schemaVersion: 1 golden fixture — must ALWAYS parse cleanly across future releases,
// including tolerance for unknown future fields at top level, party objects, and line items.
const GOLDEN_V1_FIXTURE = JSON.stringify({
  schemaVersion: 1,
  futureMetadataField: 'ignore-me-cleanly',
  mode: 'tax-invoice',
  pageSize: 'a4',
  invoiceNumber: 'INV-2026-042',
  issueDate: '2026-04-01',
  dueDate: '2026-04-15',
  paymentTerms: 'Net 14',
  currencySymbol: '$',
  currencyCode: 'AUD',
  from: {
    name: 'Northbridge Studio Pty Ltd',
    taxId: 'ABN 12 345 678 901',
    address: '42 Harbour St\nSydney NSW 2000',
    email: 'billing@northbridge.example',
    futureSenderKey: 123,
  },
  billTo: {
    name: 'Pacific Retail Group',
    address: '100 Market St\nMelbourne VIC 3000',
    reference: 'PO-8841',
    futureClientKey: true,
  },
  lineItems: [
    {
      description: 'Frontend architecture audit',
      quantity: '12.5',
      unitPrice: '160.00',
      taxRate: '10',
      futureLineNote: 'ignored',
    },
    {
      description: 'Accessibility remediation',
      quantity: '4',
      unitPrice: '145.50',
      taxRate: '10',
    },
  ],
  taxMode: 'global',
  taxLabel: 'GST',
  globalTaxRate: '10',
  discountType: 'percent',
  discountValue: '5',
  paymentDetails: 'BSB: 062-000\nAccount: 1234 5678\nRef: INV-2026-042',
  notes: 'Thank you for your business.',
});

describe('invoice schemaVersion 1 template serialization & validation', () => {
  it('parses the permanent schemaVersion 1 golden fixture with unknown-field tolerance', () => {
    const parsed = parseInvoiceTemplateJson(GOLDEN_V1_FIXTURE);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.draft.mode).toBe('tax-invoice');
    expect(parsed.draft.pageSize).toBe('a4');
    expect(parsed.draft.invoiceNumber).toBe('INV-2026-042');
    expect(parsed.draft.currencyCode).toBe('AUD');
    expect(parsed.draft.from.taxId).toBe('ABN 12 345 678 901');
    expect(parsed.draft.billTo.reference).toBe('PO-8841');
    expect(parsed.draft.lineItems).toHaveLength(2);
    expect(parsed.draft.lineItems[0]?.description).toBe('Frontend architecture audit');
    expect(parsed.draft.lineItems[0]?.quantity).toBe('12.5');
    expect(parsed.draft.lineItems[0]?.unitPrice).toBe('160.00');
    expect(parsed.draft.taxLabel).toBe('GST');
    expect(parsed.draft.discountType).toBe('percent');
    expect(parsed.draft.discountValue).toBe('5');
  });

  it('round-trips a draft through serializeInvoiceTemplate with schemaVersion: 1 and optional line-item stripping', () => {
    const draft = createDefaultInvoiceDraft('2026-05-01');
    const fullJson = serializeInvoiceTemplate(
      {
        ...draft,
        mode: 'receipt',
        pageSize: 'letter',
        invoiceNumber: 'REC-109',
        from: { ...draft.from, name: 'Solo Consulting' },
        billTo: { ...draft.billTo, name: 'Acme Labs' },
        lineItems: [
          { id: 'row-1', description: 'Advisory', quantity: '2', unitPrice: '250.00', taxRate: '' },
        ],
      },
      { includeLineItems: true },
    );

    const rawObj: unknown = JSON.parse(fullJson);
    expect(rawObj).toMatchObject({ schemaVersion: INVOICE_SCHEMA_VERSION });

    const parsedFull = parseInvoiceTemplateJson(fullJson);
    expect(parsedFull.ok).toBe(true);
    if (parsedFull.ok) {
      expect(parsedFull.draft.mode).toBe('receipt');
      expect(parsedFull.draft.pageSize).toBe('letter');
      expect(parsedFull.draft.lineItems).toHaveLength(1);
      expect(parsedFull.draft.lineItems[0]?.description).toBe('Advisory');
    }

    const templateOnlyJson = serializeInvoiceTemplate(
      {
        ...draft,
        from: { ...draft.from, name: 'Solo Consulting' },
        lineItems: [
          { id: 'row-1', description: 'Secret', quantity: '1', unitPrice: '99.00', taxRate: '' },
        ],
      },
      { includeLineItems: false },
    );
    const parsedEmptyItems = parseInvoiceTemplateJson(templateOnlyJson);
    expect(parsedEmptyItems.ok).toBe(true);
    if (parsedEmptyItems.ok) {
      expect(parsedEmptyItems.draft.lineItems).toHaveLength(0);
      expect(parsedEmptyItems.draft.from.name).toBe('Solo Consulting');
    }
  });

  it('rejects malformed JSON, oversized payloads (> 1 MB), unsupported schema versions, and invalid field types', () => {
    const syntax = parseInvoiceTemplateJson('{not valid json');
    expect(syntax.ok).toBe(false);
    if (!syntax.ok) expect(syntax.errorCode).toBe('INVALID_JSON');

    const tooLarge = parseInvoiceTemplateJson(GOLDEN_V1_FIXTURE, {
      byteLength: MAX_INVOICE_JSON_BYTES + 1,
    });
    expect(tooLarge.ok).toBe(false);
    if (!tooLarge.ok) expect(tooLarge.errorCode).toBe('FILE_TOO_LARGE');

    const wrongVersion = parseInvoiceTemplateJson(JSON.stringify({ schemaVersion: 2 }));
    expect(wrongVersion.ok).toBe(false);
    if (!wrongVersion.ok) expect(wrongVersion.errorCode).toBe('UNSUPPORTED_VERSION');

    const arrayRoot = parseInvoiceTemplateJson('[]');
    expect(arrayRoot.ok).toBe(false);
    if (!arrayRoot.ok) expect(arrayRoot.errorCode).toBe('INVALID_SCHEMA');

    const badMode = parseInvoiceTemplateJson(
      JSON.stringify({ ...JSON.parse(GOLDEN_V1_FIXTURE), mode: 'payroll' }),
    );
    expect(badMode.ok).toBe(false);
    if (!badMode.ok) expect(badMode.errorCode).toBe('INVALID_SCHEMA');

    const badLineItems = parseInvoiceTemplateJson(
      JSON.stringify({ ...JSON.parse(GOLDEN_V1_FIXTURE), lineItems: [{ description: 42 }] }),
    );
    expect(badLineItems.ok).toBe(false);
    if (!badLineItems.ok) expect(badLineItems.errorCode).toBe('INVALID_SCHEMA');
  });

  it('builds safe deterministic filenames and detects unsupported WinAnsi characters', () => {
    const draft = createDefaultInvoiceDraft('2026-05-01');
    expect(
      buildInvoiceFilename({ ...draft, mode: 'tax-invoice', invoiceNumber: 'INV/2026 #07' }, 'pdf'),
    ).toBe('tax-invoice-INV-2026-07.pdf');
    expect(
      buildInvoiceFilename({ ...draft, mode: 'receipt', invoiceNumber: '' }, 'invoice.json'),
    ).toBe('receipt.invoice.json');

    expect(
      findUnsupportedInvoiceWinAnsiChars({
        ...draft,
        currencySymbol: '€',
        from: { ...draft.from, name: 'Café René — Łódź Studio' },
        notes: 'Status ✓ → Shipped',
      }),
    ).toEqual([]);

    expect(
      findUnsupportedInvoiceWinAnsiChars({
        ...draft,
        currencySymbol: '₹',
        notes: 'Thanks 🎉 東京',
      }),
    ).toEqual(['₹', '🎉', '東', '京']);

    // Receipt mode omits dueDate & paymentTerms from preview/PDF so hidden fields never warn
    expect(
      findUnsupportedInvoiceWinAnsiChars({
        ...draft,
        mode: 'receipt',
        dueDate: '2026-05-15 東京',
        paymentTerms: 'Net 14 🎉',
      }),
    ).toEqual([]);
  });
});
