import { BYTES_PER_MB } from '@suite/core';
import type * as CoreNs from '@suite/core';
import type * as PdfEngineNs from '@suite/engine-pdf';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';

vi.mock('@suite/core', async () => {
  const actual = await vi.importActual<typeof CoreNs>('@suite/core');
  return {
    ...actual,
    loadHtmlImage: vi.fn(async () => {
      const img = document.createElement('img');
      Object.defineProperty(img, 'naturalWidth', { value: 600, configurable: true });
      Object.defineProperty(img, 'naturalHeight', { value: 800, configurable: true });
      return img;
    }),
  };
});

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

import FillWorkbench from './FillWorkbench.vue';
import { useFillWorkbench } from './useFillWorkbench.ts';
import { defineComponent } from 'vue';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function makeFormPdfFile(options: {
  readonly name: string;
  readonly pages?: number;
  readonly withFields?: boolean;
  readonly signed?: boolean;
  readonly xfaOnly?: boolean;
  readonly encrypted?: boolean;
  readonly reportedBytes?: number;
}): Promise<File> {
  const engine = await import('@suite/engine-pdf');
  const { PDFDocument, PDFName, PDFString } = await engine.loadPdfLib();
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 800]);
  const totalPages = options.pages ?? 1;
  for (let i = 1; i < totalPages; i += 1) {
    doc.addPage([600, 800]);
  }

  if (options.withFields) {
    const form = doc.getForm();
    const textField = form.createTextField('applicant_name');
    textField.addToPage(page, { x: 40, y: 680, width: 220, height: 28 });

    const notesField = form.createTextField('notes');
    notesField.enableMultiline();
    notesField.addToPage(page, { x: 40, y: 460, width: 220, height: 60 });

    const agreeBox = form.createCheckBox('agree_terms');
    agreeBox.addToPage(page, { x: 40, y: 620, width: 18, height: 18 });

    const stateSelect = form.createDropdown('state_code');
    stateSelect.addOptions(['CA', 'NY']);
    stateSelect.addToPage(page, { x: 40, y: 560, width: 120, height: 24 });
  }

  if (options.signed) {
    const sigVal = doc.context.register(doc.context.obj({ Type: 'Sig', ByteRange: [0, 1, 2, 3] }));
    doc.context.register(doc.context.obj({ FT: 'Sig', T: PDFString.of('CertSig1'), V: sigVal }));
  }

  if (options.xfaOnly) {
    const xfaStream = doc.context.flateStream('<xdp:xdp></xdp:xdp>');
    doc.catalog.set(
      PDFName.of('AcroForm'),
      doc.context.register(doc.context.obj({ Fields: [], XFA: doc.context.register(xfaStream) })),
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

function mockCanvasRect(canvas: HTMLElement): void {
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 600,
    bottom: 800,
    width: 600,
    height: 800,
    toJSON: () => ({}),
  });
}

describe('FillWorkbench component integration', () => {
  it('renders Stage 1 intake with uppercase PDF format cue and reports encrypted PDFs cleanly', async () => {
    const user = userEvent.setup();
    render(FillWorkbench);

    expect(screen.getByText('Drop a PDF form to fill')).toBeTruthy();
    expect(screen.getByText('PDF')).toBeTruthy();
    expect(screen.queryByText('.pdf')).toBeNull();
    expect(screen.getByText(/stays on your device/i)).toBeTruthy();

    const encrypted = await makeFormPdfFile({ name: 'secret.pdf', encrypted: true });
    await user.upload(screen.getByLabelText('Choose PDF'), encrypted);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/password-protected or encrypted/i);
  });

  it('reports XFA-only dynamic forms honestly and exposes 4 grouped canvas modes without duplicate inspector quick-place buttons', async () => {
    const user = userEvent.setup();
    render(FillWorkbench);

    const xfaFile = await makeFormPdfFile({ name: 'visa-xfa.pdf', xfaOnly: true });
    await user.upload(screen.getByLabelText('Choose PDF'), xfaFile);

    await waitFor(() => {
      expect(screen.getByText(/dynamic xfa-only form detected/i)).toBeTruthy();
    });

    // Grouped 4-mode canvas toolbar: Select | Text | Mark | Sign
    const modeGroup = screen.getByRole('radiogroup', { name: 'Placement tool mode' });
    const modeRadios = within(modeGroup).getAllByRole('radio');
    expect(modeRadios.map((el) => el.textContent.trim())).toEqual([
      'Select',
      'Text',
      'Mark',
      'Sign',
    ]);

    // Mark sub-tools are hidden until Mark is active
    expect(screen.queryByRole('group', { name: 'Mark type' })).toBeNull();
    await user.click(within(modeGroup).getByRole('radio', { name: 'Mark' }));
    const markSubGroup = screen.getByRole('group', { name: 'Mark type' });
    expect(within(markSubGroup).getByRole('button', { name: /✓/ })).toBeTruthy();
    expect(within(markSubGroup).getByRole('button', { name: /✗/ })).toBeTruthy();
    expect(within(markSubGroup).getByRole('button', { name: /•/ })).toBeTruthy();
    expect(within(markSubGroup).getByRole('button', { name: 'Date' })).toBeTruthy();

    // No duplicate quick-place buttons in inspector
    const inspector = screen.getByRole('complementary', { name: /form & annotations/i });
    expect(within(inspector).queryByRole('button', { name: /\+ text box/i })).toBeNull();
    expect(within(inspector).queryByRole('button', { name: /\+ today's date/i })).toBeNull();
    expect(within(inspector).queryByRole('button', { name: /✓ check/i })).toBeNull();
    expect(within(inspector).queryByRole('button', { name: /✗ cross/i })).toBeNull();
    expect(within(inspector).queryByRole('button', { name: /• bullet/i })).toBeNull();
  });

  it('edits AcroForm fields, warns on /Sig, places & undoes annotations via grouped toolbar, and clears values on Reset', async () => {
    const user = userEvent.setup();
    render(FillWorkbench);

    const formFile = await makeFormPdfFile({
      name: 'w9.pdf',
      withFields: true,
      signed: true,
    });
    await user.upload(screen.getByLabelText('Choose PDF'), formFile);

    const pageCanvas = await screen.findByRole('img', { name: /pdf page 1 form canvas/i });
    expect(pageCanvas.className).toContain('bg-paper');
    mockCanvasRect(pageCanvas);

    // Header has Undo/Redo shortcut badges
    const undoBtn = screen.getByRole('button', { name: /undo/i });
    const redoBtn = screen.getByRole('button', { name: /redo/i });
    expect(undoBtn.textContent).toContain('⌘Z');
    expect(redoBtn.textContent).toContain('⇧⌘Z');

    // Existing /Sig warning displayed
    expect(screen.getByText(/existing digital signature detected/i)).toBeTruthy();

    // Inspector segmented bar is full-width (no compact inline-flex)
    const sectionGroup = screen.getByRole('radiogroup', { name: 'Form inspector sections' });
    expect(sectionGroup.className).toContain('w-full');

    // Edit AcroForm single-line, multiline (SuiteTextarea), checkbox, and dropdown
    const nameInput = screen.getByLabelText<HTMLInputElement>('applicant_name');
    await user.type(nameInput, 'Samira Patel');
    expect(nameInput.value).toBe('Samira Patel');

    const notesInput = screen.getByLabelText<HTMLTextAreaElement>('notes');
    expect(notesInput.className).toContain('text-sm');
    await user.type(notesInput, 'Line 1');
    expect(notesInput.value).toBe('Line 1');

    const agreeSwitch = screen.getByRole('switch', { name: 'agree_terms' });
    await user.click(agreeSwitch);
    expect(agreeSwitch.getAttribute('aria-checked')).toBe('true');

    const stateSelect = screen.getByLabelText<HTMLSelectElement>('state_code');
    await user.selectOptions(stateSelect, 'NY');
    expect(stateSelect.value).toBe('NY');

    // Place a flat text box via Text toolbar mode + canvas click
    const modeGroup = screen.getByRole('radiogroup', { name: 'Placement tool mode' });
    await user.click(within(modeGroup).getByRole('radio', { name: 'Text' }));
    await fireEvent.pointerDown(pageCanvas, { clientX: 300, clientY: 200, pointerId: 1 });

    const annotationText = await screen.findByLabelText<HTMLTextAreaElement>('Annotation text');
    expect(annotationText.className).toContain('text-sm');
    await user.type(annotationText, 'Flat Note');

    // Place a checkmark via Mark toolbar mode -> ✓ sub-tool + canvas click
    await user.click(within(modeGroup).getByRole('radio', { name: 'Mark' }));
    await fireEvent.pointerDown(pageCanvas, { clientX: 360, clientY: 320, pointerId: 1 });

    await waitFor(() => {
      expect(screen.getByText(/2 stamps/i)).toBeTruthy();
    });

    // Undo / Redo works on annotations
    await user.click(undoBtn);
    await waitFor(() => {
      expect(screen.getByText(/1 stamp\b/i)).toBeTruthy();
    });
    await user.click(redoBtn);
    await waitFor(() => {
      expect(screen.getByText(/2 stamps/i)).toBeTruthy();
    });

    // Sign tab aligns visually with /sign (bg-paper canvas, full-width segmented bars, Place before Clear)
    await user.click(within(sectionGroup).getByRole('radio', { name: 'Sign' }));
    const drawPad = screen.getByRole('img', { name: 'Signature drawing pad' });
    expect(drawPad.className).toContain('bg-paper');
    const placeSigBtn = screen.getByRole('button', { name: 'Place signature' });
    const clearSigBtn = screen.getByRole('button', { name: 'Clear' });
    expect(
      placeSigBtn.compareDocumentPosition(clearSigBtn) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // Advanced disclosure toggles form flattening switch
    await user.click(screen.getByRole('button', { name: /advanced/i }));
    expect(screen.getByRole('switch', { name: /flatten form fields/i })).toBeTruthy();

    // No redundant Download last export button, and Reset clears everything back to Stage 1
    expect(screen.queryByText(/download last export/i)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Wipe' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    await waitFor(() => {
      expect(screen.getByText('Drop a PDF form to fill')).toBeTruthy();
    });

    // Re-uploading the blank form confirms zero leaked values from previous session
    await user.upload(screen.getByLabelText('Choose PDF'), formFile);
    await waitFor(() => {
      expect(screen.getByLabelText('applicant_name')).toBeTruthy();
    });
    expect(screen.getByLabelText<HTMLInputElement>('applicant_name').value).toBe('');
    expect(screen.getByRole('switch', { name: 'agree_terms' }).getAttribute('aria-checked')).toBe(
      'false',
    );
    expect(screen.getByLabelText<HTMLSelectElement>('state_code').value).toBe('');
  });

  it('restores original pre-drag rect on Undo after dragging or resizing an annotation', async () => {
    const holder: { wb: ReturnType<typeof useFillWorkbench> | null } = { wb: null };
    const Host = defineComponent({
      setup() {
        holder.wb = useFillWorkbench();
        return () => null;
      },
    });
    render(Host);
    const activeWb = holder.wb;
    if (!activeWb) {
      throw new Error('Expected workbench composable instance');
    }

    activeWb.setToolMode('text');
    activeWb.handleCanvasPlaceAtPoint({ x: 0.35, y: 0.35 });
    const ann = activeWb.annotations.value[0];
    if (!ann) {
      throw new Error('Expected added text annotation');
    }
    const originalRect = { ...ann.rect };

    // Simulate live drag preview frames followed by commit
    const midRect = { ...originalRect, x: originalRect.x + 0.05, y: originalRect.y + 0.03 };
    const finalRect = { ...originalRect, x: originalRect.x + 0.12, y: originalRect.y + 0.08 };
    activeWb.handlePreviewRect({ annotationId: ann.id, rect: midRect });
    activeWb.handlePreviewRect({ annotationId: ann.id, rect: finalRect });
    activeWb.handleCommitRect({ annotationId: ann.id, rect: finalRect });

    expect(activeWb.annotations.value[0]?.rect).toEqual(finalRect);

    // Undo must restore the pre-drag originalRect, NOT finalRect
    activeWb.undo();
    expect(activeWb.annotations.value[0]?.rect).toEqual(originalRect);
  });

  it('enforces STANDARD_PDF_GUARDRAIL_POLICY mobile (>25 MB / >40 pages) and desktop (>100 MB / >150 pages) thresholds', async () => {
    const user = userEvent.setup();

    // Mobile: at threshold (25 MB, 40 pages) => no warning
    const restoreMobileOk = setViewportWidth(390);
    try {
      render(FillWorkbench);
      const mobileOkFile = await makeFormPdfFile({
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
      render(FillWorkbench);
      const mobileOverFile = await makeFormPdfFile({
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
      render(FillWorkbench);
      const desktopOkFile = await makeFormPdfFile({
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
      render(FillWorkbench);
      const desktopOverFile = await makeFormPdfFile({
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
});
