import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  BYTES_PER_MB,
  IOS_MAX_CANVAS_PIXELS,
  MOBILE_EDIT_MAX_EDGE_PX,
  evaluateGuardrails,
  type DeviceProfile,
  type HeavyAssetDescriptor,
} from '@suite/core';
import BgWorkbench from './BgWorkbench.vue';
import type { DecodedBgImage, ExportedCutoutBlob } from './bg-export.ts';
import type { BgInferenceRunner } from './bg-inference.ts';
import { BG_GUARDRAIL_POLICY } from './useBgWorkbench.ts';

const ROUTER_LINK_STUB = {
  stubs: {
    RouterLink: {
      props: ['to'],
      template: '<a :href="to"><slot /></a>',
    },
  },
};

function makeFakeDecodedImage(): DecodedBgImage {
  // 4x4 RGBA image: center 2x2 red subject, outer border blue background
  const rgba = new Uint8ClampedArray(4 * 4 * 4);
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) {
      const idx = (y * 4 + x) * 4;
      const isCenter = x >= 1 && x <= 2 && y >= 1 && y <= 2;
      rgba[idx] = isCenter ? 220 : 30;
      rgba[idx + 1] = isCenter ? 40 : 60;
      rgba[idx + 2] = isCenter ? 40 : 200;
      rgba[idx + 3] = 255;
    }
  }
  return {
    naturalWidth: 4,
    naturalHeight: 4,
    width: 4,
    height: 4,
    wasClamped: false,
    rgba,
  };
}

function makeFakeMask(): Uint8ClampedArray {
  const mask = new Uint8ClampedArray(4 * 4);
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) {
      mask[y * 4 + x] = x >= 1 && x <= 2 && y >= 1 && y <= 2 ? 240 : 10;
    }
  }
  return mask;
}

const TEST_DESCRIPTORS: readonly HeavyAssetDescriptor[] = [
  { url: '/assets/ort-wasm-simd-threaded.wasm', bytes: 12_361_745, label: 'ONNX Runtime WASM' },
  { url: '/assets/u2netp.onnx', bytes: 4_574_861, label: 'U2-Net-P segmentation model' },
];

function stubCacheStorage(preCachedUrls: readonly string[] = []): {
  readonly store: Map<string, Response>;
  readonly deleteMock: ReturnType<typeof vi.fn>;
} {
  const store = new Map<string, Response>();
  for (const url of preCachedUrls) {
    const body = url.endsWith('.wasm')
      ? new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])
      : new Uint8Array([1, 2, 3]);
    store.set(url, new Response(body, { status: 200 }));
  }
  const deleteMock = vi.fn(async (req: RequestInfo | URL) => {
    const key = typeof req === 'string' ? req : req instanceof URL ? req.href : req.url;
    return store.delete(key);
  });
  vi.stubGlobal('caches', {
    open: async () => ({
      match: async (req: RequestInfo | URL) => {
        const key = typeof req === 'string' ? req : req instanceof URL ? req.href : req.url;
        return store.get(key)?.clone();
      },
      put: async (req: RequestInfo | URL, res: Response) => {
        const key = typeof req === 'string' ? req : req instanceof URL ? req.href : req.url;
        store.set(key, res.clone());
      },
      delete: deleteMock,
    }),
  });
  return { store, deleteMock };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('BgWorkbench', () => {
  it('places Stage 1 HeavyAssetCue below FileDropzone with outline CTA when uncached online, and shows offline-uncached recovery alert when offline', async () => {
    stubCacheStorage([]);
    render(BgWorkbench, {
      props: {
        heavyAssets: TEST_DESCRIPTORS,
        isOfflineFn: () => false,
      },
      global: ROUTER_LINK_STUB,
    });

    const downloadBtn = await screen.findByRole('button', {
      name: /download model \(16\.15 MB\)/i,
    });
    const chooseBtn = screen.getByRole('button', { name: 'Choose image' });
    // Stage 1 HeavyAssetCue sits below FileDropzone with outline (non-primary) CTA
    expect(
      Boolean(chooseBtn.compareDocumentPosition(downloadBtn) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);
    expect(downloadBtn.className).toContain('bg-surface');
    expect(downloadBtn.className).not.toContain('bg-accent');

    cleanup();

    render(BgWorkbench, {
      props: {
        heavyAssets: TEST_DESCRIPTORS,
        isOfflineFn: () => true,
      },
      global: ROUTER_LINK_STUB,
    });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
    });
  });

  it('segments locally once, uses 4-choice backdrop, hides irrelevant Advanced sliders with v-if, and cleans up ObjectURLs on Reset', async () => {
    const user = userEvent.setup();
    stubCacheStorage(TEST_DESCRIPTORS.map((d) => d.url));

    const createdUrls: string[] = [];
    const revokedUrls: string[] = [];
    let seq = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      const url = `blob:bg-test-${++seq}`;
      createdUrls.push(url);
      return url;
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => {
      revokedUrls.push(url);
    });

    const segmentMock = vi.fn(async () => ({
      mask: makeFakeMask(),
      width: 4,
      height: 4,
    }));
    const cancelMock = vi.fn();
    const disposeMock = vi.fn();
    const runner: BgInferenceRunner = {
      segment: segmentMock,
      cancel: cancelMock,
      dispose: disposeMock,
    };

    const renderBlobMock = vi.fn(
      async (
        cutout: { width: number; height: number },
        opts: { format: string },
      ): Promise<ExportedCutoutBlob> => {
        const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
        const mime =
          opts.format === 'jpeg'
            ? 'image/jpeg'
            : opts.format === 'webp'
              ? 'image/webp'
              : 'image/png';
        return {
          blob: new Blob([bytes], { type: mime }),
          bytes,
          mime,
          width: cutout.width,
          height: cutout.height,
        };
      },
    );

    render(BgWorkbench, {
      props: {
        heavyAssets: TEST_DESCRIPTORS,
        isOfflineFn: () => false,
        inferenceRunner: runner,
        decodeImageFn: async () => makeFakeDecodedImage(),
        renderCutoutFn: renderBlobMock,
      },
    });

    const input = screen.getByLabelText('Choose image');
    const file = new File([new Uint8Array([1, 2, 3, 4])], 'portrait.png', { type: 'image/png' });
    await fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(segmentMock).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('button', { name: /download png/i })).toBeTruthy();
    });

    // WorkbenchHeader bottom hairline border
    const heading = screen.getByRole('heading', { level: 1, name: 'Background Remover' });
    expect(heading.closest('header')?.className).toContain('border-b');

    // Self-framed ActionExportBar with Reset button (no legacy -mx-4 outer wrapper)
    const resetBtn = screen.getByRole('button', { name: 'Reset' });
    const actionBar = resetBtn.parentElement;
    expect(actionBar?.className).toContain('-mx-5');
    expect(actionBar?.className).toContain('sticky');
    expect(actionBar?.parentElement?.className).not.toContain('-mx-4');

    // Single 4-choice Backdrop SegmentedControl (Transparent | White | Dark | Custom)
    const backdropGroup = screen.getByRole('radiogroup', { name: 'Backdrop' });
    const backdropRadios = within(backdropGroup)
      .getAllByRole('radio')
      .map((el) => el.textContent.trim());
    expect(backdropRadios).toEqual(['Transparent', 'White', 'Dark', 'Custom']);

    // Auto-trim margin lives inside collapsed Advanced InspectorDisclosure; irrelevant sliders hidden via v-if
    expect(screen.queryByRole('switch', { name: /auto-trim margin/i })).toBeNull();
    const advancedToggle = screen.getByRole('button', { name: /advanced/i });
    expect(advancedToggle.getAttribute('aria-expanded')).toBe('false');
    expect(advancedToggle.getAttribute('aria-controls')).toBeTruthy();
    await user.click(advancedToggle);
    expect(advancedToggle.getAttribute('aria-expanded')).toBe('true');

    const autoTrimSwitch = screen.getByRole('switch', { name: /auto-trim margin/i });
    expect(screen.queryByLabelText('Trim padding')).toBeNull();
    expect(screen.queryByLabelText('JPEG / WebP quality')).toBeNull();

    // Enabling Auto-trim reveals Trim padding slider
    await user.click(autoTrimSwitch);
    expect(screen.getByLabelText('Trim padding')).toBeTruthy();

    // Adjust threshold and switch backdrop to White -> recomputes preview without re-running inference
    const thresholdSlider = screen.getByLabelText('Mask threshold');
    await fireEvent.update(thresholdSlider, '65');

    await user.click(screen.getByRole('radio', { name: 'White' }));
    await waitFor(() => {
      expect(renderBlobMock.mock.calls.length).toBeGreaterThanOrEqual(2);
    });

    // JPEG is enabled on solid White backdrop and reveals JPEG / WebP quality slider
    const jpegRadio = screen.getByRole('radio', { name: 'JPEG' });
    expect(jpegRadio.hasAttribute('disabled')).toBe(false);
    await user.click(jpegRadio);
    expect(screen.getByRole('button', { name: /download jpeg/i })).toBeTruthy();
    expect(screen.getByLabelText('JPEG / WebP quality')).toBeTruthy();

    // Switching back to Transparent disables JPEG, reverts to PNG, and hides JPEG / WebP quality slider
    await user.click(screen.getByRole('radio', { name: 'Transparent' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /download png/i })).toBeTruthy();
    });
    expect(screen.queryByLabelText('JPEG / WebP quality')).toBeNull();

    // Inference must STILL have been called strictly once!
    expect(segmentMock).toHaveBeenCalledTimes(1);

    // Clicking Reset cancels worker, revokes all created ObjectURLs, and returns to Stage 1
    await user.click(resetBtn);
    expect(cancelMock).toHaveBeenCalled();
    expect(screen.getByText(/drop an image to remove its background/i)).toBeTruthy();
    expect(createdUrls.length).toBeGreaterThan(0);
    for (const url of createdUrls) {
      expect(revokedUrls).toContain(url);
    }
  });

  it('preserves active Stage 2 cutout on failed replacement decode, keeps export URL alive until next export/wipe, passes Promise<Blob> to ClipboardItem, and supports Stage 2 paste', async () => {
    const user = userEvent.setup();
    stubCacheStorage(TEST_DESCRIPTORS.map((d) => d.url));

    const revokedUrls: string[] = [];
    let seq = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:bg-keep-${++seq}`);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => {
      revokedUrls.push(url);
    });

    let shouldFailDecode = false;
    const decodeMock = vi.fn(async () => {
      if (shouldFailDecode) throw new Error('Corrupt image bytes');
      return makeFakeDecodedImage();
    });

    const segmentMock = vi.fn(async () => ({
      mask: makeFakeMask(),
      width: 4,
      height: 4,
    }));
    const runner: BgInferenceRunner = {
      segment: segmentMock,
      cancel: vi.fn(),
      dispose: vi.fn(),
    };

    const renderBlobMock = vi.fn(
      async (cutout: { width: number; height: number }): Promise<ExportedCutoutBlob> => {
        const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
        return {
          blob: new Blob([bytes], { type: 'image/png' }),
          bytes,
          mime: 'image/png',
          width: cutout.width,
          height: cutout.height,
        };
      },
    );

    const clipboardItems: Array<Record<string, unknown>> = [];
    const writeMock = vi.fn(async () => {});
    class FakeClipboardItem {
      readonly items: Record<string, unknown>;
      constructor(items: Record<string, unknown>) {
        this.items = items;
        clipboardItems.push(items);
      }
    }
    vi.stubGlobal('ClipboardItem', FakeClipboardItem);
    const origClipboardDesc = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { write: writeMock },
    });

    try {
      render(BgWorkbench, {
        props: {
          heavyAssets: TEST_DESCRIPTORS,
          isOfflineFn: () => false,
          inferenceRunner: runner,
          decodeImageFn: decodeMock,
          renderCutoutFn: renderBlobMock,
        },
        global: ROUTER_LINK_STUB,
      });

      const input = screen.getByLabelText('Choose image');
      const file1 = new File([new Uint8Array([1, 2, 3, 4])], 'good.png', { type: 'image/png' });
      await fireEvent.change(input, { target: { files: [file1] } });

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /download png/i })).toBeTruthy();
      });

      // Copy PNG passes a Promise<Blob> directly to ClipboardItem for Safari compatibility
      await user.click(screen.getByRole('button', { name: /copy png/i }));
      expect(writeMock).toHaveBeenCalledTimes(1);
      expect(clipboardItems[0]?.['image/png']).toBeInstanceOf(Promise);

      // Download PNG creates a new export ObjectURL and must NOT revoke it after 1500ms
      const seqBeforeDownload = seq;
      vi.useFakeTimers();
      try {
        await fireEvent.click(screen.getByRole('button', { name: /download png/i }));
        await vi.advanceTimersByTimeAsync(1500);
        expect(seq).toBeGreaterThan(seqBeforeDownload);
        const exportUrl = `blob:bg-keep-${seq}`;
        expect(revokedUrls).not.toContain(exportUrl);
      } finally {
        vi.useRealTimers();
      }

      // Attempt replacing with a corrupt image -> active Stage 2 cutout and preview URLs remain intact!
      const revokedBeforeBad = revokedUrls.length;
      shouldFailDecode = true;
      const badFile = new File([new Uint8Array([0])], 'corrupt.png', { type: 'image/png' });
      const replaceInput = screen.getByLabelText('Replace image');
      await fireEvent.change(replaceInput, { target: { files: [badFile] } });

      await waitFor(() => {
        expect(screen.getByRole('alert').textContent).toContain('Corrupt image bytes');
      });
      expect(revokedUrls.length).toBe(revokedBeforeBad);
      expect(screen.getByRole('button', { name: /download png/i })).toBeTruthy();

      // Pasting a valid image in Stage 2 loads it and runs segmentation again
      shouldFailDecode = false;
      const pastedFile = new File([new Uint8Array([5, 6, 7, 8])], 'pasted.png', {
        type: 'image/png',
      });
      const pasteEvent = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, 'clipboardData', {
        value: {
          files: [],
          items: [{ kind: 'file', type: 'image/png', getAsFile: () => pastedFile }],
        },
      });
      window.dispatchEvent(pasteEvent);

      await waitFor(() => {
        expect(segmentMock).toHaveBeenCalledTimes(2);
      });
    } finally {
      if (origClipboardDesc) {
        Object.defineProperty(navigator, 'clipboard', origClipboardDesc);
      } else {
        Reflect.deleteProperty(navigator, 'clipboard');
      }
    }
  });

  it('passes forceRefresh on HeavyAssetCue Retry to evict corrupt cached entries', async () => {
    const user = userEvent.setup();
    const { deleteMock } = stubCacheStorage([]);

    let offline = true;
    const wasmBytes = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        return new Response(url.endsWith('.wasm') ? wasmBytes : new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { 'Content-Type': 'application/octet-stream' },
        });
      }),
    );

    render(BgWorkbench, {
      props: {
        heavyAssets: TEST_DESCRIPTORS,
        isOfflineFn: () => offline,
      },
      global: ROUTER_LINK_STUB,
    });

    const retryBtn = await screen.findByRole('button', { name: 'Retry' });
    offline = false;
    await user.click(retryBtn);

    await waitFor(() => {
      expect(deleteMock).toHaveBeenCalledTimes(TEST_DESCRIPTORS.length);
    });
  });

  it('keeps primary CTA variant on Stage 2 HeavyAssetCue when an image is loaded while offline', async () => {
    stubCacheStorage([]);
    render(BgWorkbench, {
      props: {
        heavyAssets: TEST_DESCRIPTORS,
        isOfflineFn: () => true,
        decodeImageFn: async () => makeFakeDecodedImage(),
      },
      global: ROUTER_LINK_STUB,
    });

    // Stage 1 Retry uses outline variant
    const stage1Retry = await screen.findByRole('button', { name: 'Retry' });
    expect(stage1Retry.className).toContain('bg-surface');
    expect(stage1Retry.className).not.toContain('bg-accent');

    // Load an image -> transitions to Stage 2 where HeavyAssetCue promotes CTA to primary
    const input = screen.getByLabelText('Choose image');
    const file = new File([new Uint8Array([1, 2, 3, 4])], 'offline.png', { type: 'image/png' });
    await fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      const stage2Retry = screen.getByRole('button', { name: 'Retry' });
      expect(stage2Retry.className).toContain('bg-accent');
    });
  });
});

describe('BG_GUARDRAIL_POLICY', () => {
  const mobileIos: DeviceProfile = { isMobile: true, isIosSafari: true };
  const desktop: DeviceProfile = { isMobile: false, isIosSafari: false };

  it('verifies mobile/desktop megapixel and size thresholds, messages, and mobile-clamp-edge-or-pixels fatal flags', () => {
    const mobileAtLimit = evaluateGuardrails(BG_GUARDRAIL_POLICY, {
      device: mobileIos,
      totalBytes: 20 * BYTES_PER_MB,
      imageWidth: 4000,
      imageHeight: 3000,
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

    const mobileOverSoft = evaluateGuardrails(BG_GUARDRAIL_POLICY, {
      device: mobileIos,
      totalBytes: 20 * BYTES_PER_MB + 1,
      imageWidth: 4000,
      imageHeight: 3001,
    });
    expect(mobileOverSoft.softWarnings).toEqual([
      {
        code: 'BG_MEGAPIXELS',
        message: 'High-resolution image (> 12 MP) may require scaling on this device.',
      },
      {
        code: 'BG_SIZE',
        message: 'Large image file (> 20 MB) may pressure browser memory.',
      },
    ]);
    expect(mobileOverSoft.fatalFlags.shouldClampCanvasEdge).toBe(false);
    expect(mobileOverSoft.fatalFlags.clampMaxEdgePx).toBeNull();
    expect(mobileOverSoft.canProceedWithOverride).toBe(true);

    // Exact 4096x4096 boundary equals IOS_MAX_CANVAS_PIXELS and does not clamp
    expect(4096 * 4096).toBe(IOS_MAX_CANVAS_PIXELS);
    const mobileAtClampEdge = evaluateGuardrails(BG_GUARDRAIL_POLICY, {
      device: mobileIos,
      imageWidth: MOBILE_EDIT_MAX_EDGE_PX,
      imageHeight: MOBILE_EDIT_MAX_EDGE_PX,
    });
    expect(mobileAtClampEdge.fatalFlags.shouldClampCanvasEdge).toBe(false);
    expect(mobileAtClampEdge.fatalFlags.clampMaxEdgePx).toBeNull();

    // Exceeding max edge clamps on mobile even when total pixels are under 12 MP
    const mobileEdgeClamp = evaluateGuardrails(BG_GUARDRAIL_POLICY, {
      device: mobileIos,
      imageWidth: MOBILE_EDIT_MAX_EDGE_PX + 1,
      imageHeight: 1000,
    });
    expect(mobileEdgeClamp.hasSoftWarning).toBe(false);
    expect(mobileEdgeClamp.fatalFlags).toEqual({
      exceedsIosCanvasLimit: false,
      shouldClampCanvasEdge: true,
      clampMaxEdgePx: MOBILE_EDIT_MAX_EDGE_PX,
      useArmoredTextBlock: false,
      exceedsLosslessBypassLimit: false,
    });
    expect(mobileEdgeClamp.canProceedWithOverride).toBe(true);

    // Exceeding iOS pixel budget also sets mobile clamp (never hard-blocking exceedsIosCanvasLimit)
    const mobilePixelsClamp = evaluateGuardrails(BG_GUARDRAIL_POLICY, {
      device: mobileIos,
      imageWidth: 5000,
      imageHeight: 4000,
    });
    expect(5000 * 4000).toBeGreaterThan(IOS_MAX_CANVAS_PIXELS);
    expect(mobilePixelsClamp.fatalFlags.shouldClampCanvasEdge).toBe(true);
    expect(mobilePixelsClamp.fatalFlags.clampMaxEdgePx).toBe(MOBILE_EDIT_MAX_EDGE_PX);
    expect(mobilePixelsClamp.fatalFlags.exceedsIosCanvasLimit).toBe(false);
    expect(mobilePixelsClamp.canProceedWithOverride).toBe(true);

    const desktopAtLimit = evaluateGuardrails(BG_GUARDRAIL_POLICY, {
      device: desktop,
      totalBytes: 50 * BYTES_PER_MB,
      imageWidth: 8000,
      imageHeight: 5000,
    });
    expect(desktopAtLimit.hasSoftWarning).toBe(false);
    expect(desktopAtLimit.fatalFlags.shouldClampCanvasEdge).toBe(false);
    expect(desktopAtLimit.fatalFlags.clampMaxEdgePx).toBeNull();

    const desktopOver = evaluateGuardrails(BG_GUARDRAIL_POLICY, {
      device: desktop,
      totalBytes: 50 * BYTES_PER_MB + 1,
      imageWidth: 8000,
      imageHeight: 5001,
    });
    expect(desktopOver.softWarnings).toEqual([
      {
        code: 'BG_MEGAPIXELS',
        message: 'High-resolution image (> 40 MP) may require scaling on this device.',
      },
      {
        code: 'BG_SIZE',
        message: 'Large image file (> 50 MB) may pressure browser memory.',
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
