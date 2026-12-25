import { cleanup, render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import StatusPill from './StatusPill.vue';

afterEach(() => {
  cleanup();
});

describe('StatusPill', () => {
  it('renders nothing while idle (online and up-to-date)', () => {
    render(StatusPill, {
      props: { status: 'idle' },
    });

    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('renders Offline ready status pill with crisp desktop density when offline-ready', () => {
    render(StatusPill, {
      props: { status: 'offline-ready' },
    });

    const status = screen.getByRole('status');
    expect(status.textContent.trim()).toBe('Offline ready');
    expect(status.className).toContain('md:min-h-7');
    expect(status.className).not.toContain('suite-touch-target');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('renders Update available · Reload button with mobile touch floor + crisp desktop density and emits reload on click', async () => {
    const user = userEvent.setup();
    const view = render(StatusPill, {
      props: { status: 'update-available' },
    });

    const button = screen.getByRole('button', { name: /update available · reload/i });
    expect(button.className).toContain('min-h-11');
    expect(button.className).toContain('md:min-h-7');
    expect(button.className).not.toContain('suite-touch-target');
    await user.click(button);

    expect(view.emitted().reload).toHaveLength(1);
    expect(screen.queryByRole('status')).toBeNull();
  });
});
