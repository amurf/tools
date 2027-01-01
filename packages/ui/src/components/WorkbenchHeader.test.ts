import { defineComponent, h } from 'vue';
import { cleanup, render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { useWorkbenchBase, type WorkbenchBaseController } from '../composables/useWorkbenchBase.ts';
import WorkbenchHeader from './WorkbenchHeader.vue';

afterEach(() => {
  cleanup();
});

const SAMPLE_SHORTCUTS = [
  { keys: '⌘/Ctrl + S', label: 'Export' },
  { keys: '?', label: 'Show shortcuts' },
] as const;

describe('WorkbenchHeader', () => {
  it('binds heading, mobile Settings trigger, and shortcuts popover directly to useWorkbenchBase', async () => {
    const user = userEvent.setup();
    let wb!: WorkbenchBaseController;
    const Host = defineComponent({
      setup() {
        wb = useWorkbenchBase({ toolId: 'compress' });
        return () =>
          h(
            WorkbenchHeader,
            {
              workbench: wb,
              title: 'Compress Images',
              meta: 'photo.jpg · 2.4 MB → 420 KB',
              shortcuts: SAMPLE_SHORTCUTS,
            },
            {
              actions: () => h('button', { type: 'button' }, 'Undo'),
            },
          );
      },
    });
    render(Host);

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
    expect(undoBtn.parentElement?.className).toContain('col-span-full');
    expect(undoBtn.parentElement?.className).toContain('empty:hidden');

    expect(wb.mobileInspectorOpen.value).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(wb.mobileInspectorOpen.value).toBe(true);

    const shortcutsTrigger = screen.getByRole('button', { name: /toggle keyboard shortcuts/i });
    await user.click(shortcutsTrigger);
    expect(wb.showShortcuts.value).toBe(true);
    expect(screen.getByRole('dialog', { name: /keyboard shortcuts/i })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /close shortcuts/i }));
    expect(wb.showShortcuts.value).toBe(false);
  });

  it('defaults title from workbench.tool.name, supports #meta slot, and hides Settings or shortcuts when disabled', () => {
    const Host = defineComponent({
      setup() {
        const wb = useWorkbenchBase({ toolId: 'lock' });
        return () =>
          h(
            WorkbenchHeader,
            { workbench: wb, showSettings: false },
            {
              meta: () => [h('span', '3 pages'), ' · ', h('span', '1.2 MB')],
            },
          );
      },
    });
    render(Host);

    expect(screen.getByRole('heading', { level: 1, name: 'Secret Locker' })).toBeTruthy();
    expect(screen.getByRole('banner').className).toContain('grid-cols-1');
    expect(screen.getByText('3 pages')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Settings' })).toBeNull();
    expect(screen.queryByRole('button', { name: /toggle keyboard shortcuts/i })).toBeNull();
  });
});
