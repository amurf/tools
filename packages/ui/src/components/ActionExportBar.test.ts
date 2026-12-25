import { cleanup, fireEvent, render, screen } from '@testing-library/vue';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import ActionExportBar from './ActionExportBar.vue';

afterEach(() => {
  cleanup();
});

describe('ActionExportBar', () => {
  it('blocks download anchor clicks and sets aria-disabled when disabled is true', async () => {
    const view = render(ActionExportBar, {
      props: {
        downloadUrl: 'blob:test-export',
        downloadName: 'output.png',
        downloadLabel: 'Download PNG',
        disabled: true,
      },
    });

    const link = screen.getByRole('link', { name: 'Download PNG' });
    expect(link.getAttribute('aria-disabled')).toBe('true');

    const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(clickEvent);
    expect(clickEvent.defaultPrevented).toBe(true);
    expect(view.emitted().downloaded).toBeUndefined();

    await view.rerender({
      downloadUrl: 'blob:test-export',
      downloadName: 'output.png',
      downloadLabel: 'Download PNG',
      disabled: false,
    });

    expect(link.getAttribute('aria-disabled')).toBeNull();
    await fireEvent.click(link);
    expect(view.emitted().downloaded).toHaveLength(1);
  });
});
