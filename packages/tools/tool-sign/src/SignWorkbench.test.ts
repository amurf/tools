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
  readonly signed?: boolean;
  readonly encrypted?: boolean;
}): Promise<File> {
  const engine = await import('@suite/engine-pdf');
  const { PDFDocument, PDFName, PDFString } = await engine.loadPdfLib();
  const doc = await PDFDocument.create();
  doc.addPage([600, 800]);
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
  it('shows non-PKI disclosure on Stage 1 and fails cleanly on encrypted PDFs', async () => {
    const user = userEvent.setup();
    render(SignWorkbench);

    expect(
      screen.getByText(/visual ink signature for everyday forms — not a cryptographic pki\/eidas/i),
    ).toBeTruthy();

    const encryptedFile = await makePdfFile({ name: 'locked.pdf', encrypted: true });
    const fileInput = screen.getByLabelText('Choose PDF');
    await user.upload(fileInput, encryptedFile);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/password-protected or encrypted/i);
  });

  it('warns on existing /Sig signatures, places and undoes date stamps, and wipes session cleanly', async () => {
    const user = userEvent.setup();
    render(SignWorkbench);

    const signedFile = await makePdfFile({ name: 'lease.pdf', signed: true });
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

    // Non-PKI disclosure remains visible in Stage 2
    expect(
      screen.getByText(/visual ink signature for everyday forms — not a cryptographic pki\/eidas/i),
    ).toBeTruthy();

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

    // Wipe returns cleanly to Stage 1
    await user.click(screen.getByRole('button', { name: 'Wipe' }));
    await waitFor(() => {
      expect(screen.getByText('Drop a PDF to sign')).toBeTruthy();
    });
  });
});
