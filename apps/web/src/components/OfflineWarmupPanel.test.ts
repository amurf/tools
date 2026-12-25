import { cleanup, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import OfflineWarmupPanel from './OfflineWarmupPanel.vue';
import type { OfflineAssetsManifest } from '../offline-warmup.ts';

function requestKey(req: RequestInfo | URL): string {
  if (typeof req === 'string') return req;
  return req instanceof URL ? req.href : req.url;
}

function stubBrowserCacheAndFetch(
  manifest: OfflineAssetsManifest,
  initialAssets: Readonly<Record<string, Response>> = {},
  initialPages: Readonly<Record<string, Response>> = {},
): {
  readonly fetchedUrls: string[];
} {
  const stores = new Map<string, Map<string, Response>>();
  if (Object.keys(initialAssets).length > 0) {
    stores.set('suite-lazy-assets', new Map(Object.entries(initialAssets)));
  }
  if (Object.keys(initialPages).length > 0) {
    stores.set('suite-tool-pages', new Map(Object.entries(initialPages)));
  }
  const fetchedUrls: string[] = [];

  const cacheStorage: CacheStorage = {
    open: async (name: string) => {
      let store = stores.get(name);
      if (!store) {
        store = new Map();
        stores.set(name, store);
      }
      return {
        match: async (req: RequestInfo | URL) => store.get(requestKey(req))?.clone(),
        put: async (req: RequestInfo | URL, res: Response) => {
          store.set(requestKey(req), res.clone());
        },
        add: async () => {},
        addAll: async () => {},
        delete: async () => true,
        keys: async () => [...store.keys()].map((url) => new Request(`http://localhost${url}`)),
        matchAll: async () => [],
      };
    },
    has: async () => true,
    delete: async () => true,
    keys: async () => [...stores.keys()],
    match: async () => undefined,
  };

  vi.stubGlobal('caches', cacheStorage);
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input) => {
      const url = requestKey(input);
      fetchedUrls.push(url);
      if (url === '/offline-assets.json') {
        return new Response(JSON.stringify(manifest), { status: 200 });
      }
      const body = url.endsWith('.wasm')
        ? new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])
        : new Uint8Array([1, 2, 3]);
      return new Response(body, { status: 200 });
    }),
  );

  return { fetchedUrls };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('OfflineWarmupPanel', () => {
  it('warms standard tools cleanly and omits the Heavy Assets section when no heavy tools exist', async () => {
    const manifest: OfflineAssetsManifest = {
      version: 2,
      heavyThresholdBytes: 2 * 1024 * 1024,
      standard: {
        routes: ['/pdf', '/compress', '/edit', '/lock'],
        assets: [{ url: '/assets/tool-pdf-1.js', bytes: 100_000 }],
        totalBytes: 100_000,
        tools: [],
      },
      heavy: [],
    };
    stubBrowserCacheAndFetch(manifest);

    render(OfflineWarmupPanel);

    await waitFor(() => {
      expect(
        screen.getByText(/all 4 tools, workers, and wasm modules are cached locally/i),
      ).toBeTruthy();
    });
    expect(screen.queryByText(/optional heavy offline tools/i)).toBeNull();
  });

  it('caches only Standard Tools by default and offers explicit opt-in Heavy Asset warm-up with exact MB totals', async () => {
    const user = userEvent.setup();
    const manifest: OfflineAssetsManifest = {
      version: 2,
      heavyThresholdBytes: 2 * 1024 * 1024,
      standard: {
        routes: ['/pdf', '/compress', '/edit', '/lock'],
        assets: [{ url: '/assets/tool-pdf-1.js', bytes: 100_000 }],
        totalBytes: 100_000,
        tools: [],
      },
      heavy: [
        {
          toolId: 'bg',
          name: 'Background Remover',
          route: '/bg',
          assets: [
            { url: '/assets/ort-wasm-simd.wasm', bytes: 10 * 1024 * 1024 },
            { url: '/assets/u2netp-int8.onnx', bytes: 4.5 * 1024 * 1024 },
          ],
          binaryBytes: 14.5 * 1024 * 1024,
          totalBytes: 14.5 * 1024 * 1024,
        },
        {
          toolId: 'ocr',
          name: 'Text Extractor (OCR)',
          route: '/ocr',
          assets: [
            { url: '/assets/tesseract-lstm.wasm', bytes: 2.5 * 1024 * 1024 },
            { url: '/assets/eng_fast.traineddata', bytes: 1.5 * 1024 * 1024 },
          ],
          binaryBytes: 4 * 1024 * 1024,
          totalBytes: 4 * 1024 * 1024,
        },
      ],
    };
    const { fetchedUrls } = stubBrowserCacheAndFetch(manifest);

    render(OfflineWarmupPanel);

    await waitFor(() => {
      expect(
        screen.getByText(/all 4 standard tools, workers, and wasm modules are cached locally/i),
      ).toBeTruthy();
    });

    // Heavy assets MUST NOT have been fetched automatically
    expect(fetchedUrls).not.toContain('/bg');
    expect(fetchedUrls).not.toContain('/assets/u2netp-int8.onnx');
    expect(fetchedUrls).not.toContain('/ocr');

    // Heavy opt-in section displays exact MB totals
    expect(screen.getByText(/optional heavy offline tools/i)).toBeTruthy();
    expect(screen.getByText(/opt-in ml & ocr models/i).textContent).toContain('18.50 MB');
    expect(screen.getByRole('button', { name: /download all heavy \(18\.50 MB\)/i })).toBeTruthy();
    expect(screen.getByText('Background Remover')).toBeTruthy();
    expect(screen.getByText('Text Extractor (OCR)')).toBeTruthy();

    // Opt in to Background Remover only
    await user.click(
      screen.getByRole('button', { name: /download background remover \(14\.50 MB\)/i }),
    );

    await waitFor(() => {
      expect(
        screen.getByRole('status', { name: /background remover cached offline/i }),
      ).toBeTruthy();
    });
    expect(fetchedUrls).toContain('/bg');
    expect(fetchedUrls).toContain('/assets/u2netp-int8.onnx');
    expect(fetchedUrls).not.toContain('/ocr');
  });

  it('detects already-cached heavy tools on mount and reports bulk progress in Download all heavy', async () => {
    const user = userEvent.setup();
    const manifest: OfflineAssetsManifest = {
      version: 2,
      heavyThresholdBytes: 2 * 1024 * 1024,
      standard: {
        routes: ['/pdf'],
        assets: [{ url: '/assets/tool-pdf-1.js', bytes: 100_000 }],
        totalBytes: 100_000,
        tools: [],
      },
      heavy: [
        {
          toolId: 'bg',
          name: 'Background Remover',
          route: '/bg',
          assets: [
            { url: '/assets/ort-wasm-simd.wasm', bytes: 10 * 1024 * 1024 },
            { url: '/assets/u2netp-int8.onnx', bytes: 4.5 * 1024 * 1024 },
          ],
          binaryBytes: 14.5 * 1024 * 1024,
          totalBytes: 14.5 * 1024 * 1024,
        },
        {
          toolId: 'ocr',
          name: 'Text Extractor (OCR)',
          route: '/ocr',
          assets: [
            { url: '/assets/tesseract-lstm.wasm', bytes: 2.5 * 1024 * 1024 },
            { url: '/assets/eng_fast.traineddata', bytes: 1.5 * 1024 * 1024 },
          ],
          binaryBytes: 4 * 1024 * 1024,
          totalBytes: 4 * 1024 * 1024,
        },
      ],
    };

    stubBrowserCacheAndFetch(
      manifest,
      {
        '/assets/ort-wasm-simd.wasm': new Response(new Uint8Array([0x00, 0x61, 0x73, 0x6d]), {
          status: 200,
        }),
        '/assets/u2netp-int8.onnx': new Response(new Uint8Array([1, 2, 3]), { status: 200 }),
      },
      {
        '/bg': new Response('<html>bg</html>', { status: 200 }),
      },
    );

    render(OfflineWarmupPanel);

    // Already-cached Background Remover should immediately show cached offline on mount
    await waitFor(() => {
      expect(
        screen.getByRole('status', { name: /background remover cached offline/i }),
      ).toBeTruthy();
    });
    expect(
      screen.queryByRole('status', { name: /text extractor \(ocr\) cached offline/i }),
    ).toBeNull();

    // Clicking Download all heavy shows bulk progress + Cancel all, then caches the remaining heavy tool
    let releaseOcrAsset!: () => void;
    const baseFetch = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        if (requestKey(input) === '/assets/eng_fast.traineddata') {
          await new Promise<void>((resolve) => {
            releaseOcrAsset = resolve;
          });
        }
        return baseFetch(input, init);
      }),
    );

    await user.click(screen.getByRole('button', { name: /download all heavy/i }));
    expect(await screen.findByRole('button', { name: /cancel all/i })).toBeTruthy();

    releaseOcrAsset();
    await waitFor(() => {
      expect(
        screen.getByRole('status', { name: /text extractor \(ocr\) cached offline/i }),
      ).toBeTruthy();
    });
  });

  it('shows cancelled state instead of error when standard warm-up is aborted mid-asset', async () => {
    const user = userEvent.setup();
    const manifest: OfflineAssetsManifest = {
      version: 2,
      heavyThresholdBytes: 2 * 1024 * 1024,
      standard: {
        routes: ['/pdf'],
        assets: [{ url: '/assets/tool-pdf-1.js', bytes: 100_000 }],
        totalBytes: 100_000,
        tools: [],
      },
      heavy: [],
    };
    stubBrowserCacheAndFetch(manifest);

    // Override fetch so /assets/tool-pdf-1.js hangs until aborted
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const url = requestKey(input);
        if (url === '/offline-assets.json') {
          return new Response(JSON.stringify(manifest), { status: 200 });
        }
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      }),
    );

    render(OfflineWarmupPanel);

    const cancelBtn = await screen.findByRole('button', { name: /cancel/i });
    await user.click(cancelBtn);

    await waitFor(() => {
      expect(screen.getByText(/offline download cancelled/i)).toBeTruthy();
    });
  });

  it('supports picking and downloading individual standard tools when autoStart is false', async () => {
    const user = userEvent.setup();
    const manifest: OfflineAssetsManifest = {
      version: 2,
      heavyThresholdBytes: 2 * 1024 * 1024,
      standard: {
        routes: ['/pdf', '/lock'],
        assets: [
          { url: '/assets/tool-pdf-1.js', bytes: 200 * 1024 },
          { url: '/assets/tool-lock-1.js', bytes: 120 * 1024 },
        ],
        totalBytes: 320 * 1024,
        tools: [
          {
            toolId: 'pdf',
            name: 'PDF Organizer & Redactor',
            route: '/pdf',
            assets: [{ url: '/assets/tool-pdf-1.js', bytes: 200 * 1024 }],
            binaryBytes: 0,
            totalBytes: 200 * 1024,
          },
          {
            toolId: 'lock',
            name: 'Secret Locker',
            route: '/lock',
            assets: [{ url: '/assets/tool-lock-1.js', bytes: 120 * 1024 }],
            binaryBytes: 0,
            totalBytes: 120 * 1024,
          },
        ],
      },
      heavy: [],
    };
    const { fetchedUrls } = stubBrowserCacheAndFetch(manifest);

    render(OfflineWarmupPanel, { props: { autoStart: false } });

    const lockBtn = await screen.findByRole('button', {
      name: /download secret locker \(120\.0 KB\)/i,
    });
    expect(fetchedUrls).toEqual(['/offline-assets.json']);

    await user.click(lockBtn);

    await waitFor(() => {
      expect(screen.getByRole('status', { name: /secret locker cached offline/i })).toBeTruthy();
    });
    expect(fetchedUrls).toContain('/lock');
    expect(fetchedUrls).toContain('/assets/tool-lock-1.js');
    expect(fetchedUrls).not.toContain('/pdf');
    expect(fetchedUrls).not.toContain('/assets/tool-pdf-1.js');
  });
});
