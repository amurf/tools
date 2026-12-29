import { BYTES_PER_MB, evaluateGuardrails, type DeviceProfile } from '@suite/core';
import { cleanup, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import type * as QpdfAdapterModule from './qpdf-adapter.ts';

const {
  mockInspect,
  mockCompress,
  mockRenderPreview,
  mockBuildZip,
  mockRunnerCancel,
  mockRunnerDispose,
} = vi.hoisted(() => ({
  mockInspect: vi.fn(),
  mockCompress: vi.fn(),
  mockRenderPreview: vi.fn(),
  mockBuildZip: vi.fn(),
  mockRunnerCancel: vi.fn(),
  mockRunnerDispose: vi.fn(),
}));

vi.mock('./pdf-compress-engine.ts', () => ({
  inspectPdfForCompression: mockInspect,
  compressPdfDocument: mockCompress,
  renderPdfFirstPagePreview: mockRenderPreview,
  buildCompressedBatchZip: mockBuildZip,
}));

vi.mock('./qpdf-adapter.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof QpdfAdapterModule>();
  return {
    ...actual,
    createQpdfCompactorRunner: () => ({
      compact: vi.fn(),
      cancel: mockRunnerCancel,
      dispose: mockRunnerDispose,
    }),
  };
});

import PdfCompressWorkbench from './PdfCompressWorkbench.vue';
import { PdfCompressError } from './qpdf-adapter.ts';
import { PDF_COMPRESS_GUARDRAIL_POLICY } from './usePdfCompressWorkbench.ts';

function makeFakePdfFile(name = 'tax-return.pdf', sizeBytes = 4096): File {
  const bytes = new Uint8Array(sizeBytes);
  bytes.set(new TextEncoder().encode('%PDF-1.4\n%%EOF\n'));
  return new File([bytes], name, { type: 'application/pdf' });
}

describe('PdfCompressWorkbench', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRenderPreview.mockResolvedValue(null);
    mockInspect.mockResolvedValue({
      pageCount: 3,
      embeddedImageCount: 2,
      hasSignatures: false,
      signatureCount: 0,
      signatureFieldNames: [],
      hasMetadata: true,
    });
    mockCompress.mockResolvedValue({
      outputBytes: new TextEncoder().encode('%PDF-1.5\n%%EOF\n'),
      telemetry: {
        originalBytes: 4096,
        candidateBytes: 1024,
        finalBytes: 1024,
        savedBytes: 3072,
        percentChange: -75,
        percentLabel: '-75.0%',
        wasAlreadyOptimal: false,
        keptOriginal: false,
        meetsTarget: null,
      },
      imagesOptimized: 0,
      imagesInspected: 0,
      passesRun: 1,
      finalPass: null,
    });
    mockBuildZip.mockResolvedValue(new Blob([new Uint8Array([0x50, 0x4b, 0x03, 0x04])]));
  });

  afterEach(() => {
    cleanup();
  });

  it('compresses a dropped PDF, displays honest before/after byte savings, and switches modes', async () => {
    const user = userEvent.setup();
    render(PdfCompressWorkbench);

    expect(screen.getByRole('heading', { level: 1, name: 'PDF Size Compressor' })).toBeTruthy();

    const fileInput = screen.getByLabelText('Choose PDFs');
    await user.upload(fileInput, makeFakePdfFile('visa-packet.pdf', 4096));

    await waitFor(() => {
      expect(mockCompress).toHaveBeenCalledTimes(1);
    });

    expect(screen.getByText('-75.0%')).toBeTruthy();
    expect(screen.getByText(/visa-packet\.pdf/i)).toBeTruthy();

    // Switch to Balanced mode and verify re-compression runs with balanced settings
    await user.click(screen.getByRole('radio', { name: 'Balanced' }));
    await waitFor(() => {
      expect(mockCompress).toHaveBeenCalledTimes(2);
    });
    expect(mockCompress.mock.calls[1]?.[1]).toMatchObject({ mode: 'balanced' });
  });

  it('shows inline digital signature warning when /Sig fields are detected', async () => {
    const user = userEvent.setup();
    mockInspect.mockResolvedValueOnce({
      pageCount: 1,
      embeddedImageCount: 0,
      hasSignatures: true,
      signatureCount: 1,
      signatureFieldNames: ['Signature1'],
      hasMetadata: false,
    });

    render(PdfCompressWorkbench);
    await user.upload(screen.getByLabelText('Choose PDFs'), makeFakePdfFile('signed.pdf'));

    await waitFor(() => {
      expect(screen.getByText(/digital signature detected/i)).toBeTruthy();
    });
  });

  it('rejects encrypted PDFs cleanly with an inline error message', async () => {
    const user = userEvent.setup();
    mockInspect.mockRejectedValueOnce(
      new PdfCompressError(
        'ENCRYPTED_PDF',
        'This PDF is password-protected or encrypted. Unlock it before compressing.',
      ),
    );

    render(PdfCompressWorkbench);
    await user.upload(screen.getByLabelText('Choose PDFs'), makeFakePdfFile('locked.pdf'));

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toMatch(/password-protected or encrypted/i);
    });
    expect(mockCompress).not.toHaveBeenCalled();
  });

  it('reports already-optimal PDFs honestly and exposes uncached-WASM retry banner on offline WASM failure', async () => {
    const user = userEvent.setup();
    mockCompress.mockResolvedValueOnce({
      outputBytes: new Uint8Array(4096),
      telemetry: {
        originalBytes: 4096,
        candidateBytes: 4200,
        finalBytes: 4096,
        savedBytes: 0,
        percentChange: 0,
        percentLabel: '0.0%',
        wasAlreadyOptimal: true,
        keptOriginal: true,
        meetsTarget: null,
      },
      imagesOptimized: 0,
      imagesInspected: 0,
      passesRun: 1,
      finalPass: null,
    });

    render(PdfCompressWorkbench);
    await user.upload(screen.getByLabelText('Choose PDFs'), makeFakePdfFile('already-small.pdf'));

    await waitFor(() => {
      expect(screen.getByText(/already optimal/i)).toBeTruthy();
    });

    // Simulate uncached WASM failure on mode switch and verify Retry banner appears
    mockCompress.mockRejectedValueOnce(
      new PdfCompressError(
        'WASM_UNAVAILABLE',
        "PDF compression isn't saved for offline use yet. Reconnect once (or download tools for offline use in About) and retry.",
      ),
    );

    await user.click(screen.getByRole('radio', { name: 'Smallest' }));
    await waitFor(() => {
      expect(
        screen.getByText(/not saved for offline use yet|isn't saved for offline use yet/i),
      ).toBeTruthy();
    });
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();

    // Clicking Reset cancels active work and returns cleanly to Stage 1 dropzone
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(mockRunnerCancel).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.getByLabelText('Choose PDFs')).toBeTruthy();
  });

  it('aligns inspector segmented bars full-width, folds secondary options under collapsed Advanced disclosure, and uses explicit toast tones', async () => {
    const user = userEvent.setup();
    render(PdfCompressWorkbench);

    await user.upload(screen.getByLabelText('Choose PDFs'), makeFakePdfFile('packet.pdf', 4096));
    await waitFor(() => {
      expect(mockCompress).toHaveBeenCalledTimes(1);
    });

    // Both inspector segmented controls span 100% width with equal columns (no compact inline-flex)
    const modeGroup = screen.getByRole('radiogroup', { name: 'Compression mode' });
    const targetGroup = screen.getByRole('radiogroup', { name: 'Target file size preset' });
    expect(modeGroup.className).toContain('w-full');
    expect(targetGroup.className).toContain('w-full');
    expect(targetGroup.className).not.toContain('inline-flex');

    // Secondary options are collapsed behind Advanced disclosure by default
    const advancedBtn = screen.getByRole('button', { name: /advanced/i });
    expect(advancedBtn.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('switch', { name: /strip pdf metadata/i })).toBeNull();
    expect(screen.queryByLabelText(/image dpi cap/i)).toBeNull();

    // Switch to Balanced and expand Advanced to reveal DPI, quality, grayscale, and metadata controls
    await user.click(screen.getByRole('radio', { name: 'Balanced' }));
    await waitFor(() => {
      expect(mockCompress).toHaveBeenCalledTimes(2);
    });
    await user.click(advancedBtn);
    expect(advancedBtn.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByLabelText(/image dpi cap/i)).toBeTruthy();
    expect(screen.getByLabelText(/image quality/i)).toBeTruthy();
    expect(screen.getByRole('switch', { name: /grayscale images/i })).toBeTruthy();
    expect(screen.getByRole('switch', { name: /strip pdf metadata/i })).toBeTruthy();

    // Download link triggers an explicit success-toned toast (bg-success dot)
    const downloadLink = screen.getByRole('link', { name: 'Download PDF' });
    await user.click(downloadLink);
    const toast = await screen.findByRole('status');
    expect(toast.textContent).toContain('Compressed PDF downloaded');
    expect(toast.innerHTML).toContain('bg-success');
  });
});

describe('PDF_COMPRESS_GUARDRAIL_POLICY', () => {
  const mobile: DeviceProfile = { isMobile: true, isIosSafari: true };
  const desktop: DeviceProfile = { isMobile: false, isIosSafari: false };
  const noFatalFlags = {
    exceedsIosCanvasLimit: false,
    shouldClampCanvasEdge: false,
    clampMaxEdgePx: null,
    useArmoredTextBlock: false,
    exceedsLosslessBypassLimit: false,
  };

  it('evaluates exact mobile and desktop size, page, and batch-count thresholds with no fatal flags', () => {
    const mobileAtLimit = evaluateGuardrails(PDF_COMPRESS_GUARDRAIL_POLICY, {
      device: mobile,
      totalBytes: 25 * BYTES_PER_MB,
      pageCount: 40,
      fileCount: 5,
    });
    expect(mobileAtLimit.hasSoftWarning).toBe(false);
    expect(mobileAtLimit.softWarnings).toEqual([]);
    expect(mobileAtLimit.fatalFlags).toEqual(noFatalFlags);
    expect(mobileAtLimit.canProceedWithOverride).toBe(true);

    const mobileOver = evaluateGuardrails(PDF_COMPRESS_GUARDRAIL_POLICY, {
      device: mobile,
      totalBytes: 25 * BYTES_PER_MB + 1,
      pageCount: 41,
      fileCount: 6,
    });
    expect(mobileOver.softWarnings).toEqual([
      {
        code: 'PDF_SIZE',
        message: 'Large PDF input (> 25 MB) may be slow or exhaust memory on this device.',
      },
      {
        code: 'PDF_PAGES',
        message: 'Document has over 40 pages; processing runs sequentially to protect memory.',
      },
      {
        code: 'PDF_COMPRESS_COUNT',
        message: 'Large batch (> 5 PDFs) will compress sequentially to protect memory.',
      },
    ]);
    expect(mobileOver.fatalFlags).toEqual(noFatalFlags);
    expect(mobileOver.canProceedWithOverride).toBe(true);

    const desktopAtLimit = evaluateGuardrails(PDF_COMPRESS_GUARDRAIL_POLICY, {
      device: desktop,
      totalBytes: 100 * BYTES_PER_MB,
      pageCount: 150,
      fileCount: 20,
    });
    expect(desktopAtLimit.hasSoftWarning).toBe(false);

    const desktopOver = evaluateGuardrails(PDF_COMPRESS_GUARDRAIL_POLICY, {
      device: desktop,
      totalBytes: 100 * BYTES_PER_MB + 1,
      pageCount: 151,
      fileCount: 21,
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
      {
        code: 'PDF_COMPRESS_COUNT',
        message: 'Large batch (> 20 PDFs) will compress sequentially to protect memory.',
      },
    ]);
    expect(desktopOver.fatalFlags).toEqual(noFatalFlags);
    expect(desktopOver.canProceedWithOverride).toBe(true);
  });
});
