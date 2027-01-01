import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import {
  BYTES_PER_MB,
  PdfEngineError,
  evaluateGuardrails,
  IOS_MAX_CANVAS_PIXELS,
} from '@tools/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import type * as PdfEngineModule from './pdf-engine.ts';
import { PDF_GUARDRAIL_POLICY } from './usePdfWorkbench.ts';

const {
  mockGetPageCount,
  mockRenderThumbnails,
  mockRenderPreview,
  mockBuildOrganizedPdf,
  mockBuildSplitZip,
} = vi.hoisted(() => ({
  mockGetPageCount: vi.fn(),
  mockRenderThumbnails: vi.fn(),
  mockRenderPreview: vi.fn(),
  mockBuildOrganizedPdf: vi.fn(),
  mockBuildSplitZip: vi.fn(),
}));

vi.mock('./pdf-engine.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof PdfEngineModule>();
  return {
    ...actual,
    getPdfPageCount: mockGetPageCount,
    renderPdfThumbnailsSequential: mockRenderThumbnails,
    renderPdfPagePreview: mockRenderPreview,
    buildOrganizedPdf: mockBuildOrganizedPdf,
    buildSplitPdfZip: mockBuildSplitZip,
  };
});

import PdfWorkbench from './PdfWorkbench.vue';

function makePdfFile(name = 'contract.pdf'): File {
  const bytes = new TextEncoder().encode('%PDF-1.4\n%%EOF\n');
  return new File([bytes], name, { type: 'application/pdf' });
}

describe('PdfWorkbench', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetPageCount.mockResolvedValue(2);
    mockRenderThumbnails.mockImplementation(
      async (
        _bytes: Uint8Array,
        indices: readonly number[],
        onThumb: (pageIndex: number, blob: Blob) => void,
      ) => {
        for (const idx of indices) {
          onThumb(idx, new Blob(['thumb'], { type: 'image/jpeg' }));
        }
      },
    );
    mockRenderPreview.mockResolvedValue(null);
    mockBuildOrganizedPdf.mockResolvedValue(new TextEncoder().encode('%PDF-1.5\n%%EOF\n'));
    mockBuildSplitZip.mockResolvedValue({
      blob: new Blob([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], { type: 'application/zip' }),
      filenames: ['page-001.pdf', 'page-002.pdf'],
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('uses strict 1-click export without Download last export, collapsed Advanced disclosure, bg-paper canvas, and Reset', async () => {
    const user = userEvent.setup();
    render(PdfWorkbench);

    expect(
      screen.getByRole('heading', { level: 1, name: 'PDF Organizer & Redactor' }),
    ).toBeTruthy();

    await fireEvent.change(screen.getByLabelText('Choose PDFs or images'), {
      target: { files: [makePdfFile('contract.pdf')] },
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Export PDF (2)' })).toBeTruthy();
    });

    // Inspector uses sentence-case title and collapsed InspectorDisclosure ("Advanced")
    expect(screen.getByRole('complementary', { name: 'PDF options' })).toBeTruthy();
    const advancedBtn = screen.getByRole('button', { name: /advanced/i });
    expect(advancedBtn.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('switch', { name: /flatten all pages/i })).toBeNull();

    await user.click(advancedBtn);
    expect(advancedBtn.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('switch', { name: /flatten all pages/i })).toBeTruthy();

    // Exporting triggers 1-click download and must NOT reveal a redundant "Download last export" link
    await user.click(screen.getByRole('button', { name: 'Export PDF (2)' }));
    await waitFor(() => {
      expect(mockBuildOrganizedPdf).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByRole('link', { name: /download last export/i })).toBeNull();

    // Redact canvas uses semantic bg-paper token (never raw bg-white)
    await user.click(screen.getByRole('radio', { name: 'Redact' }));
    const canvas = await screen.findByRole('img', { name: 'Redaction canvas for page 1' });
    expect(canvas.className).toContain('bg-paper');
    expect(canvas.className).not.toContain('bg-white');

    // Reset returns cleanly to Stage 1
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(screen.getByLabelText('Choose PDFs or images')).toBeTruthy();
  });

  it('maps encrypted/password PDF errors to a fixed calm message without leaking raw err.message', async () => {
    mockGetPageCount.mockRejectedValueOnce(
      new PdfEngineError(
        'ENCRYPTED_PDF',
        'Encrypted PDF secret-contract.pdf requires password XYZ',
      ),
    );
    render(PdfWorkbench);

    await fireEvent.change(screen.getByLabelText('Choose PDFs or images'), {
      target: { files: [makePdfFile('secret-contract.pdf')] },
    });

    const alert = await screen.findByRole('alert');
    expect(alert.textContent.trim()).toBe(
      'This PDF is password-protected or encrypted. Unlock it before loading.',
    );
    expect(alert.textContent).not.toContain('secret-contract.pdf');
    expect(alert.textContent).not.toContain('XYZ');
  });

  it('discards draft redactions on pointercancel and commits them on pointerup', async () => {
    const user = userEvent.setup();
    render(PdfWorkbench);

    await fireEvent.change(screen.getByLabelText('Choose PDFs or images'), {
      target: { files: [makePdfFile('contract.pdf')] },
    });

    await waitFor(() => {
      expect(screen.getByRole('radio', { name: 'Redact' })).toBeTruthy();
    });

    await user.click(screen.getByRole('radio', { name: 'Redact' }));
    const canvas = await screen.findByRole('img', { name: 'Redaction canvas for page 1' });
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 200,
      height: 200,
      right: 200,
      bottom: 200,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    await fireEvent.pointerDown(canvas, { clientX: 20, clientY: 20, pointerId: 1 });
    await fireEvent.pointerMove(canvas, { clientX: 120, clientY: 120, pointerId: 1 });
    await fireEvent.pointerCancel(canvas, { clientX: 120, clientY: 120, pointerId: 1 });
    expect(screen.getByText('(0 boxes)')).toBeTruthy();

    await fireEvent.pointerDown(canvas, { clientX: 20, clientY: 20, pointerId: 2 });
    await fireEvent.pointerMove(canvas, { clientX: 120, clientY: 120, pointerId: 2 });
    await fireEvent.pointerUp(canvas, { clientX: 120, clientY: 120, pointerId: 2 });
    expect(screen.getByText('(1 box)')).toBeTruthy();
  });

  it('keeps redact loading indicator active when a stale page preview finishes after page switch', async () => {
    const user = userEvent.setup();
    const pendingResolvers: Array<(value: Blob | null) => void> = [];
    mockRenderPreview.mockImplementation(
      () =>
        new Promise<Blob | null>((resolve) => {
          pendingResolvers.push(resolve);
        }),
    );

    render(PdfWorkbench);

    await fireEvent.change(screen.getByLabelText('Choose PDFs or images'), {
      target: { files: [makePdfFile('contract.pdf')] },
    });

    await waitFor(() => {
      expect(screen.getByRole('radio', { name: 'Redact' })).toBeTruthy();
    });

    await user.click(screen.getByRole('radio', { name: 'Redact' }));
    await screen.findByText('Rendering page for redaction…');
    expect(pendingResolvers).toHaveLength(1);

    // Switch to page 2 while page 1 preview is still pending
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => {
      expect(pendingResolvers).toHaveLength(2);
    });

    // Resolve stale page 1 render — page 2 must still show loading state
    pendingResolvers[0]?.(null);
    await Promise.resolve();
    await Promise.resolve();
    expect(screen.getByText('Rendering page for redaction…')).toBeTruthy();

    // Resolving page 2 clears the loading state and reveals the canvas
    pendingResolvers[1]?.(null);
    await screen.findByRole('img', { name: 'Redaction canvas for page 2' });
  });

  it('evaluates PDF_GUARDRAIL_POLICY thresholds, messages, and mobile canvas fatal limit', () => {
    const mobile = { isMobile: true, isIosSafari: true };
    const desktop = { isMobile: false, isIosSafari: false };

    const mobileWarn = evaluateGuardrails(PDF_GUARDRAIL_POLICY, {
      device: mobile,
      totalBytes: 26 * BYTES_PER_MB,
      pageCount: 41,
      imageWidth: 5000,
      imageHeight: 4000,
    });
    expect(mobileWarn.softWarnings).toEqual([
      {
        code: 'PDF_SIZE',
        message: 'Large PDF input (> 25 MB) may be slow or exhaust memory on this device.',
      },
      {
        code: 'PDF_PAGES',
        message: 'Document has over 40 pages; processing runs sequentially to protect memory.',
      },
    ]);
    expect(5000 * 4000).toBeGreaterThan(IOS_MAX_CANVAS_PIXELS);
    expect(mobileWarn.fatalFlags.exceedsIosCanvasLimit).toBe(true);
    expect(mobileWarn.canProceedWithOverride).toBe(false);

    const desktopOk = evaluateGuardrails(PDF_GUARDRAIL_POLICY, {
      device: desktop,
      totalBytes: 100 * BYTES_PER_MB,
      pageCount: 150,
      imageWidth: 5000,
      imageHeight: 4000,
    });
    expect(desktopOk.hasSoftWarning).toBe(false);
    expect(desktopOk.fatalFlags.exceedsIosCanvasLimit).toBe(false);

    const desktopWarn = evaluateGuardrails(PDF_GUARDRAIL_POLICY, {
      device: desktop,
      totalBytes: 101 * BYTES_PER_MB,
      pageCount: 151,
    });
    expect(desktopWarn.softWarnings).toEqual([
      {
        code: 'PDF_SIZE',
        message: 'Large PDF input (> 100 MB) may be slow or exhaust memory on this device.',
      },
      {
        code: 'PDF_PAGES',
        message: 'Document has over 150 pages; processing runs sequentially to protect memory.',
      },
    ]);
  });
});
