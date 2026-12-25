import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import type { HeavyAssetDescriptor } from '@suite/core';
import BgWorkbench from './BgWorkbench.vue';
import type { DecodedBgImage, ExportedCutoutBlob } from './bg-export.ts';
import type { BgInferenceRunner } from './bg-inference.ts';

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
  it('shows HeavyAssetCue with combined MB download size when uncached online, and offline-uncached recovery alert when offline', async () => {
    stubCacheStorage([]);
    render(BgWorkbench, {
      props: {
        heavyAssets: TEST_DESCRIPTORS,
        isOfflineFn: () => false,
      },
      global: ROUTER_LINK_STUB,
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /download model \(16\.15 MB\)/i })).toBeTruthy();
    });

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

  it('segments locally once, refines threshold/feather/backdrop without re-running inference, and cleans up ObjectURLs on Wipe', async () => {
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

    // Adjust threshold and switch backdrop to White -> recomputes preview without re-running inference
    const thresholdSlider = screen.getByLabelText('Mask threshold');
    await fireEvent.update(thresholdSlider, '65');

    await user.click(screen.getByRole('radio', { name: 'White' }));
    await waitFor(() => {
      expect(renderBlobMock.mock.calls.length).toBeGreaterThanOrEqual(2);
    });

    // JPEG is enabled on solid White backdrop
    const jpegRadio = screen.getByRole('radio', { name: 'JPEG' });
    expect(jpegRadio.hasAttribute('disabled')).toBe(false);
    await user.click(jpegRadio);
    expect(screen.getByRole('button', { name: /download jpeg/i })).toBeTruthy();

    // Switching back to Transparent disables JPEG and reverts to PNG
    await user.click(screen.getByRole('radio', { name: 'Transparent' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /download png/i })).toBeTruthy();
    });

    // Inference must STILL have been called strictly once!
    expect(segmentMock).toHaveBeenCalledTimes(1);

    // Clicking Wipe cancels worker, revokes all created ObjectURLs, and returns to Stage 1
    await user.click(screen.getByRole('button', { name: 'Wipe' }));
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
});
