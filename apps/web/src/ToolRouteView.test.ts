import { defineComponent, type Component } from 'vue';
import { cleanup, render, screen } from '@testing-library/vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { TOOLS_ORIGIN, type ToolId } from '@tools/core';
import ToolRouteView from './ToolRouteView.vue';

const CachedLockWorkbench = defineComponent({
  name: 'CachedLockWorkbench',
  template:
    '<section><header><h1>Secret Locker</h1><p>Other tool header text</p></header></section>',
});

const cachedComponents = new Map<ToolId, Component>();

vi.mock('./toolLoaders.ts', () => ({
  getCachedToolComponent: (id: ToolId) => cachedComponents.get(id) ?? null,
  loadToolModule: vi.fn(
    () =>
      new Promise<{ readonly default: Component }>(() => {
        // Keep pending to inspect loading fallback state
      }),
  ),
}));

afterEach(() => {
  cleanup();
  cachedComponents.clear();
  document.head.innerHTML = '';
  document.body.innerHTML = '';
});

describe('ToolRouteView SSR summary capture', () => {
  it('captures initial SSR summary once and never scrapes another workbench header on route changes', async () => {
    const canonical = document.createElement('link');
    canonical.rel = 'canonical';
    canonical.href = `${TOOLS_ORIGIN}/pdf`;
    document.head.appendChild(canonical);

    const appRoot = document.createElement('div');
    appRoot.id = 'app';
    const ssrHeader = document.createElement('header');
    const ssrP = document.createElement('p');
    ssrP.id = 'tool-summary';
    ssrP.textContent = 'Merge, reorder, split, strip metadata, and permanently redact';
    ssrHeader.appendChild(ssrP);
    appRoot.appendChild(ssrHeader);
    document.body.appendChild(appRoot);

    cachedComponents.set('lock', CachedLockWorkbench);

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/pdf', component: { template: '<div />' } },
        { path: '/lock', component: { template: '<div />' } },
        { path: '/about', component: { template: '<div />' } },
      ],
    });
    await router.push('/pdf');
    await router.isReady();

    const mountHost = document.createElement('div');
    appRoot.appendChild(mountHost);

    const view = render(ToolRouteView, {
      container: mountHost,
      props: { toolId: 'pdf' },
      global: { plugins: [router] },
    });

    // Clear the simulated pre-hydration SSR element once mounted
    ssrHeader.remove();

    expect(
      screen.getByText('Merge, reorder, split, strip metadata, and permanently redact'),
    ).toBeTruthy();

    // Navigate to a cached sibling tool that renders its own <header><p>
    await view.rerender({ toolId: 'lock' });
    expect(screen.getByText('Other tool header text')).toBeTruthy();

    // Navigate back to uncached /pdf: must keep original captured summary, never scrape /lock's <header><p>
    await view.rerender({ toolId: 'pdf' });
    expect(
      screen.getByText('Merge, reorder, split, strip metadata, and permanently redact'),
    ).toBeTruthy();
    expect(screen.queryByText('Other tool header text')).toBeNull();
  });

  it('does not scrape arbitrary <header><p> elements when no #tool-summary exists', async () => {
    const canonical = document.createElement('link');
    canonical.rel = 'canonical';
    canonical.href = `${TOOLS_ORIGIN}/pdf`;
    document.head.appendChild(canonical);

    const appRoot = document.createElement('div');
    appRoot.id = 'app';
    const unrelatedHeader = document.createElement('header');
    const unrelatedP = document.createElement('p');
    unrelatedP.textContent = 'Unrelated header paragraph';
    unrelatedHeader.appendChild(unrelatedP);
    appRoot.appendChild(unrelatedHeader);
    document.body.appendChild(appRoot);

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/pdf', component: { template: '<div />' } },
        { path: '/about', component: { template: '<div />' } },
      ],
    });
    await router.push('/pdf');
    await router.isReady();

    const mountHost = document.createElement('div');
    appRoot.appendChild(mountHost);

    render(ToolRouteView, {
      container: mountHost,
      props: { toolId: 'pdf' },
      global: { plugins: [router] },
    });

    unrelatedHeader.remove();
    expect(screen.queryByText('Unrelated header paragraph')).toBeNull();
  });
});
