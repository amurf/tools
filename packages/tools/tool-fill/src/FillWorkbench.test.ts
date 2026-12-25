import type * as PdfEngineNs from '@suite/engine-pdf';
import { cleanup, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';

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
});

async function makeFormPdfFile(options: {
  readonly name: string;
  readonly withFields?: boolean;
  readonly signed?: boolean;
  readonly xfaOnly?: boolean;
  readonly encrypted?: boolean;
}): Promise<File> {
  const engine = await import('@suite/engine-pdf');
  const { PDFDocument, PDFName, PDFString } = await engine.loadPdfLib();
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 800]);

  if (options.withFields) {
    const form = doc.getForm();
    const textField = form.createTextField('applicant_name');
    textField.addToPage(page, { x: 40, y: 680, width: 220, height: 28 });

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
  return new File([ab], options.name, { type: 'application/pdf' });
}

describe('FillWorkbench component integration', () => {
  it('renders Stage 1 intake and reports encrypted PDFs cleanly', async () => {
    const user = userEvent.setup();
    render(FillWorkbench);

    expect(screen.getByText('Drop a PDF form to fill')).toBeTruthy();
    expect(screen.getByText(/stays on your device/i)).toBeTruthy();

    const encrypted = await makeFormPdfFile({ name: 'secret.pdf', encrypted: true });
    await user.upload(screen.getByLabelText('Choose PDF'), encrypted);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/password-protected or encrypted/i);
  });

  it('reports XFA-only dynamic forms honestly while allowing flat overlay', async () => {
    const user = userEvent.setup();
    render(FillWorkbench);

    const xfaFile = await makeFormPdfFile({ name: 'visa-xfa.pdf', xfaOnly: true });
    await user.upload(screen.getByLabelText('Choose PDF'), xfaFile);

    await waitFor(() => {
      expect(screen.getByText(/dynamic xfa-only form detected/i)).toBeTruthy();
    });
    expect(screen.getByRole('button', { name: /\+ text box/i })).toBeTruthy();
  });

  it('edits AcroForm fields, warns on /Sig, adds & undoes flat annotations, and clears values on Wipe', async () => {
    const user = userEvent.setup();
    render(FillWorkbench);

    const formFile = await makeFormPdfFile({
      name: 'w9.pdf',
      withFields: true,
      signed: true,
    });
    await user.upload(screen.getByLabelText('Choose PDF'), formFile);

    await waitFor(() => {
      expect(screen.getByText(/w9\.pdf/i)).toBeTruthy();
    });

    // Existing /Sig warning displayed
    expect(screen.getByText(/existing digital signature detected/i)).toBeTruthy();

    // Edit AcroForm text field, checkbox, and dropdown
    const nameInput = screen.getByLabelText<HTMLInputElement>('applicant_name');
    await user.type(nameInput, 'Samira Patel');
    expect(nameInput.value).toBe('Samira Patel');

    const agreeSwitch = screen.getByRole('switch', { name: 'agree_terms' });
    await user.click(agreeSwitch);
    expect(agreeSwitch.getAttribute('aria-checked')).toBe('true');

    const stateSelect = screen.getByLabelText<HTMLSelectElement>('state_code');
    await user.selectOptions(stateSelect, 'NY');
    expect(stateSelect.value).toBe('NY');

    // Switch to Annotate tab, place a flat text box and checkmark
    await user.click(screen.getByRole('radio', { name: 'Annotate' }));
    await user.click(screen.getByRole('button', { name: /\+ text box/i }));
    await user.type(screen.getByLabelText('Annotation text'), 'Flat Note');
    await user.click(screen.getByRole('button', { name: /✓ check/i }));

    await waitFor(() => {
      expect(screen.getByText(/2 stamps/i)).toBeTruthy();
    });

    // Undo / Redo works on annotations
    await user.click(screen.getByRole('button', { name: /undo/i }));
    await waitFor(() => {
      expect(screen.getByText(/1 stamp\b/i)).toBeTruthy();
    });
    await user.click(screen.getByRole('button', { name: /redo/i }));
    await waitFor(() => {
      expect(screen.getByText(/2 stamps/i)).toBeTruthy();
    });

    // Wipe returns cleanly to Stage 1 and clears all entered form values
    await user.click(screen.getByRole('button', { name: 'Wipe' }));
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

    activeWb.handleQuickAddText();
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
});
