import { BYTES_PER_MB, evaluateGuardrails, type DeviceProfile } from '@suite/core';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  PdfToMdError,
  type extractPdfPages as ExtractFn,
  type inspectPdfPageCount as InspectFn,
} from './pdf-to-md-engine.ts';
import type * as PdfToMdEngineModule from './pdf-to-md-engine.ts';

const inspectMock = vi.fn<typeof InspectFn>();
const extractMock = vi.fn<typeof ExtractFn>();

vi.mock('./pdf-to-md-engine.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof PdfToMdEngineModule>();
  return {
    ...actual,
    inspectPdfPageCount: (...args: Parameters<typeof InspectFn>): ReturnType<typeof InspectFn> =>
      inspectMock(...args),
    extractPdfPages: (...args: Parameters<typeof ExtractFn>): ReturnType<typeof ExtractFn> =>
      extractMock(...args),
  };
});

import PdfToMdWorkbench from './PdfToMdWorkbench.vue';
import { PDF_TO_MD_GUARDRAIL_POLICY } from './usePdfToMdWorkbench.ts';

describe('PdfToMdWorkbench', () => {
  beforeEach(() => {
    inspectMock.mockReset();
    extractMock.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it('stays in Stage 1 with an inline error when an encrypted or invalid PDF fails inspection', async () => {
    inspectMock.mockRejectedValueOnce(
      new PdfToMdError(
        'ENCRYPTED_PDF',
        'This PDF is password-protected or encrypted. Unlock it first before converting.',
      ),
    );

    render(PdfToMdWorkbench);
    const pdfFile = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'locked.pdf', {
      type: 'application/pdf',
    });
    await fireEvent.change(screen.getByLabelText('Choose PDF'), { target: { files: [pdfFile] } });

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toMatch(/password-protected|encrypted/i);
    });

    // Must remain in Stage 1 (dropzone still visible, NOT trapped in Stage 2)
    expect(screen.getByText('Drop a PDF to convert to Markdown')).toBeTruthy();
    expect(screen.queryByLabelText('Converted Markdown')).toBeNull();
  });

  it('keeps Preview synced with manual Markdown edits', async () => {
    const user = userEvent.setup();

    inspectMock.mockResolvedValueOnce(1);
    extractMock.mockResolvedValueOnce({
      totalPages: 1,
      isScannedOrEmpty: false,
      pages: [
        {
          pageNumber: 1,
          width: 612,
          height: 792,
          spans: [
            {
              str: 'Initial Heading',
              x: 72,
              y: 720,
              width: 140,
              height: 20,
              fontSize: 20,
              fontName: 'Helvetica-Bold',
              hasEOL: true,
            },
          ],
        },
      ],
    });

    render(PdfToMdWorkbench);
    const pdfFile = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'report.pdf', {
      type: 'application/pdf',
    });
    await fireEvent.change(screen.getByLabelText('Choose PDF'), { target: { files: [pdfFile] } });

    const editor = await screen.findByLabelText<HTMLTextAreaElement>('Converted Markdown');
    await waitFor(() => {
      expect(editor.value).toContain('Initial Heading');
    });

    await user.clear(editor);
    await user.type(editor, '# Custom Edited Title\n\nUpdated paragraph body.');

    await user.click(screen.getByRole('radio', { name: 'Preview' }));
    expect(screen.getByText('Custom Edited Title')).toBeTruthy();
    expect(screen.getByText('Updated paragraph body.')).toBeTruthy();

    // Native outline download link renders via ActionExportBar and clear button is labeled "Reset"
    expect(screen.getByRole('link', { name: 'Download report.md' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Wipe' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Reset' })).toBeTruthy();

    // Advanced options use InspectorDisclosure collapsed by default
    const advancedBtn = screen.getByRole('button', { name: /advanced/i });
    expect(advancedBtn.getAttribute('aria-expanded')).toBe('false');
    await user.click(advancedBtn);
    expect(advancedBtn.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('switch', { name: /yaml frontmatter/i })).toBeTruthy();
  });

  it('shows honest scanned PDF notice without duplicate Choose another PDF button and resets via Reset', async () => {
    const user = userEvent.setup();

    inspectMock.mockResolvedValueOnce(1);
    extractMock.mockResolvedValueOnce({
      totalPages: 1,
      isScannedOrEmpty: true,
      pages: [{ pageNumber: 1, width: 612, height: 792, spans: [] }],
    });

    render(PdfToMdWorkbench);
    const pdfFile = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'scan.pdf', {
      type: 'application/pdf',
    });
    await fireEvent.change(screen.getByLabelText('Choose PDF'), { target: { files: [pdfFile] } });

    await waitFor(() => {
      expect(screen.getByText(/no selectable text detected in this pdf/i)).toBeTruthy();
    });

    // Must not duplicate Reset with a "Choose another PDF" button
    expect(screen.queryByRole('button', { name: /choose another pdf/i })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(screen.getByLabelText('Choose PDF')).toBeTruthy();
  });

  it('shows a warning toast when keyboard Cmd/Ctrl+C clipboard copy fails', async () => {
    const origClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: vi.fn(async () => {
          throw new DOMException('Denied', 'NotAllowedError');
        }),
      },
    });

    try {
      inspectMock.mockResolvedValueOnce(1);
      extractMock.mockResolvedValueOnce({
        totalPages: 1,
        isScannedOrEmpty: false,
        pages: [
          {
            pageNumber: 1,
            width: 612,
            height: 792,
            spans: [
              {
                str: 'Copyable Heading',
                x: 72,
                y: 720,
                width: 140,
                height: 20,
                fontSize: 20,
                fontName: 'Helvetica-Bold',
                hasEOL: true,
              },
            ],
          },
        ],
      });

      render(PdfToMdWorkbench);
      const pdfFile = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'copy-fail.pdf', {
        type: 'application/pdf',
      });
      await fireEvent.change(screen.getByLabelText('Choose PDF'), {
        target: { files: [pdfFile] },
      });

      await screen.findByLabelText('Converted Markdown');

      await fireEvent.keyDown(window, { key: 'c', metaKey: true });

      const statusEl = await screen.findByRole('status');
      expect(statusEl.textContent).toMatch(/could not access clipboard/i);
      expect(statusEl.className).toContain('border-warning');
    } finally {
      if (origClipboard) {
        Object.defineProperty(navigator, 'clipboard', origClipboard);
      } else {
        Reflect.deleteProperty(navigator, 'clipboard');
      }
    }
  });
});

describe('PDF_TO_MD_GUARDRAIL_POLICY', () => {
  const mobile: DeviceProfile = { isMobile: true, isIosSafari: true };
  const desktop: DeviceProfile = { isMobile: false, isIosSafari: false };
  const noFatalFlags = {
    exceedsIosCanvasLimit: false,
    shouldClampCanvasEdge: false,
    clampMaxEdgePx: null,
    useArmoredTextBlock: false,
    exceedsLosslessBypassLimit: false,
  };

  it('evaluates exact mobile and desktop PDF size and page-count thresholds with no fatal flags', () => {
    const mobileAtLimit = evaluateGuardrails(PDF_TO_MD_GUARDRAIL_POLICY, {
      device: mobile,
      totalBytes: 25 * BYTES_PER_MB,
      pageCount: 60,
    });
    expect(mobileAtLimit.hasSoftWarning).toBe(false);
    expect(mobileAtLimit.softWarnings).toEqual([]);
    expect(mobileAtLimit.fatalFlags).toEqual(noFatalFlags);
    expect(mobileAtLimit.canProceedWithOverride).toBe(true);

    const mobileOver = evaluateGuardrails(PDF_TO_MD_GUARDRAIL_POLICY, {
      device: mobile,
      totalBytes: 25 * BYTES_PER_MB + 1,
      pageCount: 61,
    });
    expect(mobileOver.softWarnings).toEqual([
      {
        code: 'PDF_SIZE',
        message: 'Large PDF input (> 25 MB) may be slow or exhaust memory on this device.',
      },
      {
        code: 'PDF_PAGES',
        message: 'Document has over 60 pages; processing runs sequentially to protect memory.',
      },
    ]);
    expect(mobileOver.fatalFlags).toEqual(noFatalFlags);
    expect(mobileOver.canProceedWithOverride).toBe(true);

    const desktopAtLimit = evaluateGuardrails(PDF_TO_MD_GUARDRAIL_POLICY, {
      device: desktop,
      totalBytes: 100 * BYTES_PER_MB,
      pageCount: 250,
    });
    expect(desktopAtLimit.hasSoftWarning).toBe(false);

    const desktopOver = evaluateGuardrails(PDF_TO_MD_GUARDRAIL_POLICY, {
      device: desktop,
      totalBytes: 100 * BYTES_PER_MB + 1,
      pageCount: 251,
    });
    expect(desktopOver.softWarnings).toEqual([
      {
        code: 'PDF_SIZE',
        message: 'Large PDF input (> 100 MB) may be slow or exhaust memory on this device.',
      },
      {
        code: 'PDF_PAGES',
        message: 'Document has over 250 pages; processing runs sequentially to protect memory.',
      },
    ]);
    expect(desktopOver.fatalFlags).toEqual(noFatalFlags);
    expect(desktopOver.canProceedWithOverride).toBe(true);
  });
});
