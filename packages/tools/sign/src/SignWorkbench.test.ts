import { BYTES_PER_MB } from '@tools/core';
import type * as PdfEngineNs from '@tools/engine-pdf';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';

// Stub renderSinglePdfPagePreview so happy-dom doesn't spawn a real pdfjs Web Worker
vi.mock('@tools/engine-pdf', async () => {
  const actual = await vi.importActual<typeof PdfEngineNs>('@tools/engine-pdf');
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
  vi.restoreAllMocks();
});

async function makePdfFile(options: {
  readonly name: string;
  readonly pages?: number;
  readonly signed?: boolean;
  readonly encrypted?: boolean;
  readonly reportedBytes?: number;
}): Promise<File> {
  const engine = await import('@tools/engine-pdf');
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
  const file = new File([ab], options.name, { type: 'application/pdf' });
  if (options.reportedBytes !== undefined) {
    Object.defineProperty(file, 'size', { value: options.reportedBytes, configurable: true });
  }
  return file;
}

function setViewportWidth(width: number): () => void {
  const prev = Object.getOwnPropertyDescriptor(window, 'innerWidth');
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
  return () => {
    if (prev) {
      Object.defineProperty(window, 'innerWidth', prev);
    } else {
      Reflect.deleteProperty(window, 'innerWidth');
    }
  };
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

    // Corrupt PDF load failure on Stage 1 surfaces DiagnosticsBanner with scrubbed debug actions
    const corruptFile = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00])], 'broken.pdf', {
      type: 'application/pdf',
    });
    await user.upload(fileInput, corruptFile);
    expect(await screen.findByRole('button', { name: /copy debug info/i })).toBeTruthy();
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

  it('enforces STANDARD_PDF_GUARDRAIL_POLICY mobile (>25 MB / >40 pages) and desktop (>100 MB / >150 pages) thresholds', async () => {
    const user = userEvent.setup();

    // Mobile: at threshold (25 MB, 40 pages) => no warning
    const restoreMobileOk = setViewportWidth(390);
    try {
      render(SignWorkbench);
      const mobileOkFile = await makePdfFile({
        name: 'mobile-ok.pdf',
        pages: 40,
        reportedBytes: 25 * BYTES_PER_MB,
      });
      await user.upload(screen.getByLabelText('Choose PDF'), mobileOkFile);
      await waitFor(() => {
        expect(screen.getByText(/mobile-ok\.pdf/i)).toBeTruthy();
      });
      expect(screen.queryByText('Large local input')).toBeNull();
      expect(
        screen.getByRole<HTMLButtonElement>('button', { name: /export flattened pdf/i }).disabled,
      ).toBe(false);
    } finally {
      cleanup();
      restoreMobileOk();
    }

    // Mobile: over threshold (26 MB, 41 pages) => warns and blocks until override
    const restoreMobileOver = setViewportWidth(390);
    try {
      render(SignWorkbench);
      const mobileOverFile = await makePdfFile({
        name: 'mobile-large.pdf',
        pages: 41,
        reportedBytes: 26 * BYTES_PER_MB,
      });
      await user.upload(screen.getByLabelText('Choose PDF'), mobileOverFile);
      await waitFor(() => {
        expect(screen.getByText(/mobile-large\.pdf/i)).toBeTruthy();
      });
      expect(
        screen.getByText('Large PDF input (> 25 MB) may be slow or exhaust memory on this device.'),
      ).toBeTruthy();
      expect(
        screen.getByText(
          'Document has over 40 pages; processing runs sequentially to protect memory.',
        ),
      ).toBeTruthy();
      const exportBtn = screen.getByRole<HTMLButtonElement>('button', {
        name: /export flattened pdf/i,
      });
      expect(exportBtn.disabled).toBe(true);
      await user.click(screen.getByRole('button', { name: 'Continue anyway' }));
      expect(exportBtn.disabled).toBe(false);
    } finally {
      cleanup();
      restoreMobileOver();
    }

    // Desktop: at threshold (100 MB, 150 pages) => no warning
    const restoreDesktopOk = setViewportWidth(1280);
    try {
      render(SignWorkbench);
      const desktopOkFile = await makePdfFile({
        name: 'desktop-ok.pdf',
        pages: 150,
        reportedBytes: 100 * BYTES_PER_MB,
      });
      await user.upload(screen.getByLabelText('Choose PDF'), desktopOkFile);
      await waitFor(() => {
        expect(screen.getByText(/desktop-ok\.pdf/i)).toBeTruthy();
      });
      expect(screen.queryByText('Large local input')).toBeNull();
      expect(
        screen.getByRole<HTMLButtonElement>('button', { name: /export flattened pdf/i }).disabled,
      ).toBe(false);
    } finally {
      cleanup();
      restoreDesktopOk();
    }

    // Desktop: over threshold (101 MB, 151 pages) => warns and blocks until override
    const restoreDesktopOver = setViewportWidth(1280);
    try {
      render(SignWorkbench);
      const desktopOverFile = await makePdfFile({
        name: 'desktop-large.pdf',
        pages: 151,
        reportedBytes: 101 * BYTES_PER_MB,
      });
      await user.upload(screen.getByLabelText('Choose PDF'), desktopOverFile);
      await waitFor(() => {
        expect(screen.getByText(/desktop-large\.pdf/i)).toBeTruthy();
      });
      expect(
        screen.getByText(
          'Large PDF input (> 100 MB) may be slow or exhaust memory on this device.',
        ),
      ).toBeTruthy();
      expect(
        screen.getByText(
          'Document has over 150 pages; processing runs sequentially to protect memory.',
        ),
      ).toBeTruthy();
      const exportBtn = screen.getByRole<HTMLButtonElement>('button', {
        name: /export flattened pdf/i,
      });
      expect(exportBtn.disabled).toBe(true);
      await user.click(screen.getByRole('button', { name: 'Continue anyway' }));
      expect(exportBtn.disabled).toBe(false);
    } finally {
      cleanup();
      restoreDesktopOver();
    }
  });

  it('preserves in-progress drawn strokes and typed signature name across upload and date mode switches', async () => {
    const user = userEvent.setup();
    render(SignWorkbench);

    const file = await makePdfFile({ name: 'nda.pdf', pages: 1 });
    await user.upload(screen.getByLabelText('Choose PDF'), file);
    await waitFor(() => {
      expect(screen.getByText(/nda\.pdf/i)).toBeTruthy();
    });

    // Draw a stroke on the signature pad
    const drawPad = screen.getByRole('img', { name: 'Signature drawing pad' });
    vi.spyOn(drawPad, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 460,
      bottom: 190,
      width: 460,
      height: 190,
      toJSON: () => ({}),
    });

    const placeDrawnBtn = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Place signature',
    });
    const clearBtn = screen.getByRole<HTMLButtonElement>('button', { name: 'Clear' });
    expect(placeDrawnBtn.disabled).toBe(true);
    expect(clearBtn.disabled).toBe(true);

    await fireEvent.pointerDown(drawPad, { clientX: 40, clientY: 60, pointerId: 1 });
    await fireEvent.pointerMove(drawPad, { clientX: 180, clientY: 110, pointerId: 1 });
    await fireEvent.pointerUp(drawPad, { clientX: 180, clientY: 110, pointerId: 1 });

    expect(placeDrawnBtn.disabled).toBe(false);
    expect(clearBtn.disabled).toBe(false);

    // Switch to Type mode and enter a name
    await user.click(screen.getByRole('radio', { name: 'Type' }));
    const nameInput = screen.getByLabelText<HTMLInputElement>('Full name or initials');
    await user.type(nameInput, 'Alex Rivera');
    expect(nameInput.value).toBe('Alex Rivera');

    // Switch through Image (upload) and Date modes where SignaturePad unmounts
    await user.click(screen.getByRole('radio', { name: 'Image' }));
    expect(screen.queryByRole('img', { name: 'Signature drawing pad' })).toBeNull();
    expect(screen.queryByLabelText('Full name or initials')).toBeNull();

    await user.click(screen.getByRole('radio', { name: 'Date' }));
    expect(screen.getByRole('button', { name: 'Place date stamp' })).toBeTruthy();

    // Switch back to Draw: strokes must be preserved
    await user.click(screen.getByRole('radio', { name: 'Draw' }));
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Place signature' }).disabled,
    ).toBe(false);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Clear' }).disabled).toBe(false);

    // Switch back to Type: typed name must be preserved
    await user.click(screen.getByRole('radio', { name: 'Type' }));
    expect(screen.getByLabelText<HTMLInputElement>('Full name or initials').value).toBe(
      'Alex Rivera',
    );
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Place typed signature' }).disabled,
    ).toBe(false);

    // Clear removes stored strokes
    await user.click(screen.getByRole('radio', { name: 'Draw' }));
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Place signature' }).disabled,
    ).toBe(true);
  });
});
