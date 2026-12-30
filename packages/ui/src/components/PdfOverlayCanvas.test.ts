// @vitest-environment happy-dom
import { nextTick } from 'vue';
import { cleanup, render } from '@testing-library/vue';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import PdfOverlayCanvas from './PdfOverlayCanvas.vue';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('PdfOverlayCanvas', () => {
  it('redraws onto the remounted canvas when loading toggles true -> false with unchanged pageImage and renderKey', async () => {
    const draw = vi.fn<(canvas: HTMLCanvasElement, pageImage: HTMLImageElement) => void>();
    const pageImage = document.createElement('img');
    const bounds = { minWidth: 0.05, minHeight: 0.05, maxWidth: 0.9, maxHeight: 0.9 };

    const view = render(PdfOverlayCanvas, {
      props: {
        pageImage,
        ariaLabel: 'Page 1 canvas',
        loading: false,
        renderKey: 'v1',
        bounds,
        draw,
        onPointerDownHit: () => ({ kind: 'handled' as const }),
      },
    });
    await nextTick();
    expect(draw).toHaveBeenCalledTimes(1);
    const firstCanvas = draw.mock.calls[0]?.[0];

    await view.rerender({ loading: true });
    await nextTick();
    expect(view.queryByRole('img')).toBeNull();

    await view.rerender({ loading: false });
    await nextTick();
    const secondCanvas = view.getByRole('img');
    expect(secondCanvas).not.toBe(firstCanvas);
    expect(draw).toHaveBeenCalledTimes(2);
    expect(draw).toHaveBeenLastCalledWith(secondCanvas, pageImage);
  });
});
