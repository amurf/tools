import { shallowRef } from 'vue';
import { SUITE_TOOLS } from '@suite/core';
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

describe('IndexPage', () => {
  it('renders static Tool Category headings and omits empty categories', async () => {
    await renderIndexPage();

    const categoryHeadings = screen.getAllByRole('heading', { level: 2 });
    expect(categoryHeadings.map((el) => el.textContent.trim())).toEqual([
      'PDF',
      'Documents & Text',
      'Images & Photos',
      'Video',
      'Privacy & Security',
    ]);
  });

  it('groups each Tool inside its category section with its summary and zero search chrome', async () => {
    await renderIndexPage();

    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();

    const pdfRegion = screen.getByRole('region', { name: 'PDF' });
    expect(within(pdfRegion).getByRole('link', { name: /PDF Organizer & Redactor/i })).toBeTruthy();
    expect(within(pdfRegion).getByRole('link', { name: /PDF to Image/i })).toBeTruthy();
    expect(within(pdfRegion).getByText(/rasterize-redact PDFs/i)).toBeTruthy();
    expect(within(pdfRegion).getByRole('link', { name: /PDF to Markdown/i })).toBeTruthy();
    expect(
      within(pdfRegion).getByRole('link', { name: /PDF Signer & Date Stamper/i }),
    ).toBeTruthy();
    expect(within(pdfRegion).getByRole('link', { name: /PDF Form Filler/i })).toBeTruthy();

    const documentsRegion = screen.getByRole('region', { name: 'Documents & Text' });
    expect(
      within(documentsRegion).getByRole('link', { name: /Invoice & Receipt Generator/i }),
    ).toBeTruthy();
    expect(
      within(documentsRegion).getByRole('link', { name: /Resume \/ CV Builder/i }),
    ).toBeTruthy();

    const imagesRegion = screen.getByRole('region', { name: 'Images & Photos' });
    expect(
      within(imagesRegion).getByRole('link', { name: /Image Compress & Convert/i }),
    ).toBeTruthy();
    expect(
      within(imagesRegion).getByRole('link', { name: /Image Editor & Redactor/i }),
    ).toBeTruthy();
    expect(
      within(imagesRegion).getByRole('link', { name: /Document & Receipt Scanner/i }),
    ).toBeTruthy();

    const videoRegion = screen.getByRole('region', { name: 'Video' });
    expect(within(videoRegion).getByRole('link', { name: /Video to GIF & Frames/i })).toBeTruthy();
    expect(
      within(videoRegion).getByRole('link', { name: /Video Trimmer & Compressor/i }),
    ).toBeTruthy();

    const privacyRegion = screen.getByRole('region', { name: 'Privacy & Security' });
    expect(within(privacyRegion).getByRole('link', { name: /Secret Locker/i })).toBeTruthy();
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
