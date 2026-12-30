import { TOOLS, TOOL_CATEGORIES, groupToolsByCategory } from '@tools/core';
import userEvent from '@testing-library/user-event';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/vue';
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
      ...TOOLS.map((tool) => ({ path: tool.route, component: { template: '<div />' } })),
    ],
  });
  await router.push('/');
  await router.isReady();
  const view = render(IndexPage, {
    global: {
      plugins: [router],
    },
  });
  return { view, router };
}

describe('IndexPage', () => {
  it('renders canonical Tool Category headings in order with zero inline category pill chrome', async () => {
    await renderIndexPage();

    const categoryHeadings = screen.getAllByRole('heading', { level: 2 });
    expect(categoryHeadings.map((el) => el.textContent.trim())).toEqual(
      TOOL_CATEGORIES.map((category) => category.label),
    );
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    expect(screen.getByText(/^press$/i)).toBeTruthy();
    expect(screen.queryByText(/\b\d+\s+tools\b/i)).toBeNull();
  });

  it('groups every registered Tool inside its category section using concise job-first labels without repeating PDF prefixes', async () => {
    await renderIndexPage();

    for (const group of groupToolsByCategory()) {
      const region = screen.getByRole('region', { name: group.category.label });
      const links = within(region).getAllByRole('link');
      expect(links.map((link) => link.getAttribute('href'))).toEqual(
        group.tools.map((tool) => tool.route),
      );
    }

    const pdfRegion = screen.getByRole('region', { name: 'PDF' });
    expect(within(pdfRegion).getByRole('link', { name: /Organize & Redact/i })).toBeTruthy();
    expect(within(pdfRegion).getByRole('link', { name: /Sign & Stamp/i })).toBeTruthy();
    expect(within(pdfRegion).queryByText(/^PDF /)).toBeNull();
  });

  it('filters live by name, grouped label, route, summary keyword, or category label, showing full canonical names in flat results', async () => {
    const user = userEvent.setup();
    const { router } = await renderIndexPage();

    const searchbox = screen.getByRole<HTMLInputElement>('searchbox', { name: /search tools/i });
    await user.type(searchbox, 'compress');

    const nav = screen.getByRole('navigation', { name: 'Tools' });
    expect(within(nav).getByRole('link', { name: /PDF Size Compressor/i })).toBeTruthy();
    expect(within(nav).getByRole('link', { name: /Image Compress & Convert/i })).toBeTruthy();
    expect(within(nav).getByRole('link', { name: /Video Trimmer & Compressor/i })).toBeTruthy();
    expect(within(nav).queryByRole('link', { name: /Secret Locker/i })).toBeNull();

    // Clicking the inline Clear search button clears the query and restores focus to the search input
    await user.click(screen.getByRole('button', { name: /clear search/i }));
    expect(searchbox.value).toBe('');
    expect(document.activeElement).toBe(searchbox);

    await user.type(searchbox, 'exif');
    expect(within(nav).getByRole('link', { name: /Image Compress & Convert/i })).toBeTruthy();
    expect(within(nav).getByRole('link', { name: /Video to GIF & Frames/i })).toBeTruthy();

    await user.clear(searchbox);
    await user.type(searchbox, 'sign & stamp');
    expect(within(nav).getByRole('link', { name: /PDF Signer & Date Stamper/i })).toBeTruthy();

    await user.clear(searchbox);
    await user.type(searchbox, 'privacy');
    expect(within(nav).getByRole('link', { name: /Secret Locker/i })).toBeTruthy();

    // Plural format queries still match tools in singular category buckets
    await user.clear(searchbox);
    await user.type(searchbox, 'pdfs');
    expect(within(nav).getByRole('link', { name: /PDF Organizer & Redactor/i })).toBeTruthy();
    expect(within(nav).getByRole('link', { name: /PDF Form Filler/i })).toBeTruthy();

    await user.clear(searchbox);
    await user.type(searchbox, 'videos');
    expect(within(nav).getByRole('link', { name: /Video to GIF & Frames/i })).toBeTruthy();
    expect(within(nav).getByRole('link', { name: /Video Trimmer & Compressor/i })).toBeTruthy();

    // Clicking Show all tools in empty state restores grouped list and focuses searchbox
    await user.clear(searchbox);
    await user.type(searchbox, 'nonexistent-xyz');
    expect(screen.getByText(/no matching tools/i)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /show all tools/i }));
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(TOOL_CATEGORIES.length);
    expect(document.activeElement).toBe(searchbox);

    // Exact-route match with leading slash boosts /pdf to the first result
    await user.type(searchbox, '/pdf');
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/pdf');
    });
  });

  it('supports /, Cmd/Ctrl+K, ArrowDown/ArrowUp, Enter, and Esc keyboard navigation', async () => {
    const user = userEvent.setup();
    const { router } = await renderIndexPage();

    const searchbox = screen.getByRole<HTMLInputElement>('searchbox', { name: /search tools/i });
    expect(document.activeElement).not.toBe(searchbox);
    expect(screen.getByText(/^press$/i)).toBeTruthy();

    // Clicking the Press / label focuses the search input and hides the hint while focused
    await user.click(screen.getByText(/^press$/i));
    expect(document.activeElement).toBe(searchbox);
    expect(screen.queryByText(/^press$/i)).toBeNull();

    await user.keyboard('{Escape}');
    expect(document.activeElement).not.toBe(searchbox);
    expect(screen.getByText(/^press$/i)).toBeTruthy();

    await user.keyboard('/');
    expect(document.activeElement).toBe(searchbox);
    expect(screen.queryByText(/^press$/i)).toBeNull();

    await user.type(searchbox, 'secret');
    await user.keyboard('{Escape}');
    expect(searchbox.value).toBe('');
    expect(document.activeElement).toBe(searchbox);

    await user.keyboard('{Escape}');
    expect(document.activeElement).not.toBe(searchbox);

    await user.keyboard('{Control>}k{/Control}');
    expect(document.activeElement).toBe(searchbox);

    await user.type(searchbox, 'pdf');
    await user.keyboard('{ArrowDown}');
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/pdf-compress');
    });
  });

  it('switches the Press / hint to K while Cmd or Ctrl is held and resets cleanly', async () => {
    await renderIndexPage();

    const hintLabel = screen.getByText(/^press$/i);
    expect(within(hintLabel).getByText('/')).toBeTruthy();

    // Holding Meta swaps / -> K, and releasing Meta restores /
    await fireEvent.keyDown(window, { key: 'Meta', metaKey: true });
    expect(within(hintLabel).getByText('K')).toBeTruthy();
    await fireEvent.keyUp(window, { key: 'Meta', metaKey: false });
    expect(within(hintLabel).getByText('/')).toBeTruthy();

    // Pressing another key mid-chord (e.g. Cmd+T) immediately reverts K -> /
    await fireEvent.keyDown(window, { key: 'Meta', metaKey: true });
    expect(within(hintLabel).getByText('K')).toBeTruthy();
    await fireEvent.keyDown(window, { key: 't', metaKey: true });
    expect(within(hintLabel).getByText('/')).toBeTruthy();
    await fireEvent.keyUp(window, { key: 'Meta', metaKey: false });

    // Holding Control also swaps / -> K, and adding Shift immediately reverts (Ctrl+Shift+K is ignored)
    await fireEvent.keyDown(window, { key: 'Control', ctrlKey: true });
    expect(within(hintLabel).getByText('K')).toBeTruthy();
    await fireEvent.keyDown(window, { key: 'Shift', ctrlKey: true, shiftKey: true });
    expect(within(hintLabel).getByText('/')).toBeTruthy();
    await fireEvent.keyUp(window, { key: 'Control', ctrlKey: false });

    // Window blur (e.g. Cmd+Tab or tab switch) clears a held modifier hint so it never sticks
    await fireEvent.keyDown(window, { key: 'Meta', metaKey: true });
    expect(within(hintLabel).getByText('K')).toBeTruthy();
    await fireEvent.blur(window);
    expect(within(hintLabel).getByText('/')).toBeTruthy();

    // Holding Meta while focused in another editable element does not change the hint
    const otherInput = document.createElement('textarea');
    document.body.appendChild(otherInput);
    try {
      otherInput.focus();
      await fireEvent.keyDown(otherInput, { key: 'Meta', metaKey: true });
      expect(within(hintLabel).getByText('/')).toBeTruthy();
    } finally {
      otherInput.remove();
    }
  });

  it('keeps DOM focus synced with arrow highlight when navigating outside the search input', async () => {
    const user = userEvent.setup();
    const { router } = await renderIndexPage();

    const firstLink = screen.getByRole('link', { name: /Organize & Redact/i });
    const secondLink = screen.getByRole('link', { name: /\/pdf-compress/i });
    firstLink.focus();
    expect(document.activeElement).toBe(firstLink);

    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(secondLink);

    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/pdf-compress');
    });
  });

  it('ignores IME composition, modified shortcuts (e.g. Ctrl+Shift+K), and other editable targets', async () => {
    const { router } = await renderIndexPage();
    const searchbox = screen.getByRole<HTMLInputElement>('searchbox', { name: /search tools/i });

    // Ctrl+Shift+K must not hijack Firefox console shortcut
    await fireEvent.keyDown(window, { key: 'k', ctrlKey: true, shiftKey: true });
    expect(document.activeElement).not.toBe(searchbox);

    // Modified arrows must not hijack browser navigation or text selection
    searchbox.focus();
    await fireEvent.keyDown(searchbox, { key: 'ArrowDown', shiftKey: true });
    await fireEvent.keyDown(searchbox, { key: 'ArrowDown', metaKey: true });
    await fireEvent.keyDown(searchbox, { key: 'ArrowDown', ctrlKey: true });

    // IME composition must not fire Enter / Arrow / Escape
    await fireEvent.keyDown(searchbox, { key: 'Enter', isComposing: true });
    expect(router.currentRoute.value.path).toBe('/');

    // Another editable target must not have /, Escape, ArrowDown, or Ctrl+K intercepted
    const otherInput = document.createElement('textarea');
    document.body.appendChild(otherInput);
    try {
      otherInput.focus();
      const slashEvent = new KeyboardEvent('keydown', {
        key: '/',
        bubbles: true,
        cancelable: true,
      });
      otherInput.dispatchEvent(slashEvent);
      expect(slashEvent.defaultPrevented).toBe(false);

      const arrowEvent = new KeyboardEvent('keydown', {
        key: 'ArrowDown',
        bubbles: true,
        cancelable: true,
      });
      otherInput.dispatchEvent(arrowEvent);
      expect(arrowEvent.defaultPrevented).toBe(false);

      const escapeEvent = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      });
      otherInput.dispatchEvent(escapeEvent);
      expect(escapeEvent.defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(otherInput);
    } finally {
      otherInput.remove();
    }
  });

  it('renders calm Tool rows with zero per-row offline controls or manifest fetches', async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchSpy);

    await renderIndexPage();

    const nav = screen.getByRole('navigation', { name: 'Tools' });
    expect(within(nav).queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByText(/save offline/i)).toBeNull();
    expect(screen.queryByText(/offline ready/i)).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('triggers intent-based route prefetch on pointerenter and focus without prefetching on initial render', async () => {
    const prefetchSpy = vi.spyOn(routesModule, 'prefetchToolRoute').mockImplementation(() => {});
    await renderIndexPage();

    expect(prefetchSpy).not.toHaveBeenCalled();

    const pdfLink = screen.getByRole('link', { name: /Organize & Redact/i });
    await fireEvent.pointerEnter(pdfLink);
    expect(prefetchSpy).toHaveBeenCalledWith('pdf');

    const lockLink = screen.getByRole('link', { name: /Secret Locker/i });
    await fireEvent.focus(lockLink);
    expect(prefetchSpy).toHaveBeenCalledWith('lock');
  });
});
