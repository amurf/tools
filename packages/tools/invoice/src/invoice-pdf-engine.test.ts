import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vite-plus/test';
import { generateInvoicePdf } from './invoice-pdf-engine.ts';
import { createDefaultInvoiceDraft, type InvoiceDraft } from './invoice-schema.ts';

const CLEAN_PNG_LOGO = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

async function inspectPdfWithPdfJs(pdfBytes: Uint8Array): Promise<{
  readonly numPages: number;
  readonly pageSizes: readonly { readonly width: number; readonly height: number }[];
  readonly pageTexts: readonly string[];
  readonly info: Record<string, unknown>;
  readonly hasXmpMetadata: boolean;
}> {
  const loadingTask = getDocument({ data: new Uint8Array(pdfBytes) });
  try {
    const pdf = await loadingTask.promise;
    const pageSizes: { readonly width: number; readonly height: number }[] = [];
    const pageTexts: string[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const viewport = page.getViewport({ scale: 1 });
      pageSizes.push({ width: viewport.width, height: viewport.height });
      const tc = await page.getTextContent();
      pageTexts.push(tc.items.map((item) => ('str' in item ? item.str : '')).join(' '));
      page.cleanup();
    }
    const meta = await pdf.getMetadata();
    const infoObj = Object.fromEntries(Object.entries(meta.info));
    return {
      numPages: pdf.numPages,
      pageSizes,
      pageTexts,
      info: infoObj,
      hasXmpMetadata: Boolean(meta.metadata),
    };
  } finally {
    await loadingTask.destroy();
  }
}

describe('invoice vector PDF engine', () => {
  it('generates a selectable-text A4 Tax Invoice PDF with logo, exact totals, and stripped Info/XMP metadata', async () => {
    const base = createDefaultInvoiceDraft('2026-04-01');
    const draft: InvoiceDraft = {
      ...base,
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
      },
      billTo: {
        name: 'Pacific Retail Group',
        address: '100 Market St\nMelbourne VIC 3000',
        reference: 'PO-8841',
      },
      lineItems: [
        { id: '1', description: 'Hours', quantity: '1.5', unitPrice: '33.33', taxRate: '' },
        { id: '2', description: 'Widgets', quantity: '3', unitPrice: '19.99', taxRate: '' },
        { id: '3', description: 'Fraction', quantity: '0.3333', unitPrice: '100.00', taxRate: '' },
      ],
      taxMode: 'global',
      taxLabel: 'GST',
      globalTaxRate: '8.875',
      discountType: 'percent',
      discountValue: '10',
      paymentDetails: 'BSB: 062-000 | Account: 1234 5678',
      notes: 'Thank you for your prompt payment.',
    };

    const result = await generateInvoicePdf(draft, {
      logo: { bytes: CLEAN_PNG_LOGO, mime: 'image/png', width: 120, height: 60 },
    });

    expect(result.pageCount).toBe(1);
    expect(result.hadWinAnsiSubstitutions).toBe(false);
    expect(new TextDecoder('ascii').decode(result.bytes.subarray(0, 5))).toBe('%PDF-');

    const inspected = await inspectPdfWithPdfJs(result.bytes);
    expect(inspected.numPages).toBe(1);
    expect(Math.round(inspected.pageSizes[0]?.width ?? 0)).toBe(595);
    expect(Math.round(inspected.pageSizes[0]?.height ?? 0)).toBe(842);

    const text = inspected.pageTexts[0] ?? '';
    expect(text).toContain('TAX INVOICE');
    expect(text).toContain('INV-2026-042');
    expect(text).toContain('Northbridge Studio Pty Ltd');
    expect(text).toContain('ABN 12 345 678 901');
    expect(text).toContain('Pacific Retail Group');
    expect(text).toContain('PO-8841');
    expect(text).toContain('Widgets');
    expect(text).toContain('$143.30');
    expect(text).toContain('-$14.33');
    expect(text).toContain('$11.45');
    expect(text).toContain('$140.42');
    expect(text).toContain('BSB: 062-000');
    expect(text).toContain('Thank you for your prompt payment.');

    // Stripped Info dictionary & XMP metadata
    expect(inspected.hasXmpMetadata).toBe(false);
    expect(inspected.info.Title).toBeUndefined();
    expect(inspected.info.Author).toBeUndefined();
    expect(inspected.info.Producer).toBeUndefined();
    expect(inspected.info.Creator).toBeUndefined();
    const rawLatin1 = new TextDecoder('latin1').decode(result.bytes);
    expect(rawLatin1).not.toContain('pdf-lib');
    expect(rawLatin1).not.toContain('/Metadata');
  });

  it('generates a US Letter Receipt with PAID indicator and Amount Paid label', async () => {
    const base = createDefaultInvoiceDraft('2026-05-01');
    const draft: InvoiceDraft = {
      ...base,
      mode: 'receipt',
      pageSize: 'letter',
      invoiceNumber: 'REC-77',
      from: { ...base.from, name: 'Bright Tutor' },
      billTo: { ...base.billTo, name: 'Jamie Lee' },
      lineItems: [
        { id: '1', description: 'Physics Session', quantity: '2', unitPrice: '75.00', taxRate: '' },
      ],
    };

    const result = await generateInvoicePdf(draft);
    const inspected = await inspectPdfWithPdfJs(result.bytes);
    expect(inspected.numPages).toBe(1);
    expect(Math.round(inspected.pageSizes[0]?.width ?? 0)).toBe(612);
    expect(Math.round(inspected.pageSizes[0]?.height ?? 0)).toBe(792);

    const text = inspected.pageTexts[0] ?? '';
    expect(text).toContain('RECEIPT');
    expect(text).toContain('PAID');
    expect(text).toContain('Amount Paid');
    expect(text).toContain('$150.00');
    expect(text).not.toContain('Due Date');
    expect(text).not.toContain('Terms:');
    expect(text).not.toContain('Net 14');
  });

  it('automatically paginates long line-item lists across multiple pages with repeated table headers', async () => {
    const base = createDefaultInvoiceDraft('2026-06-01');
    const manyItems = Array.from({ length: 45 }, (_, idx) => ({
      id: `row-${idx + 1}`,
      description: `Deliverable Milestone #${idx + 1} — Detailed service line`,
      quantity: '1',
      unitPrice: '10.00',
      taxRate: '',
    }));

    const draft: InvoiceDraft = {
      ...base,
      invoiceNumber: 'INV-MULTI-45',
      from: { ...base.from, name: 'MultiPage LLC' },
      billTo: { ...base.billTo, name: 'Enterprise Co' },
      lineItems: manyItems,
    };

    const result = await generateInvoicePdf(draft);
    expect(result.pageCount).toBeGreaterThanOrEqual(2);

    const inspected = await inspectPdfWithPdfJs(result.bytes);
    expect(inspected.numPages).toBe(result.pageCount);

    // Every page repeats the table column headers or continuation header & page footer
    expect(inspected.pageTexts[0]).toContain('Deliverable Milestone #1');
    expect(inspected.pageTexts[0]).toContain(`Page 1 of ${result.pageCount}`);
    const lastPageText = inspected.pageTexts[inspected.numPages - 1] ?? '';
    expect(lastPageText).toContain('Deliverable Milestone #45');
    expect(lastPageText).toContain('$450.00');
    expect(lastPageText).toContain(`Page ${result.pageCount} of ${result.pageCount}`);

    // Page 2 has repeated table column headers
    const page2Text = inspected.pageTexts[1] ?? '';
    expect(page2Text).toContain('Description');
    expect(page2Text).toContain('Amount');
  });

  it('normalizes non-WinAnsi characters deterministically without crashing PDF generation', async () => {
    const base = createDefaultInvoiceDraft('2026-07-01');
    const draft: InvoiceDraft = {
      ...base,
      currencySymbol: '₹',
      currencyCode: 'INR',
      from: { ...base.from, name: 'Łódź Studio 🎉' },
      billTo: { ...base.billTo, name: '東京 Client' },
      lineItems: [
        {
          id: '1',
          description: 'Design — Phase 1',
          quantity: '1',
          unitPrice: '500.00',
          taxRate: '',
        },
      ],
    };

    const result = await generateInvoicePdf(draft);
    expect(result.hadWinAnsiSubstitutions).toBe(true);

    const inspected = await inspectPdfWithPdfJs(result.bytes);
    const text = inspected.pageTexts[0] ?? '';
    expect(text).toContain('Lódz Studio');
    expect(text).toContain('INR 500.00');
  });

  it('paginates multi-page footer notes and long item descriptions without clipping and avoids header metadata collisions', async () => {
    const base = createDefaultInvoiceDraft('2026-08-01');
    const longNotes = Array.from(
      { length: 85 },
      (_, idx) => `Footer Clause #${idx + 1}: Retain this invoice copy for local accounting.`,
    ).join('\n');
    const longDescription = Array.from(
      { length: 70 },
      (_, idx) => `Deliverable Specification Line ${idx + 1}`,
    ).join('\n');

    const draft: InvoiceDraft = {
      ...base,
      pageSize: 'letter',
      invoiceNumber: 'INV-2026-ENTERPRISE-LONG-987654321',
      paymentTerms: 'Net 30 Days Upon Acceptance',
      from: { ...base.from, name: 'Studio A' },
      billTo: { ...base.billTo, name: 'Client B' },
      lineItems: [
        { id: '1', description: longDescription, quantity: '1', unitPrice: '1000.00', taxRate: '' },
      ],
      paymentDetails: 'Wire to Account 000-111-222',
      notes: longNotes,
    };

    const result = await generateInvoicePdf(draft);
    expect(result.pageCount).toBeGreaterThanOrEqual(3);

    const loadingTask = getDocument({ data: new Uint8Array(result.bytes) });
    try {
      const pdf = await loadingTask.promise;
      expect(pdf.numPages).toBe(result.pageCount);

      let allText = '';
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const tc = await page.getTextContent();
        for (const item of tc.items) {
          if ('str' in item && 'transform' in item && Array.isArray(item.transform)) {
            const str = item.str;
            const x = Number(item.transform[4]);
            const y = Number(item.transform[5]);
            allText += ` ${str}`;
            // Every rendered text item must remain within visible page bounds (never clipped below margin)
            if (str.trim().length > 0) {
              expect(y).toBeGreaterThanOrEqual(20);
              expect(x).toBeGreaterThanOrEqual(0);
            }
          }
        }

        // On page 1, check Invoice # label right edge does not collide with value left edge
        if (i === 1) {
          const positioned: {
            readonly str: string;
            readonly x: number;
            readonly y: number;
            readonly width: number;
          }[] = [];
          for (const item of tc.items) {
            if (
              'str' in item &&
              'width' in item &&
              typeof item.width === 'number' &&
              'transform' in item &&
              Array.isArray(item.transform)
            ) {
              positioned.push({
                str: item.str,
                x: Number(item.transform[4]),
                y: Number(item.transform[5]),
                width: item.width,
              });
            }
          }

          const invLabel = positioned.find((p) => p.str.includes('Invoice #:'));
          const invValue = positioned.find((p) => p.str.includes('INV-2026-ENTERPRISE'));
          expect(invLabel).toBeDefined();
          expect(invValue).toBeDefined();
          if (invLabel && invValue) {
            expect(invLabel.x + invLabel.width).toBeLessThan(invValue.x);
          }
        }

        page.cleanup();
      }

      expect(allText).toContain('Deliverable Specification Line 70');
      expect(allText).toContain('Footer Clause #1:');
      expect(allText).toContain('Footer Clause #85:');
    } finally {
      await loadingTask.destroy();
    }
  });
});
