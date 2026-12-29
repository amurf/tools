import { cleanup, render, screen } from '@testing-library/vue';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import SuiteToast from './SuiteToast.vue';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('SuiteToast', () => {
  it('restarts auto-dismiss timer when trigger increments with an identical message', async () => {
    vi.useFakeTimers();
    const view = render(SuiteToast, {
      props: {
        message: 'Copied to clipboard',
        tone: 'success',
        durationMs: 2000,
        trigger: 1,
      },
    });

    expect(screen.getByRole('status').textContent).toContain('Copied to clipboard');

    vi.advanceTimersByTime(1500);
    expect(view.emitted('dismiss')).toBeUndefined();

    // Identical message re-triggered -> timer restarts from 0
    await view.rerender({
      message: 'Copied to clipboard',
      tone: 'success',
      durationMs: 2000,
      trigger: 2,
    });

    vi.advanceTimersByTime(1500);
    expect(view.emitted('dismiss')).toBeUndefined();

    vi.advanceTimersByTime(500);
    expect(view.emitted('dismiss')).toHaveLength(1);
  });
});
