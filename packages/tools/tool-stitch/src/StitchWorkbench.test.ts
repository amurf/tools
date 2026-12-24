import { cleanup, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import StitchWorkbench from './StitchWorkbench.vue';

const mockCreateObjectURL = vi.fn(() => 'blob:mock-stitch-url');
const mockRevokeObjectURL = vi.fn();
const origGetContext = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'getContext');

vi.mock('vue-router', () => ({
  onBeforeRouteLeave: vi.fn(),
}));

afterEach(() => {
  cleanup();
  if (origGetContext) {
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', origGetContext);
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubBrowserImageAndCanvas() {
  let urlSeq = 0;
  mockCreateObjectURL.mockImplementation(() => `blob:mock-stitch-${++urlSeq}`);
  mockRevokeObjectURL.mockReset();
  vi.stubGlobal('URL', {
    ...URL,
    createObjectURL: mockCreateObjectURL,
    revokeObjectURL: mockRevokeObjectURL,
  });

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
      };
    },
  });
}

describe('StitchWorkbench', () => {
  it('renders Stage 1 intake dropzone, enters Stage 2 on image selection, switches modes, and wipes cleanly', async () => {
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

    // Click Wipe -> returns to Stage 1 and revokes ObjectURLs
    await user.click(screen.getByRole('button', { name: 'Wipe' }));
    await waitFor(() => {
      expect(screen.getByLabelText('Choose images')).toBeTruthy();
    });
    expect(mockRevokeObjectURL).toHaveBeenCalled();
  });
});
