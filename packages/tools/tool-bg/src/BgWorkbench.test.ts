import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import type { HeavyAssetDescriptor } from '@suite/core';
import BgWorkbench from './BgWorkbench.vue';
import type { DecodedBgImage, ExportedCutoutBlob } from './bg-export.ts';
import type { BgInferenceRunner } from './bg-inference.ts';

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

function stubCacheStorage(preCachedUrls: readonly string[] = []): void {
  const store = new Map<string, Response>();
  for (const url of preCachedUrls) {
    store.set(url, new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
  }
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
    }),
  });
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
    for (const url of createdUrls) {
      expect(revokedUrls).toContain(url);
    }
  });
});
