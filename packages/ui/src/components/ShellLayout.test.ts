import { cleanup, render, screen } from '@testing-library/vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import ShellLayout from './ShellLayout.vue';
import type { ShellStatus } from './StatusPill.vue';

afterEach(() => {
  cleanup();
});

async function renderShell(status: ShellStatus) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/about', component: { template: '<div />' } },
    ],
  });
  await router.push('/');
  await router.isReady();

  return render(ShellLayout, {
    props: { status },
    slots: { default: '<h1>Home</h1>' },
    global: { plugins: [router] },
  });
}

describe('ShellLayout', () => {
  it('omits the floating status overlay while idle', async () => {
    await renderShell('idle');

    const main = screen.getByRole('main');
    expect(main).toBeTruthy();
    expect(main.className).toContain('max-w-7xl');
    expect(screen.queryByRole('banner')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('button', { name: /update available/i })).toBeNull();
  });

  it('renders the update pill inside the out-of-flow status overlay without inserting a header above main', async () => {
    await renderShell('update-available');

    const main = screen.getByRole('main');
    const updateButton = screen.getByRole('button', { name: /update available · reload/i });
    expect(screen.queryByRole('banner')).toBeNull();
    expect(main.parentElement?.firstElementChild).toBe(main);
    expect(updateButton.parentElement?.className).toContain('ui-shell-status');
  });
});
