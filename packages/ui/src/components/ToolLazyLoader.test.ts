import { defineComponent } from 'vue';
import { cleanup, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { createMemoryHistory, createRouter } from 'vue-router';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import ToolLazyLoader from './ToolLazyLoader.vue';

const StubWorkbench = defineComponent({
  name: 'StubWorkbench',
  template: '<div role="region" aria-label="Loaded workbench">Ready</div>',
});

async function renderLoader(props: {
  toolId: 'pdf' | 'lock';
  summary?: string;
  load: () => Promise<{ readonly default: typeof StubWorkbench }>;
}) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/pdf', component: { template: '<div />' } },
      { path: '/lock', component: { template: '<div />' } },
      { path: '/about', component: { template: '<div />' } },
    ],
  });
  await router.push(`/${props.toolId}`);
  await router.isReady();
  return render(ToolLazyLoader, {
    props,
    global: {
      plugins: [router],
    },
  });
}

afterEach(() => {
  cleanup();
});

describe('ToolLazyLoader', () => {
  it('renders Tool heading and summary on the canvas above the loading card, then mounts the loaded workbench', async () => {
    let resolveLoad!: (mod: { readonly default: typeof StubWorkbench }) => void;
    const load = vi.fn(
      () =>
        new Promise<{ readonly default: typeof StubWorkbench }>((resolve) => {
          resolveLoad = resolve;
        }),
    );

    await renderLoader({
      toolId: 'pdf',
      summary: 'Organize and redact PDFs locally.',
      load,
    });

    const heading = screen.getByRole('heading', { level: 1, name: 'PDF Organizer & Redactor' });
    const summary = screen.getByText('Organize and redact PDFs locally.');
    const header = heading.closest('header');
    expect(header).not.toBeNull();
    expect(header?.contains(summary)).toBe(true);
    // Heading sits on the canvas above the loading card (not boxed inside a bg-surface card)
    expect(heading.closest('.bg-surface')).toBeNull();
    expect(screen.getByText(/stays on your device/i)).toBeTruthy();

    resolveLoad({ default: StubWorkbench });

    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'Loaded workbench' })).toBeTruthy();
    });
  });

  it('renders an alert with a clickable /about link on load failure and recovers on Retry', async () => {
    const user = userEvent.setup();
    const load = vi
      .fn<() => Promise<{ readonly default: typeof StubWorkbench }>>()
      .mockRejectedValueOnce(new Error('Offline chunk missing'))
      .mockResolvedValueOnce({ default: StubWorkbench });

    await renderLoader({
      toolId: 'lock',
      summary: 'Encrypt text or files locally.',
      load,
    });

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('one-time download while online');

    const aboutLink = screen.getByRole('link', { name: /about/i });
    expect(aboutLink.getAttribute('href')).toBe('/about');

    await user.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'Loaded workbench' })).toBeTruthy();
    });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('mounts initialComponent synchronously without calling load or flashing loading text', async () => {
    const load = vi.fn(async () => ({ default: StubWorkbench }));
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/pdf', component: { template: '<div />' } },
        { path: '/about', component: { template: '<div />' } },
      ],
    });
    await router.push('/pdf');
    await router.isReady();

    render(ToolLazyLoader, {
      props: {
        toolId: 'pdf',
        load,
        initialComponent: StubWorkbench,
      },
      global: { plugins: [router] },
    });

    expect(screen.getByRole('region', { name: 'Loaded workbench' })).toBeTruthy();
    expect(screen.queryByText(/loading tool locally/i)).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });
});
