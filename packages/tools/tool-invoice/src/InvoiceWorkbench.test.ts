import { cleanup, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { serializeInvoiceTemplate, createDefaultInvoiceDraft } from './invoice-schema.ts';
import InvoiceWorkbench from './InvoiceWorkbench.vue';

afterEach(() => {
  cleanup();
});

describe('InvoiceWorkbench component integration', () => {
  it('opens immediately into editor + live preview, computes exact integer-cents totals, and supports line item actions', async () => {
    const user = userEvent.setup();
    render(InvoiceWorkbench);

    expect(
      screen.getByRole('heading', { level: 1, name: 'Invoice & Receipt Generator' }),
    ).toBeTruthy();
    expect(screen.getByText(/Stays on your device/i)).toBeTruthy();

    // Switch document mode to Receipt -> shows PAID badge
    await user.click(screen.getByRole('radio', { name: 'Receipt' }));
    expect(screen.getByText('PAID')).toBeTruthy();

    // Fill sender, client, and first line item (0.10 + 0.20 classic float test)
    await user.type(screen.getByLabelText('Business / sender name'), 'Studio Alpha');
    await user.type(screen.getByLabelText('Client name'), 'Beta Corp');

    const [descInput] = screen.getAllByLabelText('Line item description');
    const [qtyInput] = screen.getAllByLabelText('Line item quantity');
    const [priceInput] = screen.getAllByLabelText('Line item unit price');
    if (!descInput || !qtyInput || !priceInput) {
      throw new Error('Expected initial line item inputs');
    }
    await user.type(descInput, 'Consulting');
    await user.clear(qtyInput);
    await user.type(qtyInput, '3');
    await user.type(priceInput, '19.99');

    // Duplicate row -> 2 rows * $59.97 = $119.94
    await user.click(screen.getByRole('button', { name: 'Duplicate item 1' }));
    expect(screen.getAllByLabelText('Line item description')).toHaveLength(2);
    expect(screen.getAllByText('$119.94').length).toBeGreaterThanOrEqual(1);

    // Add a new item and remove it
    await user.click(screen.getByRole('button', { name: /add line item/i }));
    expect(screen.getAllByLabelText('Line item description')).toHaveLength(3);
    await user.click(screen.getByRole('button', { name: 'Remove item 3' }));
    expect(screen.getAllByLabelText('Line item description')).toHaveLength(2);

    // Wipe zeroes fields cleanly
    await user.click(screen.getByRole('button', { name: 'Wipe' }));
    expect(screen.getByLabelText<HTMLInputElement>('Business / sender name').value).toBe('');
    expect(screen.getAllByLabelText('Line item description')).toHaveLength(1);
  });

  it('imports a valid .invoice.json template, rejects malformed JSON cleanly, and warns on non-WinAnsi glyphs', async () => {
    const user = userEvent.setup();
    render(InvoiceWorkbench);

    // Reject malformed JSON cleanly
    const badFile = new File(['{bad-json'], 'broken.invoice.json', { type: 'application/json' });
    await user.upload(screen.getByLabelText('Import .invoice.json template'), badFile);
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
    await user.upload(screen.getByLabelText('Import .invoice.json template'), goodFile);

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
});
