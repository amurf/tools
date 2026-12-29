import { BYTES_PER_MB, evaluateGuardrails, type DeviceProfile } from '@suite/core';
import { cleanup, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import CompressWorkbench from './CompressWorkbench.vue';
import { COMPRESS_GUARDRAIL_POLICY } from './useCompressWorkbench.ts';

vi.mock('vue-router', () => ({
  onBeforeRouteLeave: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('CompressWorkbench batch resilience and preset concurrency', () => {
  it('broadens accept, isolates per-item decode errors so remaining images succeed, and avoids WORKER_BUSY on rapid preset switches', async () => {
    const user = userEvent.setup();
    let urlSeq = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:compress-${++urlSeq}`);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    // First image fails decode; second image succeeds
    let imgAttempt = 0;
    class PartialMockImage extends EventTarget {
      naturalWidth = 100;
      naturalHeight = 100;
      set src(_val: string) {
        imgAttempt += 1;
        const failThis = imgAttempt === 1;
        queueMicrotask(() => {
          this.dispatchEvent(new Event(failThis ? 'error' : 'load'));
        });
      }
    }
    vi.stubGlobal('Image', PartialMockImage);

    const origGetContext = Object.getOwnPropertyDescriptor(
      HTMLCanvasElement.prototype,
      'getContext',
    );
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value() {
        return {
          clearRect: vi.fn(),
          drawImage: vi.fn(),
          save: vi.fn(),
          restore: vi.fn(),
          beginPath: vi.fn(),
          rect: vi.fn(),
          clip: vi.fn(),
          moveTo: vi.fn(),
          lineTo: vi.fn(),
          stroke: vi.fn(),
          fillRect: vi.fn(),
          getImageData: (_x: number, _y: number, w: number, h: number) => ({
            data: new Uint8ClampedArray(w * h * 4).fill(120),
          }),
        };
      },
    });

    let activeWorkers = 0;
    let maxConcurrentWorkers = 0;
    let totalWorkerRuns = 0;
    class StubCompressWorker {
      private listeners = new Map<string, Set<(e: { data: unknown }) => void>>();
      private timerId: ReturnType<typeof setTimeout> | null = null;
      private isActive = false;
      addEventListener(type: string, fn: (e: { data: unknown }) => void) {
        const set = this.listeners.get(type) ?? new Set();
        set.add(fn);
        this.listeners.set(type, set);
      }
      removeEventListener(type: string, fn: (e: { data: unknown }) => void) {
        this.listeners.get(type)?.delete(fn);
      }
      postMessage() {
        totalWorkerRuns += 1;
        this.isActive = true;
        activeWorkers += 1;
        maxConcurrentWorkers = Math.max(maxConcurrentWorkers, activeWorkers);
        this.timerId = setTimeout(() => {
          this.timerId = null;
          if (!this.isActive) return;
          this.isActive = false;
          activeWorkers -= 1;
          for (const fn of this.listeners.get('message') ?? []) {
            fn({ data: { type: 'result', data: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]) } });
          }
        }, 15);
      }
      terminate() {
        if (this.timerId !== null) {
          clearTimeout(this.timerId);
          this.timerId = null;
        }
        if (this.isActive) {
          this.isActive = false;
          activeWorkers -= 1;
        }
      }
    }
    vi.stubGlobal('Worker', StubCompressWorker);

    try {
      render(CompressWorkbench);

      const input = screen.getByLabelText('Choose images');
      expect(input.getAttribute('accept')).toBe('.jpg,.jpeg,.png,.webp,image/*');

      const badFile = new File([new Uint8Array([0, 0])], 'corrupt.jpg', { type: 'image/jpeg' });
      const goodFile = new File([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])], 'good.jpg', {
        type: 'image/jpeg',
      });
      await user.upload(input, [badFile, goodFile]);

      // Good image succeeds even though badFile failed decode!
      await waitFor(() => {
        expect(screen.getByText(/8 B → 4 B/)).toBeTruthy();
      });
      const runsBeforeToggle = totalWorkerRuns;
      expect(runsBeforeToggle).toBeGreaterThanOrEqual(1);

      // Rapidly toggle quality presets ending on a new preset — debounces & runs strictly <= 1 concurrent worker
      await user.click(screen.getByRole('radio', { name: 'Small' }));
      await user.click(screen.getByRole('radio', { name: 'High' }));
      await user.click(screen.getByRole('radio', { name: 'Small' }));

      await waitFor(() => {
        expect(totalWorkerRuns).toBeGreaterThan(runsBeforeToggle);
      });
      expect(maxConcurrentWorkers).toBe(1);
      expect(screen.queryByText(/Offline unavailable codecs/i)).toBeNull();

      // WorkbenchHeader border + ShortcutsPopover with ⌘/Ctrl notation
      const heading = screen.getByRole('heading', { level: 1, name: 'Image Compress & Convert' });
      const header = heading.closest('header');
      expect(header?.className).toContain('border-b');

      // Multi-image strip byte readouts use tabular-nums
      const batchOption = screen.getByRole('option', { name: /good\.jpg/i });
      expect(batchOption.innerHTML).toContain('tabular-nums');

      // InspectorDisclosure for Advanced wires aria-controls and reveals resize/quality controls
      const advancedToggle = screen.getByRole('button', { name: /advanced/i });
      expect(advancedToggle.getAttribute('aria-expanded')).toBe('false');
      const controlsId = advancedToggle.getAttribute('aria-controls');
      expect(controlsId).toBeTruthy();
      await user.click(advancedToggle);
      expect(advancedToggle.getAttribute('aria-expanded')).toBe('true');
      expect(document.getElementById(controlsId ?? '')).toBeTruthy();
      expect(screen.getByLabelText('Max width')).toBeTruthy();

      // Self-framed ActionExportBar with Reset button (no manual -mx-4 sticky wrapper)
      const resetBtn = screen.getByRole('button', { name: 'Reset' });
      const actionBar = resetBtn.parentElement;
      expect(actionBar?.className).toContain('-mx-5');
      expect(actionBar?.className).toContain('sticky');
      expect(actionBar?.parentElement?.className).not.toContain('-mx-4');
    } finally {
      if (origGetContext) {
        Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', origGetContext);
      } else {
        Reflect.deleteProperty(HTMLCanvasElement.prototype, 'getContext');
      }
      vi.unstubAllGlobals();
    }
  });
});

describe('COMPRESS_GUARDRAIL_POLICY', () => {
  const mobileIos: DeviceProfile = { isMobile: true, isIosSafari: true };
  const desktop: DeviceProfile = { isMobile: false, isIosSafari: false };

  it('preserves mobile and desktop batch count, total size, and iOS canvas fatal thresholds', () => {
    expect(
      evaluateGuardrails(COMPRESS_GUARDRAIL_POLICY, {
        device: mobileIos,
        fileCount: 20,
        totalBytes: 50 * BYTES_PER_MB,
      }).hasSoftWarning,
    ).toBe(false);

    const mobileOver = evaluateGuardrails(COMPRESS_GUARDRAIL_POLICY, {
      device: mobileIos,
      fileCount: 21,
      totalBytes: 51 * BYTES_PER_MB,
      imageWidth: 5000,
      imageHeight: 4000,
    });
    expect(mobileOver.softWarnings).toEqual([
      {
        code: 'COMPRESS_COUNT',
        message: 'Large batch (> 20 images) will process one at a time and may take a moment.',
      },
      {
        code: 'COMPRESS_TOTAL_SIZE',
        message: 'Large total batch size (> 50 MB) may pressure browser memory.',
      },
    ]);
    expect(mobileOver.fatalFlags.exceedsIosCanvasLimit).toBe(true);
    expect(mobileOver.canProceedWithOverride).toBe(false);

    const desktopOver = evaluateGuardrails(COMPRESS_GUARDRAIL_POLICY, {
      device: desktop,
      fileCount: 51,
      totalBytes: 251 * BYTES_PER_MB,
      imageWidth: 5000,
      imageHeight: 4000,
    });
    expect(desktopOver.softWarnings).toEqual([
      {
        code: 'COMPRESS_COUNT',
        message: 'Large batch (> 50 images) will process one at a time and may take a moment.',
      },
      {
        code: 'COMPRESS_TOTAL_SIZE',
        message: 'Large total batch size (> 250 MB) may pressure browser memory.',
      },
    ]);
    expect(desktopOver.fatalFlags.exceedsIosCanvasLimit).toBe(false);
    expect(desktopOver.canProceedWithOverride).toBe(true);
  });
});
