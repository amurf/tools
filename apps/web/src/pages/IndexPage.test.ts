import { SUITE_TOOLS, SUITE_TOOL_CATEGORIES, groupToolsByCategory } from '@suite/core';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import * as routesModule from '../routes.ts';
import IndexPage from './IndexPage.vue';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function renderIndexPage() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: IndexPage },
      ...SUITE_TOOLS.map((tool) => ({ path: tool.route, component: { template: '<div />' } })),
    ],
  });
  await router.push('/');
  await router.isReady();
  return render(IndexPage, {
    global: {
      plugins: [router],
    },
  });
}

describe('IndexPage', () => {
  it('renders canonical Tool Category headings in order', async () => {
    await renderIndexPage();

    const categoryHeadings = screen.getAllByRole('heading', { level: 2 });
    expect(categoryHeadings.map((el) => el.textContent.trim())).toEqual(
      SUITE_TOOL_CATEGORIES.map((category) => category.label),
    );
  });

  it('groups every registered Tool inside its category section with zero search chrome', async () => {
    await renderIndexPage();

    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();

    for (const group of groupToolsByCategory()) {
      const region = screen.getByRole('region', { name: group.category.label });
      for (const tool of group.tools) {
        const link = within(region).getByRole('link', {
          name: new RegExp(tool.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
        });
        expect(link.getAttribute('href')).toBe(tool.route);
      }
    }
  });

  it('renders calm hairline Tool cards with zero per-card offline controls or manifest fetches', async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchSpy);

    await renderIndexPage();

    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByText(/save offline/i)).toBeNull();
    expect(screen.queryByText(/offline ready/i)).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('triggers intent-based route prefetch on pointerenter and focus without prefetching on initial render', async () => {
    const prefetchSpy = vi.spyOn(routesModule, 'prefetchToolRoute').mockImplementation(() => {});
    await renderIndexPage();

    expect(prefetchSpy).not.toHaveBeenCalled();

    const pdfLink = screen.getByRole('link', { name: /PDF Organizer & Redactor/i });
    await fireEvent.pointerEnter(pdfLink);
    expect(prefetchSpy).toHaveBeenCalledWith('pdf');

    const lockLink = screen.getByRole('link', { name: /Secret Locker/i });
    await fireEvent.focus(lockLink);
    expect(prefetchSpy).toHaveBeenCalledWith('lock');
  });
});
