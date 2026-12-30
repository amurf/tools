import {
  computed,
  defineComponent,
  shallowRef,
  type Component,
  type ComputedRef,
  type ShallowRef,
} from 'vue';
import { cleanup, render, screen, waitFor } from '@testing-library/vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { TOOLS_NAME } from '@tools/core';
import type { ShellStatus } from '@tools/ui';
import App from './App.vue';

const StubToolOfflineCue = defineComponent({
  name: 'ToolOfflineCue',
  props: {
    toolId: { type: String, required: true },
  },
  template: '<span>Offline cue: {{ toolId }}</span>',
});

interface MockPwaState {
  readonly status: ComputedRef<ShellStatus>;
  readonly offlineUi: ShallowRef<{ readonly ToolOfflineCue: Component } | null>;
  readonly loadOfflineUi: () => Promise<unknown>;
  readonly reloadForUpdate: () => Promise<void>;
  readonly start: () => void;
}

let currentPwaState!: MockPwaState;

vi.mock('./pwa.ts', () => ({
  usePwaState: () => currentPwaState,
}));

async function renderAppAt(initialPath: string) {
  const offlineUi = shallowRef<{ readonly ToolOfflineCue: Component } | null>(null);
  const loadOfflineUi = vi.fn(async () => {
    offlineUi.value = { ToolOfflineCue: StubToolOfflineCue };
    return offlineUi.value;
  });

  currentPwaState = {
    status: computed<ShellStatus>(() => 'idle'),
    offlineUi,
    loadOfflineUi,
    reloadForUpdate: vi.fn(async () => {}),
    start: vi.fn(),
  };

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: `<h1>${TOOLS_NAME}</h1>` } },
      { path: '/about', component: { template: `<h1>About ${TOOLS_NAME}</h1>` } },
      { path: '/pdf', component: { template: '<h1>PDF Organizer</h1>' } },
    ],
  });
  await router.push(initialPath);
  await router.isReady();

  const view = render(App, {
    global: {
      plugins: [router],
    },
  });

  return { view, router, loadOfflineUi };
}

afterEach(() => {
  cleanup();
});

describe('App offline UI lazy loading', () => {
  it('does not eagerly load offline UI on / or /about', async () => {
    const { router, loadOfflineUi } = await renderAppAt('/');

    expect(loadOfflineUi).not.toHaveBeenCalled();

    await router.push('/about');
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: `About ${TOOLS_NAME}` })).toBeTruthy();
    });
    expect(loadOfflineUi).not.toHaveBeenCalled();
  });

  it('loads offline UI on Tool routes and renders ToolOfflineCue in the quiet footer', async () => {
    const { loadOfflineUi } = await renderAppAt('/pdf');

    await waitFor(() => {
      expect(loadOfflineUi).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText('Offline cue: pdf')).toBeTruthy();
  });
});
