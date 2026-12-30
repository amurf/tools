import { cleanup, render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import WorkbenchHeader from './WorkbenchHeader.vue';

afterEach(() => {
  cleanup();
});

const SAMPLE_SHORTCUTS = [
  { keys: '⌘/Ctrl + S', label: 'Export' },
  { keys: '?', label: 'Show shortcuts' },
] as const;

describe('WorkbenchHeader', () => {
  it('renders heading, metadata, contextual actions, mobile Settings trigger, and shortcuts popover', async () => {
    const user = userEvent.setup();
    const view = render(WorkbenchHeader, {
      props: {
        title: 'Compress Images',
        meta: 'photo.jpg · 2.4 MB → 420 KB',
        shortcuts: SAMPLE_SHORTCUTS,
        shortcutsOpen: false,
      },
      slots: {
        actions: '<button type="button">Undo</button>',
      },
    });

    expect(screen.getByRole('heading', { level: 1, name: 'Compress Images' })).toBeTruthy();
    const header = screen.getByRole('banner');
    expect(header.className).toContain('grid-cols-[minmax(0,1fr)_auto]');
    expect(header.className).toContain('md:flex');
    const heading = screen.getByRole('heading', { level: 1, name: 'Compress Images' });
    expect(heading.className).not.toMatch(/(?:^|\s)shrink-0(?:\s|$)/);
    expect(heading.className).toContain('sm:shrink-0');
    const metaEl = screen.getByText('photo.jpg · 2.4 MB → 420 KB');
    expect(metaEl.className).toContain('tabular-nums');
    expect(metaEl.className).toContain('text-ink-secondary');
    const undoBtn = screen.getByRole('button', { name: 'Undo' });
    expect(undoBtn).toBeTruthy();
    expect(undoBtn.parentElement?.className).toContain('col-span-full');
    expect(undoBtn.parentElement?.className).toContain('empty:hidden');

    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(view.emitted().openSettings).toHaveLength(1);

    const shortcutsTrigger = screen.getByRole('button', { name: /toggle keyboard shortcuts/i });
    await user.click(shortcutsTrigger);
    expect(view.emitted()['update:shortcutsOpen']).toEqual([[true]]);

    await view.rerender({
      title: 'Compress Images',
      meta: 'photo.jpg · 2.4 MB → 420 KB',
      shortcuts: SAMPLE_SHORTCUTS,
      shortcutsOpen: true,
    });

    expect(screen.getByRole('dialog', { name: /keyboard shortcuts/i })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /close shortcuts/i }));
    expect(view.emitted()['update:shortcutsOpen']).toEqual([[true], [false]]);
  });

  it('supports rich metadata via #meta slot and hides Settings or shortcuts when disabled', () => {
    render(WorkbenchHeader, {
      props: {
        title: 'Secret Locker',
        showSettings: false,
      },
      slots: {
        meta: '<span>3 pages</span> · <span>1.2 MB</span>',
      },
    });

    expect(screen.getByRole('heading', { level: 1, name: 'Secret Locker' })).toBeTruthy();
    expect(screen.getByRole('banner').className).toContain('grid-cols-1');
    expect(screen.getByText('3 pages')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Settings' })).toBeNull();
    expect(screen.queryByRole('button', { name: /toggle keyboard shortcuts/i })).toBeNull();
  });
});
