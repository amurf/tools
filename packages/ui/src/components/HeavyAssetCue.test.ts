import { cleanup, render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { createMemoryHistory, createRouter } from 'vue-router';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import HeavyAssetCue from './HeavyAssetCue.vue';

afterEach(() => {
  cleanup();
});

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
  it('shows transparent one-time download size before first fetch and emits download on click', async () => {
    const user = userEvent.setup();
    const view = render(HeavyAssetCue, {
      props: {
        assetLabel: 'Background removal model',
        totalBytes: 14_500_000,
        state: 'idle',
      },
    });

    expect(screen.getByText(/background removal model/i)).toBeTruthy();
    expect(screen.getByText(/one-time local download/i).textContent).toContain('13.83 MB');

    await user.click(screen.getByRole('button', { name: /download model \(13\.83 MB\)/i }));
    expect(view.emitted().download).toHaveLength(1);
  });

  it('shows download progress with Cancel action while downloading', async () => {
    const user = userEvent.setup();
    const view = render(HeavyAssetCue, {
      props: {
        assetLabel: 'English OCR model',
        totalBytes: 4_200_000,
        state: 'downloading',
        progress: 42,
      },
    });

    expect(screen.getByRole('status').textContent).toContain('42%');
    await user.click(screen.getByRole('button', { name: /cancel/i }));
    expect(view.emitted().cancel).toHaveLength(1);
  });

  it('renders calm SPEC §5.2 offline recovery banner with Retry and SPA About RouterLink when uncached offline', async () => {
    const user = userEvent.setup();
    const router = await createTestRouter();
    const view = render(HeavyAssetCue, {
      props: {
        assetLabel: 'Background removal model',
        totalBytes: 14_500_000,
        state: 'offline-uncached',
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
    expect(view.emitted().retry).toHaveLength(1);
  });

  it('renders nothing once heavy assets are cached and ready', () => {
    const { container } = render(HeavyAssetCue, {
      props: {
        assetLabel: 'Background removal model',
        totalBytes: 14_500_000,
        state: 'ready',
      },
    });

    expect(container.textContent.trim()).toBe('');
  });

  it('supports an outline CTA variant for Stage 1 while defaulting to primary for Stage 2', async () => {
    const view = render(HeavyAssetCue, {
      props: {
        assetLabel: 'English OCR model',
        totalBytes: 4_200_000,
        state: 'idle',
      },
    });

    const downloadBtn = screen.getByRole('button', { name: /download model/i });
    expect(downloadBtn.className).toContain('bg-accent');

    await view.rerender({
      assetLabel: 'English OCR model',
      totalBytes: 4_200_000,
      state: 'idle',
      variant: 'outline',
    });

    expect(downloadBtn.className).toContain('bg-surface');
    expect(downloadBtn.className).toContain('border-border');
    expect(downloadBtn.className).not.toContain('bg-accent');
  });
});
