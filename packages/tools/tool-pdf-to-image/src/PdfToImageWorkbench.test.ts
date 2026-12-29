import { BYTES_PER_MB, evaluateGuardrails, type DeviceProfile } from '@suite/core';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  PdfToImageError,
  type exportPdfPagesToImages as ExportFn,
  type inspectPdfAndRenderThumbnails as InspectFn,
  type renderSinglePagePreview as PreviewFn,
} from './pdf-to-image-engine.ts';
import type * as PdfToImageEngineModule from './pdf-to-image-engine.ts';

const inspectMock = vi.fn<typeof InspectFn>();
const exportMock = vi.fn<typeof ExportFn>();
const previewMock = vi.fn<typeof PreviewFn>();

vi.mock('./pdf-to-image-engine.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof PdfToImageEngineModule>();
  return {
    ...actual,
    inspectPdfAndRenderThumbnails: (
      ...args: Parameters<typeof InspectFn>
    ): ReturnType<typeof InspectFn> => inspectMock(...args),
    exportPdfPagesToImages: (...args: Parameters<typeof ExportFn>): ReturnType<typeof ExportFn> =>
      exportMock(...args),
    renderSinglePagePreview: (
      ...args: Parameters<typeof PreviewFn>
    ): ReturnType<typeof PreviewFn> => previewMock(...args),
  };
});

import PdfToImageWorkbench from './PdfToImageWorkbench.vue';
import { PDF_TO_IMAGE_GUARDRAIL_POLICY } from './usePdfToImageWorkbench.ts';

describe('PdfToImageWorkbench', () => {
  beforeEach(() => {
    inspectMock.mockReset();
    exportMock.mockReset();
    previewMock.mockReset();
    previewMock.mockResolvedValue(new Blob(['preview'], { type: 'image/png' }));
  });

  afterEach(() => {
    cleanup();
  });

  it('shows inline explanation when an encrypted PDF is dropped in Stage 1', async () => {
    inspectMock.mockRejectedValueOnce(
      new PdfToImageError(
        'ENCRYPTED_PDF',
        'This PDF is password-protected or encrypted. Unlock it first before converting pages to images.',
      ),
    );

    render(PdfToImageWorkbench);
    expect(screen.getByRole('heading', { level: 1, name: 'PDF to Image' })).toBeTruthy();

    const fileInput = screen.getByLabelText('Choose PDF');
    const encryptedFile = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'locked.pdf', {
      type: 'application/pdf',
    });
    await fireEvent.change(fileInput, { target: { files: [encryptedFile] } });

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('password-protected');
    });
  });

  it('supports collapsed Advanced disclosure, full-width segmented bars, range selection, strict 1-click export, and Reset', async () => {
    const user = userEvent.setup();

    inspectMock.mockImplementationOnce(
      async (
        _bytes: Uint8Array,
        callbacks: {
          onMeta: (
            pages: readonly {
              pageNumber: number;
              widthPt: number;
              heightPt: number;
              rotation: 0;
            }[],
          ) => void;
          onThumbnail: (pageNumber: number, blob: Blob) => void;
        },
      ) => {
        const metas = [
          { pageNumber: 1, widthPt: 612, heightPt: 792, rotation: 0 as const },
          { pageNumber: 2, widthPt: 612, heightPt: 792, rotation: 0 as const },
          { pageNumber: 3, widthPt: 612, heightPt: 792, rotation: 0 as const },
        ];
        callbacks.onMeta(metas);
        for (const meta of metas) {
          callbacks.onThumbnail(meta.pageNumber, new Blob(['thumb'], { type: 'image/jpeg' }));
        }
        return metas;
      },
    );

    exportMock.mockResolvedValueOnce({
      kind: 'zip',
      blob: new Blob([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], { type: 'application/zip' }),
      bytes: new Uint8Array([0x50, 0x4b, 0x03, 0x04]),
      filename: 'payslip-pages.zip',
      mime: 'application/zip',
      pageCount: 2,
      filenames: ['payslip-page-01.jpg', 'payslip-page-03.jpg'],
      wasClampedAny: false,
    });

    render(PdfToImageWorkbench);
    const fileInput = screen.getByLabelText('Choose PDF');
    const pdfFile = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'payslip.pdf', {
      type: 'application/pdf',
    });
    await fireEvent.change(fileInput, { target: { files: [pdfFile] } });

    await waitFor(() => {
      expect(screen.getByText(/3 pages ·/i)).toBeTruthy();
    });

    // Inspector uses sentence-case title and full-width equal-column segmented bars
    expect(screen.getByRole('complementary', { name: 'Output options' })).toBeTruthy();
    const formatGroup = screen.getByRole('radiogroup', { name: 'Output image format' });
    const dpiGroup = screen.getByRole('radiogroup', { name: 'Resolution preset' });
    expect(formatGroup.className).toContain('w-full');
    expect(formatGroup.className).not.toContain('inline-flex');
    expect(dpiGroup.className).toContain('w-full');
    expect(dpiGroup.className).not.toContain('inline-flex');

    // Default 150 DPI shows 1275 × 1650 px
    expect(screen.getAllByText(/1275 × 1650/i).length).toBeGreaterThan(0);

    // Secondary options (Transparent background & Page range) are collapsed under Advanced by default
    const advancedBtn = screen.getByRole('button', { name: /advanced/i });
    expect(advancedBtn.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('switch', { name: /Transparent background/i })).toBeNull();
    expect(screen.queryByLabelText('Page range')).toBeNull();

    // Expand Advanced to access Transparent background and Page range
    await user.click(advancedBtn);
    expect(advancedBtn.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('switch', { name: /Transparent background/i })).toBeTruthy();
    const applyBtn = screen.getByRole('button', { name: 'Apply' });
    expect(applyBtn.className).toContain('min-h-11');

    // Switch DPI to 300 DPI -> updates live estimated pixel dimensions to 2550 × 3300 px
    await user.click(screen.getByRole('radio', { name: /300 DPI/i }));
    expect(screen.getAllByText(/2550 × 3300/i).length).toBeGreaterThan(0);

    // Switch format to JPEG -> shows quality slider and hides Transparent background switch
    await user.click(screen.getByRole('radio', { name: 'JPEG' }));
    expect(screen.getByLabelText(/Quality/i)).toBeTruthy();
    expect(screen.queryByRole('switch', { name: /Transparent background/i })).toBeNull();

    // Enter page range "1, 3" and apply
    const rangeInput = screen.getByLabelText('Page range');
    await user.clear(rangeInput);
    await user.type(rangeInput, '1, 3{Enter}');
    expect(screen.getByRole('button', { name: /Export ZIP \(2 pages\)/i })).toBeTruthy();

    // Trigger batch ZIP export -> strict 1-click export with NO redundant "Download last export"
    await user.click(screen.getByRole('button', { name: /Export ZIP \(2 pages\)/i }));
    await waitFor(() => {
      expect(exportMock).toHaveBeenCalledTimes(1);
    });
    expect(exportMock.mock.calls[0]?.[3]).toEqual([1, 3]);
    expect(exportMock.mock.calls[0]?.[4]).toMatchObject({
      format: 'jpeg',
      dpi: 300,
    });
    expect(screen.queryByRole('link', { name: /download last export/i })).toBeNull();

    // 1-click Reset returns to Stage 1
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    await waitFor(() => {
      expect(screen.getByLabelText('Choose PDF')).toBeTruthy();
    });
  });

  it('offers 1-click PNG/JPEG fallback when WebP encoder is unavailable offline', async () => {
    const user = userEvent.setup();

    inspectMock.mockImplementationOnce(
      async (
        _bytes: Uint8Array,
        callbacks: {
          onMeta: (
            pages: readonly {
              pageNumber: number;
              widthPt: number;
              heightPt: number;
              rotation: 0;
            }[],
          ) => void;
          onThumbnail: (pageNumber: number, blob: Blob) => void;
        },
      ) => {
        const metas = [{ pageNumber: 1, widthPt: 612, heightPt: 792, rotation: 0 as const }];
        callbacks.onMeta(metas);
        callbacks.onThumbnail(1, new Blob(['thumb'], { type: 'image/jpeg' }));
        return metas;
      },
    );

    exportMock.mockRejectedValueOnce(
      new PdfToImageError(
        'WEBP_OFFLINE_UNAVAILABLE',
        'WebP encoder needs a one-time download while online. Switch to PNG or JPEG to export offline now.',
      ),
    );

    render(PdfToImageWorkbench);
    const pdfFile = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'one.pdf', {
      type: 'application/pdf',
    });
    await fireEvent.change(screen.getByLabelText('Choose PDF'), { target: { files: [pdfFile] } });

    await waitFor(() => {
      expect(screen.getByText(/1 page/i)).toBeTruthy();
    });

    await user.click(screen.getByRole('radio', { name: 'WebP' }));
    await user.click(screen.getByRole('button', { name: /Export WebP/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Switch to PNG' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Switch to JPEG' })).toBeTruthy();
    });

    await user.click(screen.getByRole('button', { name: 'Switch to PNG' }));
    expect(screen.getByRole('button', { name: /Export PNG/i })).toBeTruthy();
  });

  it('surfaces an inline error for unsupported files and does not respawn preview workers when quality slider moves', async () => {
    const user = userEvent.setup();

    inspectMock.mockImplementationOnce(
      async (
        _bytes: Uint8Array,
        callbacks: {
          onMeta: (
            pages: readonly {
              pageNumber: number;
              widthPt: number;
              heightPt: number;
              rotation: 0;
            }[],
          ) => void;
          onThumbnail: (pageNumber: number, blob: Blob) => void;
        },
      ) => {
        const metas = [{ pageNumber: 1, widthPt: 612, heightPt: 792, rotation: 0 as const }];
        callbacks.onMeta(metas);
        callbacks.onThumbnail(1, new Blob(['thumb'], { type: 'image/jpeg' }));
        return metas;
      },
    );

    render(PdfToImageWorkbench);

    // Unsupported file surfaces inline alert
    const txtFile = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    await fireEvent.change(screen.getByLabelText('Choose PDF'), { target: { files: [txtFile] } });
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toMatch(/unsupported|pdf/i);
    });

    // Load valid PDF, switch to JPEG + Preview mode
    const pdfFile = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'one.pdf', {
      type: 'application/pdf',
    });
    await fireEvent.change(screen.getByLabelText('Choose PDF'), { target: { files: [pdfFile] } });
    await waitFor(() => {
      expect(screen.getByText(/1 page/i)).toBeTruthy();
    });

    await user.click(screen.getByRole('radio', { name: 'JPEG' }));
    await user.click(screen.getByRole('radio', { name: 'Preview' }));
    await waitFor(() => {
      expect(previewMock).toHaveBeenCalledTimes(1);
    });

    // Adjusting Quality slider must NOT re-render PNG-only preview
    const qualitySlider = screen.getByLabelText<HTMLInputElement>(/Quality/i);
    await fireEvent.update(qualitySlider, '75');
    await fireEvent.update(qualitySlider, '60');
    expect(previewMock).toHaveBeenCalledTimes(1);
  });
});

describe('PDF_TO_IMAGE_GUARDRAIL_POLICY', () => {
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
    const mobileAtLimit = evaluateGuardrails(PDF_TO_IMAGE_GUARDRAIL_POLICY, {
      device: mobile,
      totalBytes: 25 * BYTES_PER_MB,
      pageCount: 30,
    });
    expect(mobileAtLimit.hasSoftWarning).toBe(false);
    expect(mobileAtLimit.softWarnings).toEqual([]);
    expect(mobileAtLimit.fatalFlags).toEqual(noFatalFlags);
    expect(mobileAtLimit.canProceedWithOverride).toBe(true);

    const mobileOver = evaluateGuardrails(PDF_TO_IMAGE_GUARDRAIL_POLICY, {
      device: mobile,
      totalBytes: 25 * BYTES_PER_MB + 1,
      pageCount: 31,
    });
    expect(mobileOver.softWarnings).toEqual([
      {
        code: 'PDF_SIZE',
        message: 'Large PDF input (> 25 MB) may be slow or exhaust memory on this device.',
      },
      {
        code: 'PDF_PAGES',
        message: 'Document has over 30 pages; processing runs sequentially to protect memory.',
      },
    ]);
    expect(mobileOver.fatalFlags).toEqual(noFatalFlags);
    expect(mobileOver.canProceedWithOverride).toBe(true);

    const desktopAtLimit = evaluateGuardrails(PDF_TO_IMAGE_GUARDRAIL_POLICY, {
      device: desktop,
      totalBytes: 100 * BYTES_PER_MB,
      pageCount: 150,
    });
    expect(desktopAtLimit.hasSoftWarning).toBe(false);

    const desktopOver = evaluateGuardrails(PDF_TO_IMAGE_GUARDRAIL_POLICY, {
      device: desktop,
      totalBytes: 100 * BYTES_PER_MB + 1,
      pageCount: 151,
    });
    expect(desktopOver.softWarnings).toEqual([
      {
        code: 'PDF_SIZE',
        message: 'Large PDF input (> 100 MB) may be slow or exhaust memory on this device.',
      },
      {
        code: 'PDF_PAGES',
        message: 'Document has over 150 pages; processing runs sequentially to protect memory.',
      },
    ]);
    expect(desktopOver.fatalFlags).toEqual(noFatalFlags);
    expect(desktopOver.canProceedWithOverride).toBe(true);
  });
});
