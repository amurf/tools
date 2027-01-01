// @vitest-environment happy-dom
import { defineComponent, h, nextTick } from 'vue';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { createObjectUrlRegistry } from '@tools/core';
import {
  usePdfOverlayEditor,
  type PdfOverlayEditorController,
  type PdfOverlayItem,
} from '../composables/usePdfOverlayEditor.ts';
import PdfOverlayCanvas from './PdfOverlayCanvas.vue';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('PdfOverlayCanvas', () => {
  it('redraws onto the remounted canvas when pageLoading toggles true -> false and commits pointer drags as one undo step', async () => {
    const draw = vi.fn<(canvas: HTMLCanvasElement, pageImage: HTMLImageElement) => void>();
    const pageImage = document.createElement('img');
    let editor!: PdfOverlayEditorController<PdfOverlayItem>;

    const Host = defineComponent({
      setup() {
        editor = usePdfOverlayEditor<PdfOverlayItem>({
          urls: createObjectUrlRegistry(),
          document: () => null,
          bounds: { minWidth: 0.05, minHeight: 0.05 },
          renderPage: async () => null,
        });
        editor.pageImage.value = pageImage;
        return () =>
          h(PdfOverlayCanvas, {
            editor,
            ariaLabel: 'Page 1 canvas',
            draw,
          });
      },
    });

    const view = render(Host);
    await nextTick();
    expect(draw).toHaveBeenCalledTimes(1);
    const firstCanvas = draw.mock.calls[0]?.[0];

    editor.pageLoading.value = true;
    await nextTick();
    expect(view.queryByRole('img')).toBeNull();

    editor.pageLoading.value = false;
    await nextTick();
    const secondCanvas = view.getByRole('img');
    expect(secondCanvas).not.toBe(firstCanvas);
    expect(draw).toHaveBeenCalledTimes(2);
    expect(draw).toHaveBeenLastCalledWith(secondCanvas, pageImage);

    // Add an item and drag it via DOM pointer events -> single undo restores start rect
    const startRect = { x: 0.2, y: 0.2, width: 0.3, height: 0.1 };
    editor.addItem({ id: 'box-1', pageIndex: 0, rect: startRect });
    await nextTick();

    vi.spyOn(secondCanvas, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 600,
      bottom: 800,
      width: 600,
      height: 800,
      toJSON: () => ({}),
    });
    vi.spyOn(secondCanvas, 'setPointerCapture').mockImplementation(() => {});

    await fireEvent.pointerDown(secondCanvas, { clientX: 180, clientY: 200, pointerId: 1 });
    await fireEvent.pointerMove(secondCanvas, { clientX: 240, clientY: 240, pointerId: 1 });
    await fireEvent.pointerMove(secondCanvas, { clientX: 300, clientY: 280, pointerId: 1 });
    await fireEvent.pointerUp(secondCanvas, { clientX: 300, clientY: 280, pointerId: 1 });

    expect(editor.items.value[0]?.rect.x).toBeCloseTo(0.4, 4);
    expect(editor.items.value[0]?.rect.y).toBeCloseTo(0.3, 4);

    editor.undo();
    expect(editor.items.value[0]?.rect).toEqual(startRect);
  });
});
