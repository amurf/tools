import { cleanup, render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import InspectorDisclosure from './InspectorDisclosure.vue';

afterEach(() => {
  cleanup();
});

describe('InspectorDisclosure', () => {
  it('toggles panel visibility with aria-expanded, aria-controls, chevron state, and touch target', async () => {
    const user = userEvent.setup();
    render(InspectorDisclosure, {
      props: {
        label: 'Advanced (quality, resize)',
      },
      slots: {
        default: '<p>Fine quality controls</p>',
      },
    });

    const toggle = screen.getByRole('button', { name: /advanced \(quality, resize\)/i });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    const panelId = toggle.getAttribute('aria-controls');
    expect(panelId).toBeTruthy();
    expect(toggle.className).toContain('min-h-11');
    expect(toggle.className).toContain('md:min-h-7');
    expect(toggle.className).toContain('cursor-pointer');
    expect(screen.queryByText('Fine quality controls')).toBeNull();

    await user.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const panel = panelId ? document.getElementById(panelId) : null;
    expect(panel).toBeTruthy();
    expect(panel?.textContent).toContain('Fine quality controls');

    await user.keyboard('{Enter}');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Fine quality controls')).toBeNull();
  });

  it('supports controlled v-model state and summary display', async () => {
    const user = userEvent.setup();
    const view = render(InspectorDisclosure, {
      props: {
        modelValue: false,
        label: 'EXIF & GPS',
        summary: 'GPS · 3 tags',
      },
      slots: {
        default: '<p>EXIF table</p>',
      },
    });

    const toggle = screen.getByRole('button', { name: /exif & gps/i });
    expect(screen.getByText('GPS · 3 tags').className).toContain('tabular-nums');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    await user.click(toggle);
    expect(view.emitted()['update:modelValue']).toEqual([[true]]);
    // Still controlled at false until parent updates modelValue
    expect(screen.queryByText('EXIF table')).toBeNull();

    await view.rerender({
      modelValue: true,
      label: 'EXIF & GPS',
      summary: 'GPS · 3 tags',
    });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('EXIF table')).toBeTruthy();
  });
});
