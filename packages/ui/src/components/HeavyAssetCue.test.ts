import { cleanup, render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import HeavyAssetCue from './HeavyAssetCue.vue';

afterEach(() => {
  cleanup();
});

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

  it('renders calm SPEC §5.2 offline recovery banner with Retry and About link when uncached offline', async () => {
    const user = userEvent.setup();
    const view = render(HeavyAssetCue, {
      props: {
        assetLabel: 'Background removal model',
        totalBytes: 14_500_000,
        state: 'offline-uncached',
      },
    });

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('one-time download while online');
    expect(alert.textContent).toContain('13.83 MB');
    expect(screen.getByRole('link', { name: /about/i }).getAttribute('href')).toBe('/about');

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
});
