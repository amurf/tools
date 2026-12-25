import { shallowRef } from 'vue';
import { SUITE_TOOLS, SUITE_TOOL_CATEGORIES, groupToolsByCategory } from '@suite/core';
import { cleanup, render, screen, waitFor, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { createMemoryHistory, createRouter } from 'vue-router';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import IndexCardOfflineAction from '../components/IndexCardOfflineAction.vue';
import type { OfflineAssetsManifest } from '../offline-warmup.ts';
import IndexPage from './IndexPage.vue';

vi.mock('../pwa.ts', () => ({
  usePwaState: () => ({
    offlineUi: shallowRef({ IndexCardOfflineAction }),
  }),
}));

function requestKey(req: RequestInfo | URL): string {
  if (typeof req === 'string') return req;
  return req instanceof URL ? req.href : req.url;
}

function stubOfflineCaches(manifest: OfflineAssetsManifest): {
  readonly fetchedUrls: string[];
} {
  const stores = new Map<string, Map<string, Response>>();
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

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function renderIndexPage() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: IndexPage },
      ...SUITE_TOOLS.map((tool) => ({ path: tool.route, component: { template: '<div />' } })),
    ],
  });
  await router.push('/');
  await router.isReady();
  return render(IndexPage, {
    global: {
      plugins: [router],
    },
  });
}

const EMPTY_MANIFEST: OfflineAssetsManifest = {
  version: 2,
  heavyThresholdBytes: 2 * 1024 * 1024,
  standard: { routes: [], assets: [], totalBytes: 0, tools: [] },
  heavy: [],
};

describe('IndexPage', () => {
  it('renders canonical Tool Category headings in order', async () => {
    stubOfflineCaches(EMPTY_MANIFEST);
    await renderIndexPage();

    const categoryHeadings = screen.getAllByRole('heading', { level: 2 });
    expect(categoryHeadings.map((el) => el.textContent.trim())).toEqual(
      SUITE_TOOL_CATEGORIES.map((category) => category.label),
    );
  });

  it('groups every registered Tool inside its category section with zero search chrome', async () => {
    stubOfflineCaches(EMPTY_MANIFEST);
    await renderIndexPage();

    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();

    for (const group of groupToolsByCategory()) {
      const region = screen.getByRole('region', { name: group.category.label });
      for (const tool of group.tools) {
        const link = within(region).getByRole('link', {
          name: new RegExp(tool.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
        });
        expect(link.getAttribute('href')).toBe(tool.route);
      }
    }
  });

  it('allows downloading an individual Tool offline directly from its card', async () => {
    const user = userEvent.setup();
    const manifest: OfflineAssetsManifest = {
      version: 2,
      heavyThresholdBytes: 2 * 1024 * 1024,
      standard: {
        routes: ['/lock', '/pdf'],
        assets: [
          { url: '/assets/tool-lock-1.js', bytes: 150 * 1024 },
          { url: '/assets/tool-pdf-1.js', bytes: 250 * 1024 },
        ],
        totalBytes: 400 * 1024,
        tools: [
          {
            toolId: 'lock',
            name: 'Secret Locker',
            route: '/lock',
            assets: [{ url: '/assets/tool-lock-1.js', bytes: 150 * 1024 }],
            binaryBytes: 0,
            totalBytes: 150 * 1024,
          },
          {
            toolId: 'pdf',
            name: 'PDF Organizer & Redactor',
            route: '/pdf',
            assets: [{ url: '/assets/tool-pdf-1.js', bytes: 250 * 1024 }],
            binaryBytes: 0,
            totalBytes: 250 * 1024,
          },
        ],
      },
      heavy: [],
    };
    const { fetchedUrls } = stubOfflineCaches(manifest);

    await renderIndexPage();

    const saveLockBtn = await screen.findByRole('button', {
      name: /save secret locker offline \(150\.0 KB\)/i,
    });
    await user.click(saveLockBtn);

    await waitFor(() => {
      expect(screen.getByLabelText(/secret locker available offline/i)).toBeTruthy();
    });
    expect(fetchedUrls).toContain('/lock');
    expect(fetchedUrls).toContain('/assets/tool-lock-1.js');
    expect(fetchedUrls).not.toContain('/pdf');
    expect(fetchedUrls).not.toContain('/assets/tool-pdf-1.js');
  });
});
