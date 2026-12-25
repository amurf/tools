import { cleanup, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import type { OfflineAssetsManifest } from '../offline-warmup.ts';
import ToolOfflineCue from './ToolOfflineCue.vue';

function requestKey(req: RequestInfo | URL): string {
  if (typeof req === 'string') return req;
  return req instanceof URL ? req.href : req.url;
}

function stubBrowserCacheAndFetch(
  manifest: OfflineAssetsManifest,
  initialPages: Readonly<Record<string, Response>> = {},
  initialAssets: Readonly<Record<string, Response>> = {},
): {
  readonly fetchedUrls: string[];
} {
  const stores = new Map<string, Map<string, Response>>([
    ['suite-tool-pages', new Map(Object.entries(initialPages))],
    ['suite-lazy-assets', new Map(Object.entries(initialAssets))],
  ]);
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
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    }),
  );

  return { fetchedUrls };
}

const MANIFEST: OfflineAssetsManifest = {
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

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ToolOfflineCue', () => {
  it('saves only the active Tool offline when clicked and updates to Offline ready', async () => {
    const user = userEvent.setup();
    const { fetchedUrls } = stubBrowserCacheAndFetch(MANIFEST);

    render(ToolOfflineCue, { props: { toolId: 'pdf' } });

    const saveBtn = await screen.findByRole('button', {
      name: /save pdf organizer & redactor offline \(200\.0 KB\)/i,
    });
    await user.click(saveBtn);

    await waitFor(() => {
      const badge = screen.getByLabelText(/pdf organizer & redactor offline ready/i);
      expect(badge.textContent.trim()).toBe('Offline ready');
    });
    expect(fetchedUrls).toContain('/pdf');
    expect(fetchedUrls).toContain('/assets/tool-pdf-1.js');
    expect(fetchedUrls).not.toContain('/lock');
    expect(fetchedUrls).not.toContain('/assets/tool-lock-1.js');
  });

  it('shows Offline ready immediately when the Tool is already cached', async () => {
    stubBrowserCacheAndFetch(
      MANIFEST,
      { '/lock': new Response('<html>lock</html>', { status: 200 }) },
      { '/assets/tool-lock-1.js': new Response('console.log(1)', { status: 200 }) },
    );

    render(ToolOfflineCue, { props: { toolId: 'lock' } });

    await waitFor(() => {
      const badge = screen.getByLabelText(/secret locker offline ready/i);
      expect(badge.textContent.trim()).toBe('Offline ready');
    });
  });
});
