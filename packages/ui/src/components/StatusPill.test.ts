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

  it('renders Offline · Ready status pill when offline-ready', () => {
    render(StatusPill, {
      props: { status: 'offline-ready' },
    });

    const status = screen.getByRole('status');
    expect(status.textContent).toContain('Offline · Ready');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('renders Update available · Reload button without force-reloading and emits reload on click', async () => {
    const user = userEvent.setup();
    const view = render(StatusPill, {
      props: { status: 'update-available' },
    });

    const button = screen.getByRole('button', { name: /update available · reload/i });
    await user.click(button);

    expect(view.emitted().reload).toHaveLength(1);
    expect(screen.queryByRole('status')).toBeNull();
  });
});
