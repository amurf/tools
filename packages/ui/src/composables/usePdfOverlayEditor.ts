import {
  computed,
  getCurrentScope,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
  type ComputedRef,
  type Ref,
  type ShallowRef,
} from 'vue';
import {
  clampNumber,
  createAbortableOp,
  hitTestOverlayRects,
  loadHtmlImage,
  moveOverlayRect,
  type NormalizedBox,
  type ObjectUrlRegistry,
  type OverlayBoxBounds,
  type OverlayPoint,
  type OverlayViewportSize,
} from '@tools/core';

export interface PdfOverlayItem {
  readonly id: string;
  readonly pageIndex: number;
  readonly rect: NormalizedBox;
}

export interface PdfOverlayDocumentSource {
  readonly bytes: Uint8Array;
  readonly pageCount: number;
}

export interface PdfOverlayDragSpec {
  readonly aspectRatio: number;
  readonly lockAspect: boolean;
}

export interface PdfOverlayActiveDrag {
  readonly mode: 'move' | 'resize';
  readonly id: string;
  readonly startRect: NormalizedBox;
  readonly aspectRatio: number;
  readonly lockAspect: boolean;
}

export type PdfOverlayMutationReason =
  | 'add'
  | 'delete'
  | 'drag-commit'
  | 'patch'
  | 'nudge'
  | 'undo'
  | 'redo';

/** Non-generic seam bound directly by `<PdfOverlayCanvas :editor="editor" />`. */
export interface PdfOverlayCanvasBinding {
  readonly pageImage: ShallowRef<HTMLImageElement | null>;
  readonly pageLoading: Ref<boolean>;
  readonly bounds: OverlayBoxBounds;
  readonly renderState: ComputedRef<readonly [readonly unknown[], string | null, number]>;
  readonly handlePointerDown: (
    point: OverlayPoint,
    viewport: OverlayViewportSize,
  ) => PdfOverlayActiveDrag | null;
  readonly previewDragRect: (id: string, rect: NormalizedBox) => void;
  readonly commitDragRect: (id: string, rect: NormalizedBox) => void;
}

export interface UsePdfOverlayEditorOptions<TItem extends PdfOverlayItem> {
  readonly urls: ObjectUrlRegistry;
  readonly document: () => PdfOverlayDocumentSource | null;
  readonly bounds: OverlayBoxBounds;
  readonly cloneItem?: (item: TItem) => TItem;
  readonly maxHistoryEntries?: number;
  /** Renders a 1-based `pageNumber` to an image blob for the stage preview. */
  readonly renderPage: (
    pdfBytes: Uint8Array,
    pageNumber: number,
    signal: AbortSignal,
  ) => Promise<{ readonly blob: Blob } | null>;
  readonly getDragSpec?: (item: TItem) => PdfOverlayDragSpec;
  readonly getHitPadPx?: (item: TItem) => number;
  /**
   * Called when a pointerdown misses all overlay items on the current page.
   * Return `true` if handled (e.g. click-to-place); otherwise selection is cleared.
   */
  readonly onMissPointerDown?: (
    point: OverlayPoint,
    viewport: OverlayViewportSize,
    pageIndex: number,
  ) => boolean | void;
  readonly onMutate?: (reason: PdfOverlayMutationReason) => void;
  readonly onRenderError?: (message: string) => void;
}

export interface PdfOverlayEditorController<
  TItem extends PdfOverlayItem,
> extends PdfOverlayCanvasBinding {
  readonly items: ShallowRef<readonly TItem[]>;
  readonly currentPageIndex: Ref<number>;
  readonly currentPageNumber: ComputedRef<number>;
  readonly pageCount: ComputedRef<number>;
  readonly canGoPrev: ComputedRef<boolean>;
  readonly canGoNext: ComputedRef<boolean>;
  readonly currentPageItems: ComputedRef<readonly TItem[]>;
  readonly selectedId: Ref<string | null>;
  readonly selectedItem: ComputedRef<TItem | null>;
  readonly canUndo: ComputedRef<boolean>;
  readonly canRedo: ComputedRef<boolean>;
  readonly select: (id: string | null) => void;
  readonly goToPage: (nextIndex: number) => void;
  readonly renderCurrentPage: () => Promise<void>;
  readonly addItem: (item: TItem, options?: { readonly select?: boolean }) => void;
  readonly deleteItem: (id: string) => void;
  readonly deleteSelected: () => void;
  readonly patchItem: (
    id: string,
    patch: (item: TItem) => TItem,
    options?: { readonly recordHistory?: boolean },
  ) => void;
  readonly patchSelected: (
    patch: (item: TItem) => TItem,
    options?: { readonly recordHistory?: boolean },
  ) => void;
  readonly nudgeSelected: (dx: number, dy: number) => void;
  readonly undo: () => boolean;
  readonly redo: () => boolean;
  readonly reset: () => void;
}

function defaultCloneItem<TItem extends PdfOverlayItem>(item: TItem): TItem {
  return { ...item, rect: { ...item.rect } };
}

export function usePdfOverlayEditor<TItem extends PdfOverlayItem>(
  options: UsePdfOverlayEditorOptions<TItem>,
): PdfOverlayEditorController<TItem> {
  const maxEntries = Math.max(1, options.maxHistoryEntries ?? 40);
  const cloneOne = options.cloneItem ?? defaultCloneItem;
  const cloneList = (list: readonly TItem[]): TItem[] => list.map(cloneOne);

  const items = shallowRef<readonly TItem[]>([]);
  const undoStack = shallowRef<readonly (readonly TItem[])[]>([]);
  const redoStack = shallowRef<readonly (readonly TItem[])[]>([]);
  const currentPageIndex = ref(0);
  const selectedId = ref<string | null>(null);
  const pageImage = shallowRef<HTMLImageElement | null>(null);
  const pageLoading = ref(false);

  const abortOp = createAbortableOp();
  let dragBaseline: TItem[] | null = null;
  let currentUrl = '';
  let requestSeq = 0;
  let activeLoad: {
    readonly bytes: Uint8Array;
    readonly pageIndex: number;
    readonly promise: Promise<void>;
  } | null = null;

  const pageCount = computed(() => options.document()?.pageCount ?? 0);
  const currentPageNumber = computed(() => currentPageIndex.value + 1);
  const canGoPrev = computed(() => currentPageIndex.value > 0);
  const canGoNext = computed(() => currentPageIndex.value < pageCount.value - 1);
  const currentPageItems = computed(() =>
    items.value.filter((item) => item.pageIndex === currentPageIndex.value),
  );
  const selectedItem = computed(
    () => items.value.find((item) => item.id === selectedId.value) ?? null,
  );
  const canUndo = computed(() => undoStack.value.length > 0);
  const canRedo = computed(() => redoStack.value.length > 0);
  const renderState = computed(
    () => [items.value, selectedId.value, currentPageIndex.value] as const,
  );

  function releasePreview(): void {
    if (currentUrl) {
      options.urls.revoke(currentUrl);
      currentUrl = '';
    }
    pageImage.value = null;
  }

  function cancelPreview(): void {
    requestSeq += 1;
    activeLoad = null;
    abortOp.abort();
    pageLoading.value = false;
  }

  function ensurePageLoaded(pdfBytes: Uint8Array, pageIndex: number): Promise<void> {
    if (activeLoad?.bytes === pdfBytes && activeLoad.pageIndex === pageIndex) {
      return activeLoad.promise;
    }

    const signal = abortOp.begin();
    const seq = ++requestSeq;
    releasePreview();
    pageLoading.value = true;

    let failedOrEmpty = false;
    const promise = (async (): Promise<void> => {
      try {
        const preview = await options.renderPage(pdfBytes, pageIndex + 1, signal);
        if (!preview || signal.aborted || seq !== requestSeq) {
          failedOrEmpty = true;
          return;
        }

        const url = options.urls.create(preview.blob);
        currentUrl = url;
        const img = await loadHtmlImage(url);
        if (!img || seq !== requestSeq) {
          failedOrEmpty = true;
          if (currentUrl === url) {
            options.urls.revoke(url);
            currentUrl = '';
          }
          return;
        }
        pageImage.value = img;
      } catch (error: unknown) {
        failedOrEmpty = true;
        if (!signal.aborted && seq === requestSeq) {
          options.onRenderError?.(
            error instanceof Error && /offline|fetch|import/i.test(error.message)
              ? 'This tool needs a one-time download while online, or use "Download all tools for offline use" in About.'
              : 'Could not render this PDF page locally.',
          );
        }
      } finally {
        if (seq === requestSeq) {
          if (failedOrEmpty) activeLoad = null;
          pageLoading.value = false;
        }
      }
    })();

    activeLoad = { bytes: pdfBytes, pageIndex, promise };
    return promise;
  }

  function renderCurrentPage(): Promise<void> {
    const doc = options.document();
    if (!doc) return Promise.resolve();
    return ensurePageLoaded(doc.bytes, currentPageIndex.value);
  }

  function pushSnapshot(snapshot: readonly TItem[] = items.value): void {
    undoStack.value = [...undoStack.value.slice(-(maxEntries - 1)), cloneList(snapshot)];
    redoStack.value = [];
  }

  function pruneSelection(): void {
    if (selectedId.value && !items.value.some((item) => item.id === selectedId.value)) {
      selectedId.value = null;
    }
  }

  function stepHistory(
    from: ShallowRef<readonly (readonly TItem[])[]>,
    to: ShallowRef<readonly (readonly TItem[])[]>,
    reason: 'undo' | 'redo',
  ): boolean {
    const target = from.value.at(-1);
    if (!target) return false;
    dragBaseline = null;
    to.value = [...to.value, cloneList(items.value)];
    from.value = from.value.slice(0, -1);
    items.value = cloneList(target);
    pruneSelection();
    options.onMutate?.(reason);
    return true;
  }

  function select(id: string | null): void {
    selectedId.value = id;
  }

  function goToPage(nextIndex: number): void {
    const total = pageCount.value;
    if (total <= 0) return;
    const clamped = clampNumber(nextIndex, 0, total - 1);
    if (clamped === currentPageIndex.value) return;
    currentPageIndex.value = clamped;
    selectedId.value = null;
  }

  function addItem(item: TItem, addOpts?: { readonly select?: boolean }): void {
    pushSnapshot(items.value);
    items.value = [...items.value, item];
    if (addOpts?.select !== false) selectedId.value = item.id;
    options.onMutate?.('add');
  }

  function deleteItem(id: string): void {
    if (!items.value.some((item) => item.id === id)) return;
    pushSnapshot(items.value);
    items.value = items.value.filter((item) => item.id !== id);
    if (selectedId.value === id) selectedId.value = null;
    options.onMutate?.('delete');
  }

  function deleteSelected(): void {
    if (selectedId.value) deleteItem(selectedId.value);
  }

  function patchItem(
    id: string,
    patch: (item: TItem) => TItem,
    patchOpts?: { readonly recordHistory?: boolean },
  ): void {
    if (!items.value.some((item) => item.id === id)) return;
    if (patchOpts?.recordHistory) pushSnapshot(items.value);
    items.value = items.value.map((item) => (item.id === id ? patch(item) : item));
    options.onMutate?.('patch');
  }

  function patchSelected(
    patch: (item: TItem) => TItem,
    patchOpts?: { readonly recordHistory?: boolean },
  ): void {
    if (selectedId.value) patchItem(selectedId.value, patch, patchOpts);
  }

  function nudgeSelected(dx: number, dy: number): void {
    const sel = selectedItem.value;
    if (!sel) return;
    pushSnapshot(items.value);
    const rect = moveOverlayRect(sel.rect, dx, dy, options.bounds);
    items.value = items.value.map((item) => (item.id === sel.id ? { ...item, rect } : item));
    options.onMutate?.('nudge');
  }

  function previewDragRect(id: string, rect: NormalizedBox): void {
    dragBaseline ??= cloneList(items.value);
    items.value = items.value.map((item) => (item.id === id ? { ...item, rect } : item));
  }

  function commitDragRect(id: string, rect: NormalizedBox): void {
    pushSnapshot(dragBaseline ?? items.value);
    dragBaseline = null;
    items.value = items.value.map((item) => (item.id === id ? { ...item, rect } : item));
    options.onMutate?.('drag-commit');
  }

  function handlePointerDown(
    point: OverlayPoint,
    viewport: OverlayViewportSize,
  ): PdfOverlayActiveDrag | null {
    const pageItems = currentPageItems.value;
    const hit = hitTestOverlayRects({
      items: options.getHitPadPx
        ? pageItems.map((item) => ({
            id: item.id,
            rect: item.rect,
            hitPadPx: options.getHitPadPx?.(item),
          }))
        : pageItems,
      selectedId: selectedId.value,
      point,
      viewport,
    });

    if (hit?.target === 'delete') {
      deleteItem(hit.id);
      return null;
    }

    if (hit) {
      const targetItem = pageItems.find((item) => item.id === hit.id);
      if (targetItem) {
        selectedId.value = targetItem.id;
        const spec = options.getDragSpec?.(targetItem) ?? { aspectRatio: 1, lockAspect: false };
        return {
          mode: hit.target,
          id: targetItem.id,
          startRect: targetItem.rect,
          aspectRatio: spec.aspectRatio,
          lockAspect: spec.lockAspect,
        };
      }
    }

    const handled = options.onMissPointerDown?.(point, viewport, currentPageIndex.value);
    if (!handled) selectedId.value = null;
    return null;
  }

  function reset(): void {
    cancelPreview();
    releasePreview();
    dragBaseline = null;
    currentPageIndex.value = 0;
    items.value = [];
    undoStack.value = [];
    redoStack.value = [];
    selectedId.value = null;
  }

  watch(
    () => [options.document()?.bytes ?? null, currentPageIndex.value] as const,
    ([bytes, pageIndex]) => {
      if (!bytes) {
        cancelPreview();
        releasePreview();
        return;
      }
      void ensurePageLoaded(bytes, pageIndex);
    },
    { immediate: true },
  );

  if (getCurrentScope()) {
    onScopeDispose(() => {
      cancelPreview();
      releasePreview();
    });
  }

  return {
    items,
    currentPageIndex,
    currentPageNumber,
    pageCount,
    canGoPrev,
    canGoNext,
    currentPageItems,
    selectedId,
    selectedItem,
    canUndo,
    canRedo,
    pageImage,
    pageLoading,
    bounds: options.bounds,
    renderState,
    select,
    goToPage,
    renderCurrentPage,
    addItem,
    deleteItem,
    deleteSelected,
    patchItem,
    patchSelected,
    nudgeSelected,
    handlePointerDown,
    previewDragRect,
    commitDragRect,
    undo: () => stepHistory(undoStack, redoStack, 'undo'),
    redo: () => stepHistory(redoStack, undoStack, 'redo'),
    reset,
  };
}
