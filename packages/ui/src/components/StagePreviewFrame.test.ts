import { nextTick } from 'vue';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/vue';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import StagePreviewFrame from './StagePreviewFrame.vue';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('StagePreviewFrame', () => {
  it('ignores Space keydown on interactive controls and restores previous compareMode on Space keyup and window blur', async () => {
    render(StagePreviewFrame, {
      props: {
        originalUrl: 'blob:orig-1',
        processedUrl: 'blob:proc-1',
        compareEnabled: true,
      },
    });

    // Initially in Split mode (split slider is visible)
    expect(screen.getByRole('slider', { name: /split position/i })).toBeTruthy();

    // Pressing Space while focused on a button must NOT switch into Hold mode
    const fitBtn = screen.getByRole('button', { name: 'Fit' });
    const btnSpace = new KeyboardEvent('keydown', {
      code: 'Space',
      key: ' ',
      bubbles: true,
      cancelable: true,
    });
    fitBtn.dispatchEvent(btnSpace);
    expect(btnSpace.defaultPrevented).toBe(false);
    expect(screen.getByRole('slider', { name: /split position/i })).toBeTruthy();

    // Pressing Space on document body enters Hold mode, and keyup restores Split mode
    await fireEvent.keyDown(document.body, { code: 'Space', key: ' ' });
    await waitFor(() => {
      expect(screen.queryByRole('slider', { name: /split position/i })).toBeNull();
    });
    await fireEvent.keyUp(document.body, { code: 'Space', key: ' ' });
    await waitFor(() => {
      expect(screen.getByRole('slider', { name: /split position/i })).toBeTruthy();
    });

    // Window blur while holding Space also restores Split mode
    await fireEvent.keyDown(document.body, { code: 'Space', key: ' ' });
    await waitFor(() => {
      expect(screen.queryByRole('slider', { name: /split position/i })).toBeNull();
    });
    window.dispatchEvent(new Event('blur'));
    await waitFor(() => {
      expect(screen.getByRole('slider', { name: /split position/i })).toBeTruthy();
    });
  });

  it('guards refreshImages with a monotonic loadSeq so slower stale loads do not overwrite newer images', async () => {
    const pendingLoads: Array<{ src: string; resolve: () => void }> = [];
    const drawnSources: string[] = [];

    class ControlledImage extends EventTarget {
      naturalWidth = 100;
      naturalHeight = 100;
      private srcValue = '';
      get src(): string {
        return this.srcValue;
      }
      set src(val: string) {
        this.srcValue = val;
        pendingLoads.push({
          src: val,
          resolve: () => {
            this.dispatchEvent(new Event('load'));
          },
        });
      }
    }
    vi.stubGlobal('Image', ControlledImage);

    const origGetContext = Object.getOwnPropertyDescriptor(
      HTMLCanvasElement.prototype,
      'getContext',
    );
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value: vi.fn(() => ({
        clearRect: vi.fn(),
        drawImage: vi.fn((img: { src?: string }) => {
          if (img.src) drawnSources.push(img.src);
        }),
        save: vi.fn(),
        restore: vi.fn(),
        beginPath: vi.fn(),
        rect: vi.fn(),
        clip: vi.fn(),
        fillRect: vi.fn(),
        fillStyle: '',
      })),
    });

    try {
      const view = render(StagePreviewFrame, {
        props: {
          originalUrl: 'blob:orig-1',
          processedUrl: 'blob:proc-slow',
        },
      });

      // Immediately switch to a newer processedUrl before proc-slow resolves
      await view.rerender({
        originalUrl: 'blob:orig-2',
        processedUrl: 'blob:proc-fast',
      });

      // Resolve the newer pair first
      for (const entry of pendingLoads) {
        if (entry.src === 'blob:orig-2' || entry.src === 'blob:proc-fast') {
          entry.resolve();
        }
      }
      await waitFor(() => {
        expect(drawnSources).toContain('blob:proc-fast');
      });

      drawnSources.length = 0;

      // Now resolve the stale slow pair — it must NOT overwrite the canvas
      for (const entry of pendingLoads) {
        if (entry.src === 'blob:orig-1' || entry.src === 'blob:proc-slow') {
          entry.resolve();
        }
      }
      await nextTick();
      await Promise.resolve();
      expect(drawnSources).not.toContain('blob:proc-slow');
    } finally {
      if (origGetContext) {
        Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', origGetContext);
      } else {
        Reflect.deleteProperty(HTMLCanvasElement.prototype, 'getContext');
      }
    }
  });

  it('shows only the active label when compare is disabled or only one image URL is present', async () => {
    const view = render(StagePreviewFrame, {
      props: {
        originalUrl: 'blob:orig-only',
        processedUrl: '',
        originalLabel: 'Original',
        processedLabel: 'Cutout',
        compareEnabled: true,
      },
    });
    expect(screen.getByText('Original')).toBeTruthy();
    expect(screen.queryByText('Original / Cutout')).toBeNull();

    await view.rerender({
      originalUrl: '',
      processedUrl: 'blob:page-1',
      originalLabel: 'Page 1',
      processedLabel: 'PNG · 150 DPI',
      compareEnabled: false,
    });
    expect(screen.getByText('PNG · 150 DPI')).toBeTruthy();
    expect(screen.queryByText(/Page 1 \/ PNG/)).toBeNull();
  });

  it('applies 44 px mobile touch targets to Split, Hold, and Fit controls and tabular-nums to numeric readouts', () => {
    render(StagePreviewFrame, {
      props: {
        originalUrl: 'blob:orig-1',
        processedUrl: 'blob:proc-1',
        compareEnabled: true,
      },
    });

    const splitBtn = screen.getByRole('button', { name: 'Split' });
    const holdBtn = screen.getByRole('button', { name: 'Hold (Space)' });
    const fitBtn = screen.getByRole('button', { name: 'Fit' });
    const splitPct = screen.getByText('50%');

    for (const btn of [splitBtn, holdBtn, fitBtn]) {
      expect(btn.className).toContain('min-h-11');
      expect(btn.className).toContain('md:min-h-7');
    }
    expect(fitBtn.className).toContain('tabular-nums');
    expect(splitPct.className).toContain('tabular-nums');
  });
});
