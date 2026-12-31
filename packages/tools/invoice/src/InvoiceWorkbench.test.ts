import { BYTES_PER_MB, evaluateGuardrails, type DeviceProfile } from '@tools/core';
import { cleanup, render, screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import type * as InvoiceLogoModule from './invoice-logo.ts';
import { serializeInvoiceTemplate, createDefaultInvoiceDraft } from './invoice-schema.ts';

const { processLogoMock } = vi.hoisted(() => ({
  processLogoMock: vi.fn<typeof InvoiceLogoModule.processLogoImage>(),
}));

vi.mock('./invoice-logo.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof InvoiceLogoModule>();
  processLogoMock.mockImplementation(actual.processLogoImage);
  return {
    ...actual,
    processLogoImage: (...args: Parameters<typeof InvoiceLogoModule.processLogoImage>) =>
      processLogoMock(...args),
  };
});

import InvoiceWorkbench from './InvoiceWorkbench.vue';
import { INVOICE_GUARDRAIL_POLICY } from './useInvoiceWorkbench.ts';

afterEach(() => {
  cleanup();
  processLogoMock.mockClear();
});

describe('InvoiceWorkbench component integration', () => {
  it('opens immediately into editor + live preview, computes exact integer-cents totals, and supports line item actions', async () => {
    const user = userEvent.setup();
    render(InvoiceWorkbench);

    const header = screen.getByRole('banner');
    expect(
      within(header).getByRole('heading', { level: 1, name: 'Invoice & Receipt Generator' }),
    ).toBeTruthy();
    expect(within(header).getByLabelText('Import .invoice.json')).toBeTruthy();
    expect(within(header).getByRole('radiogroup', { name: 'Workspace view' })).toBeTruthy();
    expect(screen.getByText(/Stays on your device/i)).toBeTruthy();

    // On a single-item invoice, dead reorder/remove controls stay hidden while Duplicate stays available
    expect(screen.queryByRole('button', { name: 'Remove item 1' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Move item 1 up' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Duplicate item 1' })).toBeTruthy();

    // Document type selector spans full card width (not compact inline-flex)
    const docTypeGroup = screen.getByRole('radiogroup', { name: 'Document type' });
    expect(docTypeGroup.className).toContain('w-full');
    expect(docTypeGroup.className).not.toContain('inline-flex');

    // Switch document mode to Receipt -> shows PAID badge and omits Due date & Payment terms
    expect(screen.getByLabelText('Due date')).toBeTruthy();
    expect(screen.getByLabelText('Payment terms')).toBeTruthy();
    await user.click(screen.getByRole('radio', { name: 'Receipt' }));
    expect(screen.getByText('PAID')).toBeTruthy();
    expect(screen.queryByLabelText('Due date')).toBeNull();
    expect(screen.queryByLabelText('Payment terms')).toBeNull();
    const preview = screen.getByRole('region', { name: 'Live print preview' });
    expect(within(preview).queryByText(/Due date:/i)).toBeNull();
    expect(within(preview).queryByText(/Terms:/i)).toBeNull();

    // Fill sender, client, and first line item using concise row labels
    await user.type(screen.getByLabelText('Business / sender name'), 'Studio Alpha');
    await user.type(screen.getByLabelText('Client name'), 'Beta Corp');

    const [descInput] = screen.getAllByLabelText('Description');
    const [qtyInput] = screen.getAllByLabelText('Qty');
    const [priceInput] = screen.getAllByLabelText('Unit price');
    if (!descInput || !qtyInput || !priceInput) {
      throw new Error('Expected initial line item inputs');
    }
    await user.type(descInput, 'Consulting');
    await user.clear(qtyInput);
    await user.type(qtyInput, '3');
    await user.type(priceInput, '19.99');

    // Duplicate row -> 2 rows * $59.97 = $119.94
    await user.click(screen.getByRole('button', { name: 'Duplicate item 1' }));
    expect(screen.getAllByLabelText('Description')).toHaveLength(2);
    expect(screen.getAllByText('$119.94').length).toBeGreaterThanOrEqual(1);

    // Add a new item and remove it; deleting 2->1 restores focus to the remaining Description input
    await user.click(screen.getByRole('button', { name: /add line item/i }));
    expect(screen.getAllByLabelText('Description')).toHaveLength(3);
    await user.click(screen.getByRole('button', { name: 'Remove item 3' }));
    expect(screen.getAllByLabelText('Description')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Remove item 2' }));
    expect(screen.getAllByLabelText('Description')).toHaveLength(1);
    expect(document.activeElement).toBe(screen.getAllByLabelText('Description')[0]);
    await user.click(screen.getByRole('button', { name: 'Duplicate item 1' }));
    expect(screen.getAllByLabelText('Description')).toHaveLength(2);

    // Action bar exposes Export .invoice.json and Reset (never Wipe or duplicate Save .invoice.json)
    expect(screen.getByRole('button', { name: /Export \.invoice\.json/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Save \.invoice\.json/i })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Wipe' })).toBeNull();

    // Reset zeroes fields cleanly
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(screen.getByLabelText<HTMLInputElement>('Business / sender name').value).toBe('');
    expect(screen.getAllByLabelText('Description')).toHaveLength(1);
  });

  it('imports a valid .invoice.json template, rejects malformed JSON cleanly, and warns on non-WinAnsi glyphs', async () => {
    const user = userEvent.setup();
    render(InvoiceWorkbench);

    // Reject malformed JSON cleanly
    const badFile = new File(['{bad-json'], 'broken.invoice.json', { type: 'application/json' });
    await user.upload(screen.getByLabelText('Import .invoice.json'), badFile);
    expect((await screen.findByRole('alert')).textContent).toMatch(/not valid JSON/i);

    // Import valid schemaVersion: 1 template
    const base = createDefaultInvoiceDraft('2026-08-01');
    const json = serializeInvoiceTemplate({
      ...base,
      mode: 'tax-invoice',
      invoiceNumber: 'INV-900',
      from: { ...base.from, name: 'Imported Studio' },
      billTo: { ...base.billTo, name: 'Imported Client' },
      lineItems: [
        { id: 'x', description: 'Audit', quantity: '2', unitPrice: '125.00', taxRate: '' },
      ],
      globalTaxRate: '10',
    });
    const goodFile = new File([json], 'monthly.invoice.json', { type: 'application/json' });
    await user.upload(screen.getByLabelText('Import .invoice.json'), goodFile);

    await waitFor(() => {
      expect(screen.getByLabelText<HTMLInputElement>('Business / sender name').value).toBe(
        'Imported Studio',
      );
    });
    expect(screen.getAllByText('$275.00').length).toBeGreaterThanOrEqual(1);

    // Typing non-WinAnsi character displays calm inline glyph warning
    await user.type(screen.getByLabelText('Notes'), ' 東京');
    expect(screen.getByText(/standard PDF fonts/i)).toBeTruthy();
  });

  it('displays soft guardrail warnings for >100 line items with a working Continue anyway override', async () => {
    const user = userEvent.setup();
    render(InvoiceWorkbench);

    const base = createDefaultInvoiceDraft('2026-08-01');
    const manyItems = Array.from({ length: 101 }, (_, idx) => ({
      id: `item-${idx}`,
      description: `Task ${idx + 1}`,
      quantity: '1',
      unitPrice: '10.00',
      taxRate: '',
    }));
    const largeJson = serializeInvoiceTemplate({
      ...base,
      lineItems: manyItems,
    });
    const largeFile = new File([largeJson], 'large.invoice.json', { type: 'application/json' });
    await user.upload(screen.getByLabelText('Import .invoice.json'), largeFile);

    // Soft guardrail warning appears and gates PDF export until override is accepted
    expect(await screen.findByText(/Over 100 line items/i)).toBeTruthy();
    const downloadButton = screen.getByRole('button', { name: /Download PDF/i });
    expect(downloadButton.hasAttribute('disabled')).toBe(true);

    // Clicking "Continue anyway" dismisses the soft warning and re-enables PDF export
    await user.click(screen.getByRole('button', { name: 'Continue anyway' }));
    expect(screen.queryByText(/Over 100 line items/i)).toBeNull();
    expect(downloadButton.hasAttribute('disabled')).toBe(false);
  });

  it('hides custom currency inputs unless Custom is selected, uses full-width inspector bars, and renders a WYSIWYG white-paper A4/Letter preview', async () => {
    const user = userEvent.setup();
    render(InvoiceWorkbench);

    // Custom currency symbol/ISO fields are hidden when a standard preset is active
    expect(screen.queryByLabelText('Symbol')).toBeNull();
    expect(screen.queryByLabelText('ISO code')).toBeNull();

    // Selecting Custom reveals Symbol and ISO code inputs
    const presetSelect = screen.getByLabelText<HTMLSelectElement>('Currency preset');
    await user.selectOptions(presetSelect, 'CUSTOM');
    const symbolInput = screen.getByLabelText<HTMLInputElement>('Symbol');
    const isoInput = screen.getByLabelText<HTMLInputElement>('ISO code');
    await user.clear(symbolInput);
    await user.type(symbolInput, 'CHF ');
    await user.clear(isoInput);
    await user.type(isoInput, 'CHF');

    // Selecting a standard preset hides custom currency fields again and updates the 1-line tax-ID label
    await user.selectOptions(presetSelect, 'AUD');
    expect(screen.queryByLabelText('Symbol')).toBeNull();
    expect(screen.queryByLabelText('ISO code')).toBeNull();
    const abnInput = screen.getByLabelText<HTMLInputElement>('ABN');
    await user.type(abnInput, 'ABN 12 345 678 901');

    await user.selectOptions(presetSelect, 'EUR');
    expect(screen.getByLabelText<HTMLInputElement>('VAT number').value).toBe('ABN 12 345 678 901');

    // Inspector segmented bars span full width (no compact inline-flex)
    for (const groupName of ['Page size', 'Tax mode', 'Discount type']) {
      const group = screen.getByRole('radiogroup', { name: groupName });
      expect(group.className).toContain('w-full');
      expect(group.className).not.toContain('inline-flex');
    }

    // Live print preview uses bg-paper and accurate A4/Letter aspect ratios
    const preview = screen.getByRole('region', { name: 'Live print preview' });
    const paperSheet = within(preview).getByRole('article', { name: /Invoice preview sheet/i });
    expect(paperSheet.className).toContain('bg-paper');
    expect(paperSheet.className).toContain('aspect-[210/297]');

    await user.click(screen.getByRole('radio', { name: 'US Letter' }));
    expect(paperSheet.className).toContain('aspect-[8.5/11]');

    // Multi-line fields use mobile-safe typography (>= 14px / text-sm on mobile)
    for (const label of ['Sender address', 'Client address', 'Payment details', 'Notes']) {
      const textarea = screen.getByLabelText(label);
      expect(textarea.className).toContain('text-sm');
    }
  });

  it('preserves active logo byte size and guardrail state when a replacement logo upload fails', async () => {
    const user = userEvent.setup();
    render(InvoiceWorkbench);

    const largeLogo = new File([new Uint8Array(6 * 1024 * 1024)], 'brand.png', {
      type: 'image/png',
    });
    processLogoMock.mockResolvedValueOnce({
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      mime: 'image/png',
      width: 320,
      height: 120,
    });

    await user.upload(screen.getByLabelText('Upload logo image'), largeLogo);

    expect(await screen.findByAltText('Uploaded sender logo')).toBeTruthy();
    expect(screen.getByText(/Logo image exceeds 5 MB/i)).toBeTruthy();

    // Now attempt an invalid replacement upload that fails processing
    const corruptReplacement = new File(['not-an-image'], 'corrupt.png', {
      type: 'image/png',
    });
    processLogoMock.mockRejectedValueOnce(new Error('Logo must be a valid PNG or JPEG image.'));

    await user.upload(screen.getByLabelText('Upload logo image'), corruptReplacement);

    expect(await screen.findByText(/Could not process logo image/i)).toBeTruthy();
    // Existing logo and its >5 MB guardrail warning must remain intact
    expect(screen.getByAltText('Uploaded sender logo')).toBeTruthy();
    expect(screen.getByText(/Logo image exceeds 5 MB/i)).toBeTruthy();
  });
});

describe('INVOICE_GUARDRAIL_POLICY', () => {
  const devices: readonly DeviceProfile[] = [
    { isMobile: true, isIosSafari: true },
    { isMobile: false, isIosSafari: false },
  ];
  const noFatalFlags = {
    exceedsIosCanvasLimit: false,
    shouldClampCanvasEdge: false,
    clampMaxEdgePx: null,
  };

  it('evaluates exact line-item count and logo-size thresholds identically on mobile and desktop with no fatal flags', () => {
    for (const device of devices) {
      const atLimit = evaluateGuardrails(INVOICE_GUARDRAIL_POLICY, {
        device,
        itemCount: 100,
        totalBytes: 5 * BYTES_PER_MB,
      });
      expect(atLimit.hasSoftWarning).toBe(false);
      expect(atLimit.softWarnings).toEqual([]);
      expect(atLimit.fatalFlags).toEqual(noFatalFlags);
      expect(atLimit.canProceedWithOverride).toBe(true);

      const overLimit = evaluateGuardrails(INVOICE_GUARDRAIL_POLICY, {
        device,
        itemCount: 101,
        totalBytes: 5 * BYTES_PER_MB + 1,
      });
      expect(overLimit.softWarnings).toEqual([
        {
          code: 'INVOICE_LINE_ITEMS',
          message:
            'Over 100 line items will span multiple PDF pages and may take a moment to render.',
        },
        {
          code: 'INVOICE_LOGO_SIZE',
          message:
            'Logo image exceeds 5 MB; it will be downscaled and EXIF-stripped before embedding.',
        },
      ]);
      expect(overLimit.fatalFlags).toEqual(noFatalFlags);
      expect(overLimit.canProceedWithOverride).toBe(true);
    }
  });
});
