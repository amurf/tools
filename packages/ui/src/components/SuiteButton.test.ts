import { cleanup, fireEvent, render, screen, within } from '@testing-library/vue';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import SuiteButton from './SuiteButton.vue';

afterEach(() => {
  cleanup();
});

describe('SuiteButton', () => {
  it('keeps inline <kbd> shortcut badge without rendering a floating hover or focus tooltip', async () => {
    render(SuiteButton, {
      props: {
        variant: 'primary',
        shortcut: '⌘S',
      },
      slots: {
        default: 'Export PDF',
      },
    });

    const button = screen.getByRole('button', { name: 'Export PDF' });
    expect(button.textContent).toContain('⌘S');
    const kbd = within(button).getByText('⌘S');
    expect(kbd.tagName).toBe('KBD');

    await fireEvent.mouseEnter(button);
    await fireEvent.focus(button);

    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(screen.queryByText('Shortcut')).toBeNull();
    expect(button.getAttribute('aria-describedby')).toBeNull();
  });

  it('meets 44 px mobile touch target on both default and compact sizes while keeping crisp desktop heights', async () => {
    const view = render(SuiteButton, {
      props: {
        compact: true,
      },
      slots: {
        default: 'Settings',
      },
    });

    const compactBtn = screen.getByRole('button', { name: 'Settings' });
    expect(compactBtn.className).toContain('min-h-11');
    expect(compactBtn.className).toContain('md:min-h-7');

    await view.rerender({ compact: false });
    expect(compactBtn.className).toContain('min-h-11');
    expect(compactBtn.className).toContain('md:min-h-8');
  });
});
