import type * as PdfEngineNs from '@suite/engine-pdf';
import { cleanup, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';

// Stub renderSinglePdfPagePreview so happy-dom doesn't spawn a real pdfjs Web Worker
vi.mock('@suite/engine-pdf', async () => {
  const actual = await vi.importActual<typeof PdfEngineNs>('@suite/engine-pdf');
  return {
    ...actual,
    renderSinglePdfPagePreview: vi.fn(async () => ({
      blob: new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }),
      width: 600,
      height: 800,
    })),
  };
});

import SignWorkbench from './SignWorkbench.vue';

afterEach(() => {
  cleanup();
});

async function makePdfFile(options: {
  readonly name: string;
  readonly pages?: number;
  readonly signed?: boolean;
  readonly encrypted?: boolean;
}): Promise<File> {
  const engine = await import('@suite/engine-pdf');
  const { PDFDocument, PDFName, PDFString } = await engine.loadPdfLib();
  const doc = await PDFDocument.create();
  const count = options.pages ?? 1;
  for (let i = 0; i < count; i += 1) {
    doc.addPage([600, 800]);
  }
  if (options.signed) {
    const sigVal = doc.context.register(doc.context.obj({ Type: 'Sig', ByteRange: [0, 1, 2, 3] }));
    const sigField = doc.context.register(
      doc.context.obj({ FT: 'Sig', T: PDFString.of('Sig1'), V: sigVal }),
    );
    doc.catalog.set(
      PDFName.of('AcroForm'),
      doc.context.register(doc.context.obj({ Fields: [sigField] })),
    );
  }
  if (options.encrypted) {
    const enc = doc.context.register(
      doc.context.obj({
        Filter: 'Standard',
        V: 1,
        R: 2,
        O: PDFString.of('0123456789abcdef0123456789abcdef'),
        U: PDFString.of('0123456789abcdef0123456789abcdef'),
        P: -4,
      }),
    );
    doc.context.trailerInfo.Encrypt = enc;
  }
  const bytes = await doc.save();
  const ab = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(ab).set(bytes);
  return new File([ab], options.name, { type: 'application/pdf' });
}

describe('SignWorkbench component integration', () => {
  it('renders calm Stage 1 without redundant non-PKI hint line and fails cleanly on encrypted PDFs', async () => {
    const user = userEvent.setup();
    render(SignWorkbench);

    expect(screen.getByText('PDF')).toBeTruthy();
    expect(
      screen.queryByText(
        /visual ink signature for everyday forms — not a cryptographic pki\/eidas/i,
      ),
    ).toBeNull();

    const encryptedFile = await makePdfFile({ name: 'locked.pdf', encrypted: true });
    const fileInput = screen.getByLabelText('Choose PDF');
    await user.upload(fileInput, encryptedFile);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/password-protected or encrypted/i);
  });

  it('places non-PKI disclosure inside the inspector, hides single-page stepper, supports undo/redo, and resets cleanly', async () => {
    const user = userEvent.setup();
    render(SignWorkbench);

    const signedFile = await makePdfFile({ name: 'lease.pdf', pages: 1, signed: true });
    await user.upload(screen.getByLabelText('Choose PDF'), signedFile);

    await waitFor(() => {
      expect(screen.getByText(/lease\.pdf/i)).toBeTruthy();
    });

    // Existing /Sig invalidation warning is shown
    expect(
      screen.getByText(
        /this pdf contains an existing digital certificate signature — saving a visual signature will invalidate it/i,
      ),
    ).toBeTruthy();

    // Non-PKI disclosure lives inside the inspector (not as a Stage 2 top banner)
    const inspector = screen.getByRole('complementary', { name: /sign & export/i });
    const disclosures = screen.getAllByText(
      /visual ink signature for everyday forms — not a cryptographic pki\/eidas/i,
    );
    expect(disclosures).toHaveLength(1);
    expect(inspector.contains(disclosures[0] ?? null)).toBe(true);

    // Single-page PDF hides page-stepper buttons
    expect(screen.queryByRole('button', { name: /prev page/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /next page/i })).toBeNull();

    // Inspector segmented bars span full width (not compact inline-flex)
    const sigModeGroup = screen.getByRole('radiogroup', { name: 'Signature mode' });
    expect(sigModeGroup.className).toContain('w-full');
    const flattenGroup = screen.getByRole('radiogroup', { name: 'Flatten pages mode' });
    expect(flattenGroup.className).toContain('w-full');

    // Draw pad uses semantic bg-paper and primary action precedes secondary Clear button
    const drawPad = screen.getByRole('img', { name: 'Signature drawing pad' });
    expect(drawPad.className).toContain('bg-paper');
    const placeBtn = screen.getByRole('button', { name: 'Place signature' });
    const clearBtn = screen.getByRole('button', { name: 'Clear' });
    expect(
      placeBtn.compareDocumentPosition(clearBtn) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // Advanced disclosure toggles metadata switch
    await user.click(screen.getByRole('button', { name: /advanced/i }));
    expect(screen.getByRole('switch', { name: /strip pdf metadata/i })).toBeTruthy();

    // Switch to Date mode and place a date stamp
    await user.click(screen.getByRole('radio', { name: 'Date' }));
    await user.click(screen.getByRole('button', { name: 'Place date stamp' }));

    await waitFor(() => {
      expect(screen.getByText(/1 stamp\b/i)).toBeTruthy();
    });

    // Undo removes stamp, Redo restores it
    await user.click(screen.getByRole('button', { name: /undo/i }));
    await waitFor(() => {
      expect(screen.getByText(/0 stamps/i)).toBeTruthy();
    });

    await user.click(screen.getByRole('button', { name: /redo/i }));
    await waitFor(() => {
      expect(screen.getByText(/1 stamp\b/i)).toBeTruthy();
    });

    // No redundant Download last export button, and Reset returns cleanly to Stage 1
    expect(screen.queryByText(/download last export/i)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Wipe' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    await waitFor(() => {
      expect(screen.getByText('Drop a PDF to sign')).toBeTruthy();
    });
  });

  it('shows page stepper controls for multi-page PDFs', async () => {
    const user = userEvent.setup();
    render(SignWorkbench);

    const multiPageFile = await makePdfFile({ name: 'contract.pdf', pages: 2 });
    await user.upload(screen.getByLabelText('Choose PDF'), multiPageFile);

    await waitFor(() => {
      expect(screen.getByText(/contract\.pdf/i)).toBeTruthy();
    });

    expect(screen.getByRole('button', { name: /prev page/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /next page/i })).toBeTruthy();
    expect(screen.getByText(/page 1 of 2/i)).toBeTruthy();
  });
});
