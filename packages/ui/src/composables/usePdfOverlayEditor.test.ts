// @vitest-environment happy-dom
import { effectScope, nextTick, shallowRef } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import type * as CoreNs from '@tools/core';
import { createObjectUrlRegistry, type NormalizedBox } from '@tools/core';
import {
  usePdfOverlayEditor,
  type PdfOverlayDocumentSource,
  type PdfOverlayItem,
} from './usePdfOverlayEditor.ts';

vi.mock('@tools/core', async () => {
  const actual = await vi.importActual<typeof CoreNs>('@tools/core');
  return {
    ...actual,
    loadHtmlImage: vi.fn(async (url: string) => {
      const img = document.createElement('img');
      img.dataset.url = url;
      Object.defineProperty(img, 'naturalWidth', { value: 600, configurable: true });
      Object.defineProperty(img, 'naturalHeight', { value: 800, configurable: true });
      return img;
    }),
  };
});

interface TestOverlay extends PdfOverlayItem {
  readonly kind: 'image' | 'text';
  readonly text?: string;
}

function makeItem(
  id: string,
  pageIndex: number,
  rect: NormalizedBox,
  kind: 'image' | 'text' = 'text',
): TestOverlay {
  return { id, pageIndex, rect, kind };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('usePdfOverlayEditor', () => {
  it('loads 1-based page previews, aborts stale page renders, revokes ObjectURLs, and maps offline errors', async () => {
    const scope = effectScope();
    const urls = createObjectUrlRegistry();
    const revokeSpy = vi.spyOn(urls, 'revoke');
    const doc = shallowRef<PdfOverlayDocumentSource | null>(null);
    const errors: string[] = [];

    const pending: Array<{
      readonly pageNumber: number;
      readonly signal: AbortSignal;
      readonly resolve: (value: { readonly blob: Blob } | null) => void;
      readonly reject: (err: unknown) => void;
    }> = [];

    const renderPage = vi.fn(
      (_bytes: Uint8Array, pageNumber: number, signal: AbortSignal) =>
        new Promise<{ readonly blob: Blob } | null>((resolve, reject) => {
          pending.push({ pageNumber, signal, resolve, reject });
        }),
    );

    const editor = scope.run(() =>
      usePdfOverlayEditor<TestOverlay>({
        urls,
        document: () => doc.value,
        bounds: { minWidth: 0.05, minHeight: 0.03 },
        renderPage,
        onRenderError: (msg) => errors.push(msg),
      }),
    );
    if (!editor) throw new Error('Expected editor inside scope');

    // Open 3-page PDF -> triggers 1-based page 1 render
    doc.value = { bytes: new Uint8Array([1, 2, 3]), pageCount: 3 };
    await nextTick();
    expect(renderPage).toHaveBeenCalledTimes(1);
    expect(pending[0]?.pageNumber).toBe(1);
    expect(editor.pageLoading.value).toBe(true);

    // Jump to page 2 before page 1 resolves -> page 1 signal aborted, page 2 starts
    editor.goToPage(1);
    await nextTick();
    expect(pending[0]?.signal.aborted).toBe(true);
    expect(pending[1]?.pageNumber).toBe(2);

    // Resolve stale page 1 AFTER page 2 started -> must be ignored
    pending[0]?.resolve({ blob: new Blob(['p1'], { type: 'image/png' }) });
    await nextTick();
    expect(editor.pageImage.value).toBeNull();

    // Resolve page 2 -> image loads
    pending[1]?.resolve({ blob: new Blob(['p2'], { type: 'image/png' }) });
    await vi.waitFor(() => {
      expect(editor.pageImage.value).not.toBeNull();
      expect(editor.pageLoading.value).toBe(false);
    });
    const page2Url = editor.pageImage.value?.dataset.url;
    expect(page2Url).toBeTruthy();

    // Navigate to page 3 -> revokes page 2 ObjectURL; reject with offline fetch error
    editor.goToPage(2);
    await nextTick();
    expect(revokeSpy).toHaveBeenCalledWith(page2Url);
    pending[2]?.reject(new Error('Failed to fetch offline chunk'));
    await vi.waitFor(() => {
      expect(editor.pageLoading.value).toBe(false);
    });
    expect(errors[0]).toMatch(/one-time download while online/i);

    // Retrying renderCurrentPage() after a failed render must re-invoke renderPage (not return cached failure)
    const retryPromise = editor.renderCurrentPage();
    expect(renderPage).toHaveBeenCalledTimes(4);
    expect(pending[3]?.pageNumber).toBe(3);
    pending[3]?.resolve({ blob: new Blob(['p3'], { type: 'image/png' }) });
    await retryPromise;
    expect(editor.pageImage.value).not.toBeNull();

    editor.reset();
    scope.stop();
  });

  it('collapses multi-frame drags into one undo step, bounds history, and prunes dangling selection on undo/redo', () => {
    const scope = effectScope();
    const urls = createObjectUrlRegistry();
    const doc = shallowRef<PdfOverlayDocumentSource | null>(null);
    const mutations: string[] = [];

    const editor = scope.run(() =>
      usePdfOverlayEditor<TestOverlay>({
        urls,
        document: () => doc.value,
        bounds: { minWidth: 0.05, minHeight: 0.03 },
        maxHistoryEntries: 2,
        renderPage: async () => null,
        onMutate: (reason) => mutations.push(reason),
      }),
    );
    if (!editor) throw new Error('Expected editor inside scope');

    const startRect: NormalizedBox = { x: 0.2, y: 0.2, width: 0.3, height: 0.1 };
    editor.addItem(makeItem('a', 0, startRect));
    expect(editor.selectedId.value).toBe('a');

    // Multi-frame drag preview followed by commit collapses to 1 undo snapshot
    const midRect: NormalizedBox = { x: 0.25, y: 0.22, width: 0.3, height: 0.1 };
    const finalRect: NormalizedBox = { x: 0.4, y: 0.35, width: 0.3, height: 0.1 };
    editor.previewDragRect('a', midRect);
    editor.previewDragRect('a', finalRect);
    editor.commitDragRect('a', finalRect);
    expect(editor.items.value[0]?.rect).toEqual(finalRect);

    expect(editor.undo()).toBe(true);
    expect(editor.items.value[0]?.rect).toEqual(startRect);
    expect(editor.selectedId.value).toBe('a');

    // Undoing item creation clears dangling selection
    expect(editor.undo()).toBe(true);
    expect(editor.items.value).toEqual([]);
    expect(editor.selectedId.value).toBeNull();

    expect(editor.redo()).toBe(true);
    expect(editor.items.value).toHaveLength(1);

    // Bounded history (maxHistoryEntries = 2)
    editor.nudgeSelected(0.01, 0);
    editor.select('a');
    editor.nudgeSelected(0.02, 0);
    editor.nudgeSelected(0.02, 0);
    editor.nudgeSelected(0.02, 0);
    let undoCount = 0;
    while (editor.undo()) undoCount += 1;
    expect(undoCount).toBe(2);
    expect(mutations).toContain('drag-commit');
    expect(mutations).toContain('nudge');

    editor.reset();
    expect(editor.items.value).toEqual([]);
    expect(editor.canUndo.value).toBe(false);
    expect(editor.canRedo.value).toBe(false);
    scope.stop();
  });

  it('dispatches page-scoped pointer hits (select/move/resize/delete) and delegates misses to onMissPointerDown', () => {
    const scope = effectScope();
    const urls = createObjectUrlRegistry();
    const doc = shallowRef<PdfOverlayDocumentSource | null>(null);
    const onMiss = vi.fn(() => false);

    const editor = scope.run(() =>
      usePdfOverlayEditor<TestOverlay>({
        urls,
        document: () => doc.value,
        bounds: { minWidth: 0.05, minHeight: 0.03 },
        renderPage: async () => null,
        getDragSpec: (item) => ({ aspectRatio: 2, lockAspect: item.kind === 'image' }),
        onMissPointerDown: onMiss,
      }),
    );
    if (!editor) throw new Error('Expected editor inside scope');

    const viewport = { width: 600, height: 800 };
    editor.addItem(makeItem('bottom', 0, { x: 0.2, y: 0.2, width: 0.3, height: 0.15 }, 'text'));
    editor.addItem(makeItem('top', 0, { x: 0.25, y: 0.22, width: 0.3, height: 0.15 }, 'image'));
    editor.select(null);

    // Topmost item wins and returns lockAspect from getDragSpec
    const moveDrag = editor.handlePointerDown({ x: 0.3, y: 0.28 }, viewport);
    expect(moveDrag).toEqual({
      mode: 'move',
      id: 'top',
      startRect: { x: 0.25, y: 0.22, width: 0.3, height: 0.15 },
      aspectRatio: 2,
      lockAspect: true,
    });
    expect(editor.selectedId.value).toBe('top');

    // Bottom-right resize handle on selected item
    const resizeDrag = editor.handlePointerDown({ x: 0.55, y: 0.37 }, viewport);
    expect(resizeDrag?.mode).toBe('resize');

    // Top-right delete handle removes selected item immediately
    expect(editor.handlePointerDown({ x: 0.55, y: 0.22 }, viewport)).toBeNull();
    expect(editor.items.value.map((i) => i.id)).toEqual(['bottom']);
    expect(editor.selectedId.value).toBeNull();

    // Miss invokes onMissPointerDown and clears selection when returning false
    editor.select('bottom');
    expect(editor.handlePointerDown({ x: 0.02, y: 0.02 }, viewport)).toBeNull();
    expect(onMiss).toHaveBeenCalledWith({ x: 0.02, y: 0.02 }, viewport, 0);
    expect(editor.selectedId.value).toBeNull();

    scope.stop();
  });
});
