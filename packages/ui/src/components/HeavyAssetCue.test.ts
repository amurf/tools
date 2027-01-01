import { computed, ref } from 'vue';
import { cleanup, render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { createMemoryHistory, createRouter } from 'vue-router';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import type { HeavyAssetLoadState } from '@tools/core';
import type { UseHeavyAssetsController } from '../composables/useHeavyAssets.ts';
import HeavyAssetCue from './HeavyAssetCue.vue';

afterEach(() => {
  cleanup();
});

function makeController(opts: {
  state?: HeavyAssetLoadState;
  totalBytes?: number;
  progress?: number | null;
  errorMessage?: string;
}): UseHeavyAssetsController {
  const state = ref<HeavyAssetLoadState>(opts.state ?? 'idle');
  const progress = ref<number | null>(opts.progress ?? null);
  const errorMessage = ref(opts.errorMessage ?? '');
  const totalBytes = computed(() => opts.totalBytes ?? 14_500_000);
  return {
    state,
    progress,
    errorMessage,
    totalBytes,
    checkCache: vi.fn(async () => state.value === 'ready'),
    ensureReady: vi.fn(async () => true),
    download: vi.fn(async () => true),
    cancel: vi.fn(),
    handleError: vi.fn(() => false),
    markOfflineUncached: vi.fn(),
    markError: vi.fn(),
  };
}

async function createTestRouter() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/about', component: { template: '<div />' } },
    ],
  });
  await router.push('/');
  await router.isReady();
  return router;
}

describe('HeavyAssetCue', () => {
  it('shows transparent one-time download size and delegates download directly to controller when unhandled', async () => {
    const user = userEvent.setup();
    const controller = makeController({ state: 'idle', totalBytes: 14_500_000 });
    render(HeavyAssetCue, {
      props: {
        controller,
        assetLabel: 'Background removal model',
      },
    });

    expect(screen.getByText(/background removal model/i)).toBeTruthy();
    expect(screen.getByText(/one-time local download/i).textContent).toContain('13.83 MB');

    await user.click(screen.getByRole('button', { name: /download model \(13\.83 MB\)/i }));
    expect(controller.download).toHaveBeenCalledTimes(1);
  });

  it('shows download progress with Cancel action while downloading', async () => {
    const user = userEvent.setup();
    const controller = makeController({
      state: 'downloading',
      totalBytes: 4_200_000,
      progress: 42,
    });
    render(HeavyAssetCue, {
      props: {
        controller,
        assetLabel: 'English OCR model',
      },
    });

    expect(screen.getByRole('status').textContent).toContain('42%');
    await user.click(screen.getByRole('button', { name: /cancel/i }));
    expect(controller.cancel).toHaveBeenCalledTimes(1);
  });

  it('renders calm SPEC §5.2 offline recovery banner with Retry and SPA About RouterLink when uncached offline', async () => {
    const user = userEvent.setup();
    const router = await createTestRouter();
    const controller = makeController({ state: 'offline-uncached', totalBytes: 14_500_000 });
    render(HeavyAssetCue, {
      props: {
        controller,
        assetLabel: 'Background removal model',
      },
      global: {
        plugins: [router],
      },
    });

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('one-time download while online');
    expect(alert.textContent).toContain('13.83 MB');
    const aboutLink = screen.getByRole('link', { name: /about/i });
    expect(aboutLink.getAttribute('href')).toBe('/about');

    await user.click(aboutLink);
    expect(router.currentRoute.value.path).toBe('/about');

    await user.click(screen.getByRole('button', { name: /retry/i }));
    expect(controller.download).toHaveBeenCalledWith({ forceRefresh: true });
  });

  it('renders nothing once heavy assets are cached and ready', () => {
    const controller = makeController({ state: 'ready' });
    const { container } = render(HeavyAssetCue, {
      props: {
        controller,
        assetLabel: 'Background removal model',
      },
    });

    expect(container.textContent.trim()).toBe('');
  });

  it('supports an outline CTA variant for Stage 1 while defaulting to primary for Stage 2', async () => {
    const controller = makeController({ state: 'idle', totalBytes: 4_200_000 });
    const view = render(HeavyAssetCue, {
      props: {
        controller,
        assetLabel: 'English OCR model',
      },
    });

    const downloadBtn = screen.getByRole('button', { name: /download model/i });
    expect(downloadBtn.className).toContain('bg-accent');

    await view.rerender({
      controller,
      assetLabel: 'English OCR model',
      variant: 'outline',
    });

    expect(downloadBtn.className).toContain('bg-surface');
    expect(downloadBtn.className).toContain('border-border');
    expect(downloadBtn.className).not.toContain('bg-accent');
  });
});
