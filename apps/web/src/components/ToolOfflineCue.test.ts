import { cleanup, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import type { OfflineAssetsManifest } from '../offline-store.ts';
import { stubOfflineBrowserEnv } from '../test-utils/memory-cache.ts';
import ToolOfflineCue from './ToolOfflineCue.vue';

const MANIFEST: OfflineAssetsManifest = {
  version: 3,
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
    const { fetchedUrls } = stubOfflineBrowserEnv(MANIFEST);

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
    stubOfflineBrowserEnv(
      MANIFEST,
      { '/assets/tool-lock-1.js': new Response('console.log(1)', { status: 200 }) },
      {
        '/lock': new Response('<html>lock</html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        }),
      },
    );

    render(ToolOfflineCue, { props: { toolId: 'lock' } });

    await waitFor(() => {
      const badge = screen.getByLabelText(/secret locker offline ready/i);
      expect(badge.textContent.trim()).toBe('Offline ready');
    });
  });
});
