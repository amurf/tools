import { cleanup, render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import ShortcutsPopover from './ShortcutsPopover.vue';

const SHORTCUTS = [
  { keys: '⌘/Ctrl + S', label: 'Export' },
  { keys: '?', label: 'Shortcuts' },
] as const;

afterEach(() => {
  cleanup();
});

describe('ShortcutsPopover', () => {
  it('toggles dialog visibility and emits toggle/close on button clicks and outside pointerdown', async () => {
    const user = userEvent.setup();
    const view = render(ShortcutsPopover, {
      props: {
        open: false,
        shortcuts: SHORTCUTS,
      },
    });

    const trigger = screen.getByRole('button', { name: 'Toggle keyboard shortcuts' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('dialog')).toBeNull();

    await user.click(trigger);
    expect(view.emitted('toggle')).toHaveLength(1);

    await view.rerender({ open: true, shortcuts: SHORTCUTS });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const dialog = screen.getByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(dialog.textContent).toContain('Export');

    await user.click(screen.getByRole('button', { name: 'Close shortcuts' }));
    expect(view.emitted('close')).toHaveLength(1);

    // Outside pointerdown closes the open popover
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(view.emitted('close')).toHaveLength(2);
  });
});
