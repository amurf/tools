import { nextTick } from 'vue';
import { cleanup, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { BYTES_PER_MB, evaluateGuardrails, type DeviceProfile } from '@suite/core';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import StitchWorkbench from './StitchWorkbench.vue';
import { STITCH_GUARDRAIL_POLICY } from './useStitchWorkbench.ts';

const mockCreateObjectURL = vi.fn(() => 'blob:mock-stitch-url');
const mockRevokeObjectURL = vi.fn();
const origGetContext = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'getContext');
const origToBlob = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'toBlob');
const origClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

vi.mock('vue-router', () => ({
  onBeforeRouteLeave: vi.fn(),
}));

afterEach(() => {
  cleanup();
  if (origGetContext) {
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', origGetContext);
  } else {
    Reflect.deleteProperty(HTMLCanvasElement.prototype, 'getContext');
  }
  if (origToBlob) {
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', origToBlob);
  } else {
    Reflect.deleteProperty(HTMLCanvasElement.prototype, 'toBlob');
  }
  if (origClipboard) {
    Object.defineProperty(navigator, 'clipboard', origClipboard);
  } else {
    Reflect.deleteProperty(navigator, 'clipboard');
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubBrowserImageAndCanvas() {
  let urlSeq = 0;
  mockCreateObjectURL.mockImplementation(() => `blob:mock-stitch-${++urlSeq}`);
  mockRevokeObjectURL.mockReset();
  vi.spyOn(URL, 'createObjectURL').mockImplementation(mockCreateObjectURL);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(mockRevokeObjectURL);

  // Stub Image decode in happy-dom (supports addEventListener('load', ...))
  class MockImage extends EventTarget {
    naturalWidth = 400;
    naturalHeight = 600;
    set src(_value: string) {
      queueMicrotask(() => {
        this.dispatchEvent(new Event('load'));
      });
    }
  }
  vi.stubGlobal('Image', MockImage);

  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value() {
      return {
        clearRect: vi.fn(),
        fillRect: vi.fn(),
        drawImage: vi.fn(),
        save: vi.fn(),
        restore: vi.fn(),
        beginPath: vi.fn(),
        rect: vi.fn(),
        clip: vi.fn(),
        translate: vi.fn(),
        rotate: vi.fn(),
        fillStyle: '#ffffff',
        getImageData: (_x: number, _y: number, w: number, h: number) => ({
          data: new Uint8ClampedArray(w * h * 4).fill(128),
        }),
      };
    },
  });
}

describe('StitchWorkbench', () => {
  it('renders Stage 1 intake dropzone, enters Stage 2 on image selection, consolidates Advanced disclosure, switches modes, and resets cleanly', async () => {
    stubBrowserImageAndCanvas();
    const user = userEvent.setup();

    render(StitchWorkbench);

    expect(
      screen.getByRole('heading', { level: 1, name: 'Screenshot Stitcher & ID Sheet' }),
    ).toBeTruthy();

    const fileInput = screen.getByLabelText('Choose images');
    const file1 = new File([new Uint8Array([1, 2, 3])], 'shot-1.png', { type: 'image/png' });
    const file2 = new File([new Uint8Array([4, 5, 6])], 'shot-2.png', { type: 'image/png' });
    await user.upload(fileInput, [file1, file2]);

    await waitFor(() => {
      expect(screen.getByRole('img', { name: /stitched preview canvas/i })).toBeTruthy();
    });

    // Vertical stitch of two 400x600 images -> 400x1200 px
    expect(screen.getByText(/400×1200 px/)).toBeTruthy();

    // Preview zoom toggle meets >= 44px mobile touch target
    const zoomBtn = screen.getByRole('button', { name: 'Fit' });
    expect(zoomBtn.className).toContain('min-h-11');

    // Per-card action group hides at rest on desktop until hover/focus
    const rotateBtn = screen.getByRole('button', { name: 'Rotate shot-1.png 90 degrees' });
    expect(rotateBtn.parentElement?.className).toContain('md:opacity-0');
    expect(rotateBtn.parentElement?.className).toContain('md:group-hover:opacity-100');
    expect(rotateBtn.parentElement?.className).toContain('md:group-focus-within:opacity-100');

    // Single consolidated Advanced InspectorDisclosure (not two separate Advanced buttons)
    expect(screen.getAllByRole('button', { name: /^Advanced/i })).toHaveLength(1);
    const advancedBtn = screen.getByRole('button', { name: /^Advanced/i });
    expect(advancedBtn.getAttribute('aria-expanded')).toBe('false');
    expect(advancedBtn.getAttribute('aria-controls')).toBeTruthy();
    await user.click(advancedBtn);
    expect(advancedBtn.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByLabelText('Top trim (status bar)')).toBeTruthy();
    expect(screen.getByLabelText('Bottom trim (footer)')).toBeTruthy();
    expect(screen.getByLabelText('Outer margin')).toBeTruthy();
    expect(screen.getByRole('radiogroup', { name: 'Background fill' })).toBeTruthy();

    // Switch layout mode to ID Sheet -> updates output to A4 @ 300 DPI (2480x3508 px)
    await user.click(screen.getByRole('radio', { name: 'ID Sheet' }));
    await waitFor(() => {
      expect(screen.getByText(/2480×3508 px/)).toBeTruthy();
    });

    // Switch to Horizontal Side-by-Side via keyboard shortcut `2` -> 800x600 px
    await user.keyboard('2');
    await waitFor(() => {
      expect(screen.getByText(/800×600 px/)).toBeTruthy();
    });

    // Click Reset -> returns to Stage 1 and revokes ObjectURLs
    expect(screen.queryByRole('button', { name: 'Wipe' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    await waitFor(() => {
      expect(screen.getByLabelText('Choose images')).toBeTruthy();
    });
    expect(mockRevokeObjectURL).toHaveBeenCalled();
  });

  it('keeps overlapRunner alive after Wipe so a second overlap detection succeeds, broadens accept, supports Safari Promise ClipboardItem, raises seamSliderMax above 800, and guards stage paste', async () => {
    stubBrowserImageAndCanvas();
    const user = userEvent.setup();

    // Provide realistic canvas toBlob
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
      configurable: true,
      value(cb: (blob: Blob | null) => void, mime = 'image/png') {
        queueMicrotask(() => cb(new Blob([new Uint8Array([1, 2, 3])], { type: mime })));
      },
    });

    // Stub Worker so createOverlapDetectorRunner uses the real EphemeralWorkerRunner lifecycle
    class FakeOverlapWorker {
      private listeners = new Map<string, Set<(e: { data: unknown }) => void>>();
      addEventListener(type: string, fn: (e: { data: unknown }) => void) {
        const set = this.listeners.get(type) ?? new Set();
        set.add(fn);
        this.listeners.set(type, set);
      }
      removeEventListener(type: string, fn: (e: { data: unknown }) => void) {
        this.listeners.get(type)?.delete(fn);
      }
      postMessage() {
        queueMicrotask(() => {
          for (const fn of this.listeners.get('message') ?? []) {
            fn({
              data: { type: 'result', data: { overlapPx: 300, meanDiff: 1.2, confidence: 0.9 } },
            });
          }
        });
      }
      terminate() {}
    }
    vi.stubGlobal('Worker', FakeOverlapWorker);

    // Stub Safari-style ClipboardItem & navigator.clipboard.write
    const clipboardPayloads: Record<string, unknown>[] = [];
    class MockClipboardItem {
      readonly items: Record<string, unknown>;
      constructor(items: Record<string, unknown>) {
        this.items = items;
        clipboardPayloads.push(items);
      }
    }
    vi.stubGlobal('ClipboardItem', MockClipboardItem);
    const writeSpy = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { write: writeSpy },
    });

    // Use tall images (400x2400) so maxSeamOverlapPx = 1200 > 800
    class TallImage extends EventTarget {
      naturalWidth = 400;
      naturalHeight = 2400;
      set src(_value: string) {
        queueMicrotask(() => this.dispatchEvent(new Event('load')));
      }
    }
    vi.stubGlobal('Image', TallImage);

    render(StitchWorkbench);

    const fileInput = screen.getByLabelText('Choose images');
    expect(fileInput.getAttribute('accept')).toBe('.jpg,.jpeg,.png,.webp,image/*');

    const file1 = new File([new Uint8Array([1, 2, 3])], 'a.png', { type: 'image/png' });
    const file2 = new File([new Uint8Array([4, 5, 6])], 'b.png', { type: 'image/png' });
    await user.upload(fileInput, [file1, file2]);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Auto-detect overlap/i })).toBeTruthy();
    });

    // Seam slider max should not be clamped down to 800 when maxSeamOverlapPx is 1200
    const overlapSlider = screen.getByLabelText<HTMLInputElement>('Scroll overlap');
    expect(Number(overlapSlider.max)).toBeGreaterThanOrEqual(1200);

    // Add more images input also has broadened accept
    expect(screen.getByLabelText('Add images').getAttribute('accept')).toBe(
      '.jpg,.jpeg,.png,.webp,image/*',
    );

    // First auto-detect overlap succeeds (and reveals mobile-safe Reset seam button)
    await user.click(screen.getByRole('button', { name: /Auto-detect overlap/i }));
    await waitFor(() => {
      expect(screen.getByText(/Detected \d+ px scroll overlap/i)).toBeTruthy();
    });
    const resetSeamBtn = screen.getByRole('button', { name: 'Reset seam' });
    expect(resetSeamBtn.className).toContain('min-h-11');

    // Copy image passes Promise<Blob> synchronously to ClipboardItem for Safari
    await user.click(screen.getByRole('button', { name: /Copy image/i }));
    await waitFor(() => {
      expect(writeSpy).toHaveBeenCalledTimes(1);
    });
    expect(clipboardPayloads[0]?.['image/png']).toBeInstanceOf(Promise);

    // Clipboard failure shows non-success severity toast tone (not green success)
    writeSpy.mockRejectedValueOnce(new Error('Clipboard denied'));
    await user.click(screen.getByRole('button', { name: /(?:Copy image|Copied ✓)/i }));
    await waitFor(() => {
      expect(screen.getByText(/Could not copy image to clipboard/i)).toBeTruthy();
    });
    const failureToast = screen.getByRole('status');
    expect(failureToast.className).toMatch(/border-(?:warning|danger)\/60/);

    // Paste from an editable input should be ignored by onStagePaste (wait across async decode microtasks)
    const inputEl = document.createElement('input');
    document.body.appendChild(inputEl);
    try {
      const pasteEvent = new Event('paste', { bubbles: true });
      Object.defineProperty(pasteEvent, 'clipboardData', {
        value: { files: [new File([new Uint8Array([9])], 'ignored.png', { type: 'image/png' })] },
      });
      inputEl.dispatchEvent(pasteEvent);
    } finally {
      inputEl.remove();
    }
    await nextTick();
    await Promise.resolve();
    await nextTick();
    expect(screen.getByText(/2 images ·/)).toBeTruthy();

    // Reset and reload 2 new images -> second auto-detect overlap MUST succeed (runner not disposed!)
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    const fileInput2 = await screen.findByLabelText('Choose images');
    const file3 = new File([new Uint8Array([7, 8, 9])], 'c.png', { type: 'image/png' });
    const file4 = new File([new Uint8Array([10, 11, 12])], 'd.png', { type: 'image/png' });
    await user.upload(fileInput2, [file3, file4]);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Auto-detect overlap/i })).toBeTruthy();
    });
    await user.click(screen.getByRole('button', { name: /Auto-detect overlap/i }));
    await waitFor(() => {
      expect(screen.getByText(/Detected \d+ px scroll overlap/i)).toBeTruthy();
    });
    expect(screen.queryByText(/could not complete/i)).toBeNull();
  });
});

describe('STITCH_GUARDRAIL_POLICY', () => {
  const mobileIos: DeviceProfile = { isMobile: true, isIosSafari: true };
  const desktop: DeviceProfile = { isMobile: false, isIosSafari: false };

  it('verifies mobile/desktop batch count and total size thresholds, messages, and fatal flags', () => {
    const mobileAtLimit = evaluateGuardrails(STITCH_GUARDRAIL_POLICY, {
      device: mobileIos,
      fileCount: 8,
      totalBytes: 30 * BYTES_PER_MB,
      imageWidth: 5000,
      imageHeight: 4000,
    });
    expect(mobileAtLimit.hasSoftWarning).toBe(false);
    expect(mobileAtLimit.fatalFlags).toEqual({
      exceedsIosCanvasLimit: false,
      shouldClampCanvasEdge: false,
      clampMaxEdgePx: null,
      useArmoredTextBlock: false,
      exceedsLosslessBypassLimit: false,
    });
    expect(mobileAtLimit.canProceedWithOverride).toBe(true);

    const mobileOver = evaluateGuardrails(STITCH_GUARDRAIL_POLICY, {
      device: mobileIos,
      fileCount: 9,
      totalBytes: 30 * BYTES_PER_MB + 1,
    });
    expect(mobileOver.softWarnings).toEqual([
      {
        code: 'STITCH_COUNT',
        message:
          'Large stitch batch (> 8 images) may be slow or scaled down to stay within browser canvas limits.',
      },
      {
        code: 'STITCH_TOTAL_SIZE',
        message: 'Large total image size (> 30 MB) may pressure browser memory.',
      },
    ]);
    expect(mobileOver.fatalFlags).toEqual({
      exceedsIosCanvasLimit: false,
      shouldClampCanvasEdge: false,
      clampMaxEdgePx: null,
      useArmoredTextBlock: false,
      exceedsLosslessBypassLimit: false,
    });
    expect(mobileOver.canProceedWithOverride).toBe(true);

    const desktopAtLimit = evaluateGuardrails(STITCH_GUARDRAIL_POLICY, {
      device: desktop,
      fileCount: 20,
      totalBytes: 100 * BYTES_PER_MB,
    });
    expect(desktopAtLimit.hasSoftWarning).toBe(false);

    const desktopOver = evaluateGuardrails(STITCH_GUARDRAIL_POLICY, {
      device: desktop,
      fileCount: 21,
      totalBytes: 100 * BYTES_PER_MB + 1,
    });
    expect(desktopOver.softWarnings).toEqual([
      {
        code: 'STITCH_COUNT',
        message:
          'Large stitch batch (> 20 images) may be slow or scaled down to stay within browser canvas limits.',
      },
      {
        code: 'STITCH_TOTAL_SIZE',
        message: 'Large total image size (> 100 MB) may pressure browser memory.',
      },
    ]);
    expect(desktopOver.fatalFlags).toEqual({
      exceedsIosCanvasLimit: false,
      shouldClampCanvasEdge: false,
      clampMaxEdgePx: null,
      useArmoredTextBlock: false,
      exceedsLosslessBypassLimit: false,
    });
    expect(desktopOver.canProceedWithOverride).toBe(true);
  });
});
