import { nextTick } from 'vue';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { BYTES_PER_MB, evaluateGuardrails, type DeviceProfile } from '@suite/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import type * as ScanEngineModule from './scan-engine.ts';
import type { ScanWorkerRequest, ScanWorkerResult } from './scan.worker.ts';

const decodeMock = vi.fn<typeof ScanEngineModule.decodePhotoFile>();
const encodeMock = vi.fn<typeof ScanEngineModule.encodeRgbaToCleanImage>();
const exportPdfMock = vi.fn<typeof ScanEngineModule.exportScannedPdf>();
const exportImagesMock = vi.fn<typeof ScanEngineModule.exportScannedImages>();
const workerProcessMock =
  vi.fn<
    (
      request: ScanWorkerRequest,
      options?: { readonly onProgress?: (progress: number) => void },
    ) => Promise<ScanWorkerResult>
  >();
const workerCancelMock = vi.fn<() => void>();
const workerDisposeMock = vi.fn<() => void>();

vi.mock('./scan-engine.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof ScanEngineModule>();
  return {
    ...actual,
    decodePhotoFile: (...args: Parameters<typeof ScanEngineModule.decodePhotoFile>) =>
      decodeMock(...args),
    encodeRgbaToCleanImage: (...args: Parameters<typeof ScanEngineModule.encodeRgbaToCleanImage>) =>
      encodeMock(...args),
    exportScannedPdf: (...args: Parameters<typeof ScanEngineModule.exportScannedPdf>) =>
      exportPdfMock(...args),
    exportScannedImages: (...args: Parameters<typeof ScanEngineModule.exportScannedImages>) =>
      exportImagesMock(...args),
    createScanWorkerRunner: () => {
      const state = { disposed: false };
      return {
        isRunning: () => false,
        process: (
          request: ScanWorkerRequest,
          options?: { readonly onProgress?: (progress: number) => void },
        ): Promise<ScanWorkerResult> => {
          if (state.disposed) {
            return Promise.reject(
              new actual.ScanEngineError('CANCELLED', 'Scan worker was disposed.'),
            );
          }
          return workerProcessMock(request, options);
        },
        cancel: (): void => {
          workerCancelMock();
        },
        dispose: (): void => {
          state.disposed = true;
          workerDisposeMock();
        },
      };
    },
  };
});

import ScanWorkbench from './ScanWorkbench.vue';
import { SCAN_GUARDRAIL_POLICY } from './useScanWorkbench.ts';

describe('ScanWorkbench', () => {
  beforeEach(() => {
    decodeMock.mockReset();
    encodeMock.mockReset();
    exportPdfMock.mockReset();
    exportImagesMock.mockReset();
    workerProcessMock.mockReset();
    workerCancelMock.mockReset();
    workerDisposeMock.mockReset();

    decodeMock.mockResolvedValue({
      naturalWidth: 100,
      naturalHeight: 140,
      width: 100,
      height: 140,
      wasClamped: false,
      rgba: new Uint8ClampedArray(100 * 140 * 4).fill(220),
    });

    encodeMock.mockResolvedValue({
      blob: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' }),
      bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
      width: 100,
      height: 140,
      mime: 'image/jpeg',
      usedNativeFallback: true,
    });

    workerProcessMock.mockResolvedValue({
      rgba: new Uint8ClampedArray(80 * 110 * 4).fill(255),
      width: 80,
      height: 110,
      wasClamped: false,
    });

    exportPdfMock.mockResolvedValue({
      blob: new Blob([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])], { type: 'application/pdf' }),
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
      filename: 'scanned-document.pdf',
      mime: 'application/pdf',
      pageCount: 2,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('exposes gallery picker and mobile camera capture trigger in Stage 1, handles multi-page workflow, filters, export, and 1-click Reset', async () => {
    const user = userEvent.setup();
    const view = render(ScanWorkbench);

    expect(
      screen.getByRole('heading', { level: 1, name: 'Document & Receipt Scanner' }),
    ).toBeTruthy();

    // Direct camera input has capture="environment" without getUserMedia, and desktop hides the mobile-only trigger
    const cameraInput = screen.getByLabelText('Scan with camera');
    expect(cameraInput.getAttribute('capture')).toBe('environment');
    expect(cameraInput.getAttribute('accept')).toBe('image/*');
    const cameraBtn = screen.getByRole('button', { name: 'Scan with camera' });
    expect(cameraBtn.parentElement?.className).toContain('md:hidden');

    // Upload 2 synthetic photos via dropzone file input
    const photoInput = screen.getByLabelText('Choose photos');
    const photo1 = new File([new Uint8Array([1, 2, 3])], 'receipt-1.jpg', { type: 'image/jpeg' });
    const photo2 = new File([new Uint8Array([4, 5, 6])], 'receipt-2.jpg', { type: 'image/jpeg' });
    await fireEvent.change(photoInput, { target: { files: [photo1, photo2] } });

    await waitFor(() => {
      expect(screen.getByText(/2 pages · Document B&W/i)).toBeTruthy();
    });
    // WorkbenchHeader renders metadata in secondary ink (not muted ink)
    expect(screen.getByText(/2 pages · Document B&W/i).className).toContain('text-ink-secondary');
    expect(screen.getByRole('img', { name: /perspective corner editor for page 1/i })).toBeTruthy();

    // Switch filter mode to Clean Grayscale
    const grayscaleRadio = screen.getByRole('radio', { name: 'Clean Grayscale' });
    await user.click(grayscaleRadio);
    expect(screen.getByText(/2 pages · Clean Grayscale/i)).toBeTruthy();
    expect(grayscaleRadio.className).toContain('bg-accent');

    // Progressive disclosure via InspectorDisclosure: Advanced starts collapsed and reveals page ratios on click
    const advancedBtn = screen.getByRole('button', { name: /advanced/i });
    expect(advancedBtn.getAttribute('aria-expanded')).toBe('false');
    expect(advancedBtn.getAttribute('aria-controls')).toBeTruthy();
    await user.click(advancedBtn);
    expect(advancedBtn.getAttribute('aria-expanded')).toBe('true');

    // Page ratio radio buttons share active bg-accent styling and >= 44px mobile touch targets
    const receiptRadio = screen.getByRole('radio', { name: 'Receipt' });
    expect(receiptRadio.className).toContain('min-h-11');
    await user.click(receiptRadio);
    expect(receiptRadio.className).toContain('bg-accent');
    expect(screen.getByRole('radio', { name: 'ID Card' })).toBeTruthy();

    // Mobile >= 44px touch targets on page-strip action buttons
    const removePage2Btn = screen.getByRole('button', { name: 'Remove page 2' });
    expect(removePage2Btn.className).toContain('min-h-11');

    // Trigger 1-click multi-page PDF export (no redundant secondary download link)
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    await user.click(screen.getByRole('button', { name: /export pdf \(2\)/i }));
    await waitFor(() => {
      expect(exportPdfMock).toHaveBeenCalledTimes(1);
    });
    expect(workerProcessMock).toHaveBeenCalledTimes(2);
    expect(anchorClickSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('link', { name: /Download scanned-document\.pdf/i })).toBeNull();

    // Remove page 2 -> queue drops to 1 page
    await user.click(removePage2Btn);
    expect(screen.getByText(/1 page · Clean Grayscale/i)).toBeTruthy();

    // 1-click Reset cancels ephemeral worker (staying reusable) and returns to Stage 1; unmount disposes it
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(workerCancelMock).toHaveBeenCalled();
    expect(workerDisposeMock).not.toHaveBeenCalled();
    expect(screen.getByText('Drop document or receipt photos')).toBeTruthy();

    view.unmount();
    expect(workerDisposeMock).toHaveBeenCalledTimes(1);
  });

  it('keeps new workerRunner alive after Reset so subsequent preview/export succeeds, enforces strict 1-click export, uses warning tone on cancel, broadens accept, and aborts multi-photo intake on Cancel', async () => {
    const user = userEvent.setup();
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    render(ScanWorkbench);

    const photoInput = screen.getByLabelText('Choose photos');
    expect(photoInput.getAttribute('accept')).toBe('.jpg,.jpeg,.png,.webp,image/*');

    // Upload 1 photo -> Reset -> Upload again -> Preview & Export must succeed!
    const photo1 = new File([new Uint8Array([1, 2, 3])], 'page-1.jpg', { type: 'image/jpeg' });
    await fireEvent.change(photoInput, { target: { files: [photo1] } });
    await waitFor(() => {
      expect(screen.getByText(/1 page · Document B&W/i)).toBeTruthy();
    });

    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(await screen.findByText('Drop document or receipt photos')).toBeTruthy();

    // Second session after Reset
    const photoInput2 = screen.getByLabelText('Choose photos');
    const photo2 = new File([new Uint8Array([4, 5, 6])], 'page-2.jpg', { type: 'image/jpeg' });
    await fireEvent.change(photoInput2, { target: { files: [photo2] } });
    await waitFor(() => {
      expect(screen.getByText(/1 page · Document B&W/i)).toBeTruthy();
    });

    // Switch to Preview mode and verify workerProcess runs cleanly on the live runner
    await user.click(screen.getByRole('radio', { name: 'Preview' }));
    await waitFor(() => {
      expect(workerProcessMock).toHaveBeenCalledTimes(1);
    });

    // Export PDF triggers 1-click download without rendering a redundant secondary Download link
    await user.click(screen.getByRole('button', { name: /export pdf \(1\)/i }));
    await waitFor(() => {
      expect(exportPdfMock).toHaveBeenCalledTimes(1);
    });
    expect(anchorClickSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('link', { name: /Download scanned-document\.pdf/i })).toBeNull();

    // Cancelling export shows warning-tone toast (not green success)
    const { ScanEngineError } = await import('./scan-engine.ts');
    workerProcessMock.mockRejectedValueOnce(
      new ScanEngineError('CANCELLED', 'Export cancelled by user.'),
    );
    await user.click(screen.getByRole('button', { name: /export pdf \(1\)/i }));
    await waitFor(() => {
      expect(screen.getByText('Export cancelled')).toBeTruthy();
    });
    expect(screen.getByRole('status').className).toContain('border-warning/60');

    // Test cancelling multi-photo intake mid-loop resets processing and stops remaining files
    let resolveFirstDecode!: (
      val: Awaited<ReturnType<typeof ScanEngineModule.decodePhotoFile>>,
    ) => void;
    decodeMock.mockReset();
    decodeMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirstDecode = resolve;
        }),
    );

    const addInput = screen.getByLabelText('Add page photos');
    expect(addInput.getAttribute('accept')).toBe('.jpg,.jpeg,.png,.webp,image/*');
    const pA = new File([new Uint8Array([1])], 'a.jpg', { type: 'image/jpeg' });
    const pB = new File([new Uint8Array([2])], 'b.jpg', { type: 'image/jpeg' });
    void fireEvent.change(addInput, { target: { files: [pA, pB] } });

    const cancelBtn = await screen.findByRole('button', { name: 'Cancel' });
    await user.click(cancelBtn);

    // Cancel immediately clears processing state
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    });

    // Resolving the first decode after cancel should NOT proceed to decode the second photo
    resolveFirstDecode({
      naturalWidth: 100,
      naturalHeight: 140,
      width: 100,
      height: 140,
      wasClamped: false,
      rgba: new Uint8ClampedArray(100 * 140 * 4).fill(220),
    });
    await nextTick();
    await Promise.resolve();
    expect(decodeMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/1 page · Document B&W/i)).toBeTruthy();
  });
});

describe('SCAN_GUARDRAIL_POLICY', () => {
  const mobileIos: DeviceProfile = { isMobile: true, isIosSafari: true };
  const desktop: DeviceProfile = { isMobile: false, isIosSafari: false };

  it('verifies mobile/desktop page count and total size thresholds, messages, and fatal flags', () => {
    const mobileAtLimit = evaluateGuardrails(SCAN_GUARDRAIL_POLICY, {
      device: mobileIos,
      pageCount: 12,
      totalBytes: 30 * BYTES_PER_MB,
      imageWidth: 5000,
      imageHeight: 4000,
    });
    expect(mobileAtLimit.hasSoftWarning).toBe(false);
    expect(mobileAtLimit.fatalFlags).toEqual({
      exceedsIosCanvasLimit: false,
      shouldClampCanvasEdge: false,
      clampMaxEdgePx: null,
      useArmoredTextBlock: false,
      exceedsLosslessBypassLimit: false,
    });
    expect(mobileAtLimit.canProceedWithOverride).toBe(true);

    const mobileOver = evaluateGuardrails(SCAN_GUARDRAIL_POLICY, {
      device: mobileIos,
      pageCount: 13,
      totalBytes: 30 * BYTES_PER_MB + 1,
    });
    expect(mobileOver.softWarnings).toEqual([
      {
        code: 'SCAN_PAGES',
        message: 'Over 12 scanned pages will process sequentially and may pressure device memory.',
      },
      {
        code: 'SCAN_TOTAL_SIZE',
        message: 'Large photo batch (> 30 MB) may be slow or pressure memory on this device.',
      },
    ]);
    expect(mobileOver.fatalFlags).toEqual({
      exceedsIosCanvasLimit: false,
      shouldClampCanvasEdge: false,
      clampMaxEdgePx: null,
      useArmoredTextBlock: false,
      exceedsLosslessBypassLimit: false,
    });
    expect(mobileOver.canProceedWithOverride).toBe(true);

    const desktopAtLimit = evaluateGuardrails(SCAN_GUARDRAIL_POLICY, {
      device: desktop,
      pageCount: 30,
      totalBytes: 100 * BYTES_PER_MB,
    });
    expect(desktopAtLimit.hasSoftWarning).toBe(false);

    const desktopOver = evaluateGuardrails(SCAN_GUARDRAIL_POLICY, {
      device: desktop,
      pageCount: 31,
      totalBytes: 100 * BYTES_PER_MB + 1,
    });
    expect(desktopOver.softWarnings).toEqual([
      {
        code: 'SCAN_PAGES',
        message: 'Over 30 scanned pages will process sequentially and may pressure device memory.',
      },
      {
        code: 'SCAN_TOTAL_SIZE',
        message: 'Large photo batch (> 100 MB) may be slow or pressure memory on this device.',
      },
    ]);
    expect(desktopOver.fatalFlags).toEqual({
      exceedsIosCanvasLimit: false,
      shouldClampCanvasEdge: false,
      clampMaxEdgePx: null,
      useArmoredTextBlock: false,
      exceedsLosslessBypassLimit: false,
    });
    expect(desktopOver.canProceedWithOverride).toBe(true);
  });
});
