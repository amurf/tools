import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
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
    createScanWorkerRunner: () => ({
      isRunning: () => false,
      process: (
        request: ScanWorkerRequest,
        options?: { readonly onProgress?: (progress: number) => void },
      ): Promise<ScanWorkerResult> => workerProcessMock(request, options),
      cancel: (): void => {
        workerCancelMock();
      },
      dispose: (): void => {
        workerDisposeMock();
      },
    }),
  };
});

import ScanWorkbench from './ScanWorkbench.vue';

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
  });

  it('exposes gallery picker and mobile camera capture trigger in Stage 1, handles multi-page workflow, filters, export, and 1-click Reset', async () => {
    const user = userEvent.setup();
    render(ScanWorkbench);

    expect(
      screen.getByRole('heading', { level: 1, name: 'Document & Receipt Scanner' }),
    ).toBeTruthy();

    // Direct camera input has capture="environment" without getUserMedia
    const cameraInput = screen.getByLabelText('Scan with camera');
    expect(cameraInput.getAttribute('capture')).toBe('environment');
    expect(cameraInput.getAttribute('accept')).toBe('image/*');

    // Upload 2 synthetic photos via dropzone file input
    const photoInput = screen.getByLabelText('Choose photos');
    const photo1 = new File([new Uint8Array([1, 2, 3])], 'receipt-1.jpg', { type: 'image/jpeg' });
    const photo2 = new File([new Uint8Array([4, 5, 6])], 'receipt-2.jpg', { type: 'image/jpeg' });
    await fireEvent.change(photoInput, { target: { files: [photo1, photo2] } });

    await waitFor(() => {
      expect(screen.getByText(/2 pages · Document B&W/i)).toBeTruthy();
    });
    expect(screen.getByRole('img', { name: /perspective corner editor for page 1/i })).toBeTruthy();

    // Switch filter mode to Clean Grayscale
    await user.click(screen.getByRole('radio', { name: 'Clean Grayscale' }));
    expect(screen.getByText(/2 pages · Clean Grayscale/i)).toBeTruthy();

    // Progressive disclosure: Advanced starts collapsed and reveals page ratios on click
    const advancedBtn = screen.getByRole('button', { name: /advanced/i });
    expect(advancedBtn.getAttribute('aria-expanded')).toBe('false');
    await user.click(advancedBtn);
    expect(advancedBtn.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('radio', { name: 'Receipt' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'ID Card' })).toBeTruthy();

    // Trigger 1-click multi-page PDF export
    await user.click(screen.getByRole('button', { name: /export pdf \(2\)/i }));
    await waitFor(() => {
      expect(exportPdfMock).toHaveBeenCalledTimes(1);
    });
    expect(workerProcessMock).toHaveBeenCalledTimes(2);

    // Remove page 2 -> queue drops to 1 page
    await user.click(screen.getByRole('button', { name: 'Remove page 2' }));
    expect(screen.getByText(/1 page · Clean Grayscale/i)).toBeTruthy();

    // 1-click Reset disposes ephemeral worker and returns to Stage 1
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(workerDisposeMock).toHaveBeenCalled();
    expect(screen.getByText('Drop document or receipt photos')).toBeTruthy();
  });
});
