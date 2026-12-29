import {
  BYTES_PER_MB,
  evaluateGuardrails,
  MOBILE_EDIT_MAX_EDGE_PX,
  toExactArrayBuffer,
  type DeviceProfile,
} from '@suite/core';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import EditWorkbench from './EditWorkbench.vue';
import { EDIT_GUARDRAIL_POLICY } from './useEditWorkbench.ts';

vi.mock('vue-router', () => ({
  onBeforeRouteLeave: vi.fn(),
}));

const origGetContext = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'getContext');
const origToBlob = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'toBlob');
const origClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

function buildExifOrientation6Jpeg(): Uint8Array {
  const exif = new Uint8Array([
    0x45,
    0x78,
    0x69,
    0x66,
    0x00,
    0x00, // Exif\0\0
    0x4d,
    0x4d,
    0x00,
    0x2a,
    0x00,
    0x00,
    0x00,
    0x08, // MM, 42, IFD0 offset 8
    0x00,
    0x01, // 1 entry
    0x01,
    0x12,
    0x00,
    0x03,
    0x00,
    0x00,
    0x00,
    0x01,
    0x00,
    0x06,
    0x00,
    0x00, // Orientation = 6
    0x00,
    0x00,
    0x00,
    0x00,
  ]);
  const app1 = new Uint8Array(4 + exif.length);
  app1[0] = 0xff;
  app1[1] = 0xe1;
  app1[2] = ((exif.length + 2) >> 8) & 0xff;
  app1[3] = (exif.length + 2) & 0xff;
  app1.set(exif, 4);

  const jpg = new Uint8Array(2 + app1.length + 2);
  jpg[0] = 0xff;
  jpg[1] = 0xd8;
  jpg.set(app1, 2);
  jpg[jpg.length - 2] = 0xff;
  jpg[jpg.length - 1] = 0xd9;
  return jpg;
}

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

describe('EditWorkbench runtime fixes', () => {
  it('stays on Stage 1 on undecodable image and broadens accept attribute', async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:broken-edit');
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    class FailingImage extends EventTarget {
      naturalWidth = 0;
      naturalHeight = 0;
      set src(_val: string) {
        queueMicrotask(() => this.dispatchEvent(new Event('error')));
      }
    }
    vi.stubGlobal('Image', FailingImage);

    render(EditWorkbench);

    const input = screen.getByLabelText('Choose image');
    expect(input.getAttribute('accept')).toBe('.jpg,.jpeg,.png,.webp,image/*');

    const badFile = new File([new Uint8Array([0, 1, 2])], 'corrupt.jpg', { type: 'image/jpeg' });
    await user.upload(input, badFile);

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Could not decode image file.');
    });
    // Must stay on Stage 1 (Choose image still present, NOT trapped in Stage 2!)
    expect(screen.getByLabelText('Choose image')).toBeTruthy();
    expect(revokeSpy).toHaveBeenCalledWith('blob:broken-edit');
  });

  it('bakes EXIF Orientation via Canvas re-encode for portrait JPEGs instead of blindly stripping APP1', async () => {
    const user = userEvent.setup();
    let seq = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:edit-orient-${++seq}`);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    class UprightMockImage extends EventTarget {
      naturalWidth = 600;
      naturalHeight = 800;
      set src(_val: string) {
        queueMicrotask(() => this.dispatchEvent(new Event('load')));
      }
    }
    vi.stubGlobal('Image', UprightMockImage);

    const toBlobSpy = vi.fn((cb: (blob: Blob | null) => void, mime: string = 'image/jpeg') => {
      queueMicrotask(() =>
        cb(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: mime })),
      );
    });
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value() {
        return {
          save: vi.fn(),
          restore: vi.fn(),
          translate: vi.fn(),
          scale: vi.fn(),
          rotate: vi.fn(),
          drawImage: vi.fn(),
          clearRect: vi.fn(),
          fillRect: vi.fn(),
        };
      },
    });
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
      configurable: true,
      value: toBlobSpy,
    });

    render(EditWorkbench);

    const input = screen.getByLabelText('Choose image');
    const portraitBytes = buildExifOrientation6Jpeg();
    const portraitFile = new File([toExactArrayBuffer(portraitBytes)], 'iphone-portrait.jpg', {
      type: 'image/jpeg',
    });
    await user.upload(input, portraitFile);

    // Wait for EXIF inspection to finish and recognize orientation bake requirement
    await waitFor(() => {
      expect(screen.getByText(/orientation/i)).toBeTruthy();
    });

    const exportBtn = screen.getByRole('button', { name: /strip metadata|export/i });
    await user.click(exportBtn);

    await waitFor(() => {
      expect(toBlobSpy).toHaveBeenCalledTimes(1);
    });
    expect(toBlobSpy.mock.calls[0]?.[1]).toBe('image/jpeg');
  });

  it('passes Promise<Blob> synchronously to ClipboardItem for Safari and guards first-drag nextTick race', async () => {
    const user = userEvent.setup();
    let seq = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:edit-race-${++seq}`);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    class MockImage extends EventTarget {
      naturalWidth = 400;
      naturalHeight = 300;
      set src(_val: string) {
        queueMicrotask(() => this.dispatchEvent(new Event('load')));
      }
    }
    vi.stubGlobal('Image', MockImage);

    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value() {
        return {
          save: vi.fn(),
          restore: vi.fn(),
          translate: vi.fn(),
          scale: vi.fn(),
          rotate: vi.fn(),
          drawImage: vi.fn(),
          clearRect: vi.fn(),
          fillRect: vi.fn(),
        };
      },
    });
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
      configurable: true,
      value(cb: (blob: Blob | null) => void, mime = 'image/png') {
        queueMicrotask(() =>
          cb(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: mime })),
        );
      },
    });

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

    render(EditWorkbench);

    const input = screen.getByLabelText('Choose image');
    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'shot.png', {
      type: 'image/png',
    });
    await user.upload(input, file);

    // Stage 2 starts with <img> preview before canvas activates
    const previewImg = await screen.findByAltText('Editable canvas for shot.png');
    vi.spyOn(previewImg, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 400,
      height: 300,
      right: 400,
      bottom: 300,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    // Fire pointerdown then immediate pointerup BEFORE nextTick resolves -> must NOT stay stuck dragging!
    const downEvt = new Event('pointerdown', { bubbles: true });
    Object.defineProperty(downEvt, 'clientX', { value: 50 });
    Object.defineProperty(downEvt, 'clientY', { value: 50 });
    Object.defineProperty(downEvt, 'pointerId', { value: 7 });
    previewImg.dispatchEvent(downEvt);

    const upEvt = new Event('pointerup', { bubbles: true });
    Object.defineProperty(upEvt, 'pointerId', { value: 7 });
    window.dispatchEvent(upEvt);

    // Wait until <canvas> has actually replaced the initial <img> preview
    let canvas!: HTMLCanvasElement;
    await waitFor(() => {
      const el = screen.getByRole('img', { name: 'Editable canvas for shot.png' });
      expect(el).toBeInstanceOf(HTMLCanvasElement);
      if (el instanceof HTMLCanvasElement) {
        canvas = el;
      }
    });
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 400,
      height: 300,
      right: 400,
      bottom: 300,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    // Moving pointer on the mounted <canvas> afterwards should NOT commit a stray redaction box
    await fireEvent.pointerMove(canvas, { clientX: 250, clientY: 200 });
    await fireEvent.pointerUp(canvas, { clientX: 250, clientY: 200 });
    expect(screen.getByRole<HTMLButtonElement>('button', { name: /Undo/i }).disabled).toBe(true);

    // Copy image passes Promise<Blob> synchronously to ClipboardItem
    await user.click(screen.getByRole('button', { name: /Copy image/i }));
    await waitFor(() => {
      expect(writeSpy).toHaveBeenCalledTimes(1);
    });
    expect(clipboardPayloads[0]?.['image/png']).toBeInstanceOf(Promise);
  });

  it('uses WorkbenchHeader, self-framed ActionExportBar, InspectorDisclosure for EXIF, >=44px mobile color swatches, and non-success toast tones on clipboard errors', async () => {
    const user = userEvent.setup();
    let seq = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:edit-ui-${++seq}`);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    class MockImage extends EventTarget {
      naturalWidth = 320;
      naturalHeight = 240;
      set src(_val: string) {
        queueMicrotask(() => this.dispatchEvent(new Event('load')));
      }
    }
    vi.stubGlobal('Image', MockImage);

    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value() {
        return {
          save: vi.fn(),
          restore: vi.fn(),
          translate: vi.fn(),
          scale: vi.fn(),
          rotate: vi.fn(),
          drawImage: vi.fn(),
          clearRect: vi.fn(),
          fillRect: vi.fn(),
        };
      },
    });
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
      configurable: true,
      value(cb: (blob: Blob | null) => void, mime = 'image/png') {
        queueMicrotask(() =>
          cb(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: mime })),
        );
      },
    });

    class MockClipboardItem {
      readonly items: Record<string, unknown>;
      constructor(items: Record<string, unknown>) {
        this.items = items;
      }
    }
    vi.stubGlobal('ClipboardItem', MockClipboardItem);
    const writeSpy = vi.fn(async () => {
      throw new Error('NotAllowedError');
    });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { write: writeSpy },
    });

    render(EditWorkbench);

    const input = screen.getByLabelText('Choose image');
    const jpegBytes = buildExifOrientation6Jpeg();
    const file = new File([toExactArrayBuffer(jpegBytes)], 'photo.jpg', { type: 'image/jpeg' });
    await user.upload(input, file);

    // WorkbenchHeader hairline border
    const heading = await screen.findByRole('heading', {
      level: 1,
      name: 'Image Editor & Redactor',
    });
    expect(heading.closest('header')?.className).toContain('border-b');

    // Self-framed ActionExportBar with Reset button (no legacy -mx-4 outer wrapper)
    const resetBtn = screen.getByRole('button', { name: 'Reset' });
    const actionBar = resetBtn.parentElement;
    expect(actionBar?.className).toContain('-mx-5');
    expect(actionBar?.className).toContain('sticky');
    expect(actionBar?.parentElement?.className).not.toContain('-mx-4');

    // EXIF & GPS InspectorDisclosure starts collapsed and wires aria-controls
    const exifToggle = screen.getByRole('button', { name: /exif & gps/i });
    expect(exifToggle.getAttribute('aria-expanded')).toBe('false');
    const exifPanelId = exifToggle.getAttribute('aria-controls');
    expect(exifPanelId).toBeTruthy();
    expect(document.getElementById(exifPanelId ?? '')).toBeNull();
    await user.click(exifToggle);
    expect(exifToggle.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById(exifPanelId ?? '')).toBeTruthy();

    // Markup inspector: Color label matches standard typography & swatches have >=44px mobile target
    await user.click(screen.getByRole('radio', { name: 'Markup' }));
    const colorLabel = screen.getByText('Color');
    expect(colorLabel.className).toContain('text-[11px]');
    expect(colorLabel.className).toContain('font-medium');
    const redSwatch = screen.getByRole('radio', { name: 'Red' });
    expect(redSwatch.className).toContain('h-11');
    expect(redSwatch.className).toContain('w-11');

    // Clipboard failure shows non-success (danger) toast tone, never green bg-success
    await user.click(screen.getByRole('button', { name: /Copy image/i }));
    const blockedToast = await screen.findByRole('status');
    expect(blockedToast.textContent).toContain('Clipboard copy blocked');
    expect(blockedToast.className).toContain('border-danger/60');
    expect(blockedToast.innerHTML).not.toContain('bg-success');

    // Unsupported clipboard API shows warning toast tone, never green bg-success
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: undefined,
    });
    await user.click(screen.getByRole('button', { name: /Copy image/i }));
    await waitFor(() => {
      const unsupportedToast = screen.getByRole('status');
      expect(unsupportedToast.textContent).toContain('not supported');
      expect(unsupportedToast.className).toContain('border-warning/60');
      expect(unsupportedToast.innerHTML).not.toContain('bg-success');
    });
  });
});

describe('EDIT_GUARDRAIL_POLICY', () => {
  const mobileIos: DeviceProfile = { isMobile: true, isIosSafari: true };
  const desktop: DeviceProfile = { isMobile: false, isIosSafari: false };

  it('preserves megapixel, file size, and lossless-aware canvas fatal thresholds', () => {
    const mobileLossless = evaluateGuardrails(EDIT_GUARDRAIL_POLICY, {
      device: mobileIos,
      totalBytes: 21 * BYTES_PER_MB,
      imageWidth: 5000,
      imageHeight: 3000,
      isLosslessMetadataOnly: true,
    });
    expect(mobileLossless.softWarnings).toEqual([
      {
        code: 'EDIT_MEGAPIXELS',
        message: 'High-resolution image (> 12 MP) may require scaling on this device.',
      },
      {
        code: 'EDIT_SIZE',
        message: 'Large image file (> 20 MB) may pressure browser memory.',
      },
    ]);
    expect(mobileLossless.fatalFlags.exceedsLosslessBypassLimit).toBe(false);
    expect(mobileLossless.fatalFlags.shouldClampCanvasEdge).toBe(false);
    expect(mobileLossless.fatalFlags.exceedsIosCanvasLimit).toBe(false);

    const mobileVisual = evaluateGuardrails(EDIT_GUARDRAIL_POLICY, {
      device: mobileIos,
      totalBytes: 10 * BYTES_PER_MB,
      imageWidth: 5000,
      imageHeight: 4000,
      isLosslessMetadataOnly: false,
    });
    expect(mobileVisual.fatalFlags.shouldClampCanvasEdge).toBe(true);
    expect(mobileVisual.fatalFlags.clampMaxEdgePx).toBe(MOBILE_EDIT_MAX_EDGE_PX);
    expect(mobileVisual.fatalFlags.exceedsIosCanvasLimit).toBe(true);

    const desktopOver = evaluateGuardrails(EDIT_GUARDRAIL_POLICY, {
      device: desktop,
      totalBytes: 51 * BYTES_PER_MB,
      imageWidth: 8000,
      imageHeight: 5500,
      isLosslessMetadataOnly: true,
    });
    expect(desktopOver.softWarnings).toEqual([
      {
        code: 'EDIT_MEGAPIXELS',
        message: 'High-resolution image (> 40 MP) may require scaling on this device.',
      },
      {
        code: 'EDIT_SIZE',
        message: 'Large image file (> 50 MB) may pressure browser memory.',
      },
    ]);
    expect(desktopOver.fatalFlags.exceedsLosslessBypassLimit).toBe(true);
  });
});
