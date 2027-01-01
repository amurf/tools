import { computed, ref, shallowRef } from 'vue';
import {
  STANDARD_PDF_GUARDRAIL_POLICY,
  findUnsupportedWinAnsiChars,
  formatByteSize,
  formatTodayIso,
  isPdfEngineError,
  isPdfFile,
  loadHtmlImage,
  moveOverlayRect,
  nextLocalId,
  toExactArrayBuffer,
  type NormalizedBox,
  type OverlayPoint,
  type OverlayViewportSize,
} from '@tools/core';
import type * as PdfEngineNs from '@tools/engine-pdf';
import type { RenderedSignatureAsset, SignatureInkColor } from '@tools/engine-pdf';
import {
  cmdKeyShortcut,
  escapeKeyShortcut,
  plainKeyShortcut,
  useKeyboardShortcuts,
  useOverlayHistory,
  usePdfPagePreview,
  useWorkbenchBase,
  type PdfOverlayPointerAction,
  type SegmentedOption,
  type ShortcutDefinition,
  type ShortcutDisplayItem,
} from '@tools/ui';
import { drawFillStageCanvas } from './fill-canvas.ts';
import {
  exportFilledPdf,
  inspectPdfForm,
  type FillAnnotation,
  type FillFontWeight,
  type PdfFormInspection,
} from './fill-engine.ts';
import {
  buildFilledFilename,
  createClickAnnotationRect,
  FILL_OVERLAY_BOUNDS,
  hitTestFillPage,
  type FillToolMode,
} from './fill-state.ts';

export type InspectorTab = 'fields' | 'annotate' | 'sign';
export type FillToolbarGroup = 'select' | 'text' | 'mark' | 'sign';
export type FillMarkToolMode = 'check' | 'cross' | 'bullet' | 'date';
export type LoadedFillDocument = PdfFormInspection & {
  readonly bytes: Uint8Array;
  readonly name: string;
  readonly size: number;
};

export const FILL_SHORTCUTS: readonly ShortcutDisplayItem[] = [
  { keys: 'T', label: 'Place text mode' },
  { keys: 'X', label: 'Checkmark mode' },
  { keys: '← / →', label: 'Previous / next page (or nudge)' },
  { keys: '↑ / ↓', label: 'Fine-nudge selected annotation' },
  { keys: '⌘/Ctrl + Z', label: 'Undo annotation' },
  { keys: '⌘/Ctrl + ⇧ + Z', label: 'Redo annotation' },
  { keys: 'Delete', label: 'Remove selected annotation' },
  { keys: '⌘/Ctrl + S', label: 'Export filled PDF' },
  { keys: 'Esc', label: 'Deselect / return to select' },
  { keys: '?', label: 'Toggle shortcuts' },
];

export const FILL_TOOLBAR_GROUP_OPTIONS: readonly SegmentedOption[] = [
  { value: 'select', label: 'Select' },
  { value: 'text', label: 'Text' },
  { value: 'mark', label: 'Mark' },
  { value: 'sign', label: 'Sign' },
];

const PLACEABLE = new Set<string>(['text', 'check', 'cross', 'bullet', 'date']);
const isPlaceable = (m: string): m is 'text' | FillMarkToolMode => PLACEABLE.has(m);
const cloneAnns = (list: readonly FillAnnotation[]): FillAnnotation[] =>
  list.map((ann) => ({ ...ann, rect: { ...ann.rect } }));
const nudgeStep = (e: KeyboardEvent): number => (e.shiftKey ? 0.02 : 0.005);

export function useFillWorkbench() {
  const doc = shallowRef<LoadedFillDocument | null>(null);
  const currentPageIndex = ref(0);
  const fieldValues = ref<Record<string, string | boolean>>({});
  const selectedFieldName = ref<string | null>(null);
  const selectedAnnotationId = ref<string | null>(null);
  const signatureImageMap = shallowRef<Map<string, HTMLImageElement>>(new Map());
  const toolMode = ref<FillToolMode>('select');
  const lastMarkMode = ref<FillMarkToolMode>('check');
  const inspectorTab = ref<InspectorTab>('annotate');
  const defaultFontSize = ref(12);
  const defaultInkColor = ref<SignatureInkColor>('black');
  const defaultFontWeight = ref<FillFontWeight>('regular');
  const flattenForm = ref(true);
  const stripMetadata = ref(true);
  const showAdvanced = ref(false);
  const unsupportedChars = ref<readonly string[]>([]);

  let cachedEngine: typeof PdfEngineNs | null = null;
  const loadPdfEngine = async () => (cachedEngine ??= await import('@tools/engine-pdf'));

  const base = useWorkbenchBase({
    toolId: 'fill',
    guardrailPolicy: STANDARD_PDF_GUARDRAIL_POLICY,
    defaultErrorCode: 'FILL_ERROR',
    intake: {
      multiple: false,
      canDropFiles: () => !doc.value && !base.processing.value,
      onDropFiles: (files) => {
        void handlePdfFiles(files);
      },
    },
  });

  const preview = usePdfPagePreview({
    urls: base.session.urls,
    renderPage: async (bytes, idx, signal) =>
      (await loadPdfEngine()).renderPdfPageToBlob(bytes, idx + 1, {
        maxWidthPx: 1120,
        background: '#ffffff',
        mime: 'image/png',
        signal,
      }),
    onError: (msg) => base.setError(msg, 'PDF_RENDER_FAILED'),
  });
  const history = useOverlayHistory<FillAnnotation>({ clone: cloneAnns });
  const annotations = history.items;

  const selectedAnnotation = computed(
    () => annotations.value.find((a) => a.id === selectedAnnotationId.value) ?? null,
  );
  const currentPageVisualSize = computed(() => {
    const g = doc.value?.pageGeometries[currentPageIndex.value];
    if (!g) return { w: 612, h: 792 };
    const swap = g.rotation === 90 || g.rotation === 270;
    return {
      w: swap ? g.cropBox.height : g.cropBox.width,
      h: swap ? g.cropBox.width : g.cropBox.height,
    };
  });
  const exportButtonLabel = computed(() =>
    base.processing.value
      ? 'Exporting…'
      : flattenForm.value
        ? 'Export flattened PDF'
        : 'Export editable PDF',
  );
  const activeToolbarGroup = computed<FillToolbarGroup>(() =>
    toolMode.value === 'select' || toolMode.value === 'text' || toolMode.value === 'sign'
      ? toolMode.value
      : 'mark',
  );
  const headerMeta = computed(() => {
    const d = doc.value;
    if (!d) return '';
    const [pc, fc, ac] = [d.pageCount, d.fields.length, annotations.value.length];
    return `${d.name} · ${formatByteSize(d.size)} · ${pc} ${pc === 1 ? 'page' : 'pages'} · ${fc} ${fc === 1 ? 'field' : 'fields'} · ${ac} ${ac === 1 ? 'stamp' : 'stamps'}`;
  });

  function markEdited(checkWinAnsi = false): void {
    base.clearExport();
    base.session.markDirty();
    if (!checkWinAnsi) return;
    const texts = [
      ...Object.values(fieldValues.value).filter(
        (v): v is string => typeof v === 'string' && v.length > 0,
      ),
      ...annotations.value.flatMap((a) =>
        (a.kind === 'text' || a.kind === 'date') && a.text.length > 0 ? [a.text] : [],
      ),
    ];
    unsupportedChars.value = findUnsupportedWinAnsiChars(texts.join('\n'));
  }

  function stepHistory(dir: 'undo' | 'redo'): void {
    if (!(dir === 'undo' ? history.undo() : history.redo())) return;
    if (
      selectedAnnotationId.value &&
      !annotations.value.some((a) => a.id === selectedAnnotationId.value)
    ) {
      selectedAnnotationId.value = null;
    }
    markEdited(true);
  }
  const undo = () => stepHistory('undo');
  const redo = () => stepHistory('redo');
  const renderCurrentPage = async () => {
    if (doc.value) await preview.loadPage(doc.value.bytes, currentPageIndex.value);
  };

  function wipeAllState(): void {
    preview.cancel();
    preview.release();
    signatureImageMap.value = new Map();
    doc.value = null;
    currentPageIndex.value = 0;
    fieldValues.value = {};
    selectedFieldName.value = null;
    history.reset();
    selectedAnnotationId.value = null;
    toolMode.value = 'select';
    lastMarkMode.value = 'check';
    inspectorTab.value = 'annotate';
    unsupportedChars.value = [];
    base.resetBase();
  }

  async function handlePdfFiles(files: File[]): Promise<void> {
    const file = files[0];
    if (!file) return;
    base.clearError();
    if (!isPdfFile(file)) {
      base.setError('Please choose a local .pdf document.', 'UNSUPPORTED_FILE');
      return;
    }
    base.processing.value = true;
    base.processingProgress.value = null;
    base.statusLabel.value = 'Inspecting PDF form locally…';
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await loadPdfEngine();
      const info = await inspectPdfForm(bytes);
      if (info.pageCount <= 0) {
        base.setError('This PDF contains no pages to fill.', 'EMPTY_PDF');
        return;
      }
      wipeAllState();
      doc.value = { ...info, bytes, name: file.name, size: file.size };
      fieldValues.value = Object.fromEntries(
        info.fields.map((f) => [f.name, f.kind === 'checkbox' ? f.checked : f.value]),
      );
      inspectorTab.value = info.fields.length > 0 ? 'fields' : 'annotate';
      base.guardrails.evaluate({ totalBytes: file.size, pageCount: info.pageCount });
      base.session.markDirty();
      await renderCurrentPage();
    } catch (error: unknown) {
      const encrypted = isPdfEngineError(error) && error.code === 'ENCRYPTED_PDF';
      base.setError(
        encrypted
          ? 'This PDF is password-protected or encrypted. Remove password protection before filling it locally.'
          : 'Could not open this PDF. Confirm it is a valid, unencrypted PDF document.',
        encrypted ? 'ENCRYPTED_PDF' : 'PDF_LOAD_FAILED',
        !encrypted,
      );
    } finally {
      base.processing.value = false;
    }
  }

  function setToolMode(raw: string): void {
    const next = raw === 'mark' ? lastMarkMode.value : raw;
    if (next !== 'select' && next !== 'sign' && !isPlaceable(next)) return;
    toolMode.value = next;
    if (next === 'check' || next === 'cross' || next === 'bullet' || next === 'date') {
      lastMarkMode.value = next;
    }
    if (next === 'sign') inspectorTab.value = 'sign';
    else if (next !== 'select') inspectorTab.value = 'annotate';
  }

  function goToPage(nextIndex: number): void {
    if (
      !doc.value ||
      nextIndex < 0 ||
      nextIndex >= doc.value.pageCount ||
      nextIndex === currentPageIndex.value
    ) {
      return;
    }
    currentPageIndex.value = nextIndex;
    selectedAnnotationId.value = null;
    void renderCurrentPage();
  }

  function focusField(fieldName: string): void {
    selectedFieldName.value = fieldName;
    selectedAnnotationId.value = null;
    const p = doc.value?.fields.find((e) => e.name === fieldName)?.widgets[0]?.pageIndex;
    if (p !== undefined && p !== currentPageIndex.value) goToPage(p);
  }

  function updateFieldValue(name: string, value: string | boolean): void {
    fieldValues.value = { ...fieldValues.value, [name]: value };
    markEdited(true);
  }

  function handleCanvasPlaceAtPoint(point: { readonly x: number; readonly y: number }): void {
    const mode = toolMode.value;
    if (!isPlaceable(mode)) return;
    const id = nextLocalId('ann');
    history.pushSnapshot(annotations.value);
    const next: FillAnnotation =
      mode === 'text' || mode === 'date'
        ? {
            id,
            kind: mode,
            pageIndex: currentPageIndex.value,
            rect: createClickAnnotationRect(point, mode),
            text: mode === 'date' ? formatTodayIso() : '',
            fontSize: defaultFontSize.value,
            inkColor: defaultInkColor.value,
            fontWeight: defaultFontWeight.value,
          }
        : {
            id,
            kind: 'mark',
            markSymbol: mode,
            pageIndex: currentPageIndex.value,
            rect: createClickAnnotationRect(point, 'mark'),
            inkColor: defaultInkColor.value,
          };
    annotations.value = [...annotations.value, next];
    selectedAnnotationId.value = id;
    selectedFieldName.value = null;
    inspectorTab.value = 'annotate';
    if (mode === 'text') toolMode.value = 'select';
    markEdited(true);
  }

  async function handlePlaceSignature(asset: RenderedSignatureAsset): Promise<void> {
    const id = nextLocalId('sig');
    const url = base.session.urls.create(
      new Blob([toExactArrayBuffer(asset.bytes)], { type: asset.mime }),
    );
    const img = await loadHtmlImage(url);
    if (!img) {
      base.session.urls.revoke(url);
      return;
    }
    signatureImageMap.value = new Map(signatureImageMap.value).set(id, img);
    const { w, h } = currentPageVisualSize.value;
    history.pushSnapshot(annotations.value);
    annotations.value = [
      ...annotations.value,
      {
        id,
        kind: 'signature',
        pageIndex: currentPageIndex.value,
        rect: createClickAnnotationRect({ x: 0.5, y: 0.78 }, 'signature', {
          aspectRatio: asset.aspectRatio,
          pageAspectRatio: w / Math.max(1, h),
        }),
        imageBytes: asset.bytes,
        mime: asset.mime,
        aspectRatio: asset.aspectRatio,
      },
    ];
    selectedAnnotationId.value = id;
    selectedFieldName.value = null;
    toolMode.value = 'select';
    markEdited();
    base.toast.show('Signature placed on page.', 'success');
  }

  const updateRect = (id: string, rect: NormalizedBox, commit: boolean): void => {
    if (commit) history.commitDrag();
    else history.beginDrag();
    annotations.value = annotations.value.map((a) => (a.id === id ? { ...a, rect } : a));
    if (commit) markEdited();
  };
  const handlePreviewRect = (p: { readonly id: string; readonly rect: NormalizedBox }) =>
    updateRect(p.id, p.rect, false);
  const handleCommitRect = (p: { readonly id: string; readonly rect: NormalizedBox }) =>
    updateRect(p.id, p.rect, true);

  function deleteAnnotation(annotationId: string): void {
    if (!annotations.value.some((a) => a.id === annotationId)) return;
    history.pushSnapshot(annotations.value);
    annotations.value = annotations.value.filter((a) => a.id !== annotationId);
    if (selectedAnnotationId.value === annotationId) selectedAnnotationId.value = null;
    markEdited(true);
  }

  function patchSelectedAnnotation(
    patch: (ann: FillAnnotation) => FillAnnotation,
    checkWinAnsi = false,
  ): void {
    const id = selectedAnnotationId.value;
    if (!id) return;
    annotations.value = annotations.value.map((a) => (a.id === id ? patch(a) : a));
    markEdited(checkWinAnsi);
  }

  function nudgeSelected(dx: number, dy: number): void {
    const sel = selectedAnnotation.value;
    if (!sel) return;
    history.pushSnapshot(annotations.value);
    const rect = moveOverlayRect(sel.rect, dx, dy, FILL_OVERLAY_BOUNDS);
    annotations.value = annotations.value.map((a) => (a.id === sel.id ? { ...a, rect } : a));
    markEdited();
  }

  const canvasAriaLabel = computed(() => {
    const idx = currentPageIndex.value;
    const f = (doc.value?.fields ?? []).filter((x) =>
      x.widgets.some((w) => w.pageIndex === idx),
    ).length;
    const a = annotations.value.filter((x) => x.pageIndex === idx).length;
    return `PDF page ${idx + 1} form canvas with ${f} form field${f === 1 ? '' : 's'} and ${a} annotation${a === 1 ? '' : 's'}`;
  });
  const canvasRenderKey = computed(
    () =>
      [
        currentPageIndex.value,
        doc.value?.fields,
        fieldValues.value,
        selectedFieldName.value,
        annotations.value,
        selectedAnnotationId.value,
        signatureImageMap.value.size,
      ] as const,
  );

  function drawFillCanvas(canvas: HTMLCanvasElement, pageImage: HTMLImageElement): void {
    drawFillStageCanvas({
      canvas,
      pageImage,
      pageIndex: currentPageIndex.value,
      pageVisualHeightPt: currentPageVisualSize.value.h,
      fields: doc.value?.fields ?? [],
      fieldValues: fieldValues.value,
      selectedFieldName: selectedFieldName.value,
      annotations: annotations.value,
      selectedAnnotationId: selectedAnnotationId.value,
      signatureImages: signatureImageMap.value,
    });
  }

  function handleFillPointerDown(
    point: OverlayPoint,
    viewport: OverlayViewportSize,
  ): PdfOverlayPointerAction {
    const hit = hitTestFillPage({
      pageIndex: currentPageIndex.value,
      point,
      viewport,
      annotations: annotations.value,
      selectedAnnotationId: selectedAnnotationId.value,
      fields: doc.value?.fields ?? [],
    });
    if (hit?.kind === 'annotation-delete') {
      deleteAnnotation(hit.annotationId);
    } else if (hit?.kind === 'annotation-move' || hit?.kind === 'annotation-resize') {
      const ann = annotations.value.find((e) => e.id === hit.annotationId);
      if (ann) {
        selectedAnnotationId.value = ann.id;
        return {
          kind: 'drag',
          mode: hit.kind === 'annotation-resize' ? 'resize' : 'move',
          id: ann.id,
          startRect: ann.rect,
          aspectRatio: ann.kind === 'signature' ? ann.aspectRatio : 1,
          lockAspect: ann.kind === 'signature' || ann.kind === 'mark',
        };
      }
    } else if (isPlaceable(toolMode.value)) {
      handleCanvasPlaceAtPoint(point);
    } else if (hit?.kind === 'field') {
      selectedFieldName.value = hit.fieldName;
      selectedAnnotationId.value = null;
      inspectorTab.value = 'fields';
      const field = doc.value?.fields.find((e) => e.name === hit.fieldName);
      if (field && !field.readOnly) {
        if (field.kind === 'checkbox')
          updateFieldValue(field.name, fieldValues.value[field.name] !== true);
        else if (field.kind === 'radio' && hit.optionValue)
          updateFieldValue(field.name, hit.optionValue);
      }
    } else {
      selectedAnnotationId.value = null;
    }
    return { kind: 'handled' };
  }

  async function exportPdf(): Promise<void> {
    const d = doc.value;
    if (!d || base.processing.value || base.guardrails.isBlocked.value) return;
    base.clearError();
    base.processing.value = true;
    base.processingProgress.value = 0;
    base.statusLabel.value = flattenForm.value
      ? 'Flattening and exporting PDF locally…'
      : 'Saving editable PDF locally…';

    const signal = base.beginOp();
    try {
      const outBytes = await exportFilledPdf(d.bytes, {
        fieldValues: fieldValues.value,
        annotations: annotations.value,
        flattenForm: flattenForm.value,
        stripMetadata: stripMetadata.value,
        signal,
        shouldCancel: () => base.isAborted(signal),
        onProgress: (p) => {
          base.processingProgress.value = p;
        },
      });
      if (base.isAborted(signal)) return;
      const outName = buildFilledFilename(d.name);
      base.setExport(
        new Blob([toExactArrayBuffer(outBytes)], { type: 'application/pdf' }),
        outName,
      );
      base.session.markClean();
      base.toast.show(
        flattenForm.value ? `Exported flattened ${outName}.` : `Exported editable ${outName}.`,
        'success',
      );
    } catch (error: unknown) {
      if (!base.isAborted(signal)) {
        const offline = error instanceof Error && /offline|fetch|import/i.test(error.message);
        base.setError(
          offline
            ? 'This tool needs a one-time download while online, or use "Download all tools for offline use" in About.'
            : 'Could not export the filled PDF locally.',
          'PDF_EXPORT_FAILED',
          true,
        );
      }
    } finally {
      base.processing.value = false;
      base.processingProgress.value = null;
    }
  }

  function cancelActiveOperation(): void {
    base.requestCancel();
    base.processing.value = false;
    base.processingProgress.value = null;
    base.toast.show('Cancelled.', 'default');
  }

  useKeyboardShortcuts(() => {
    const selId = selectedAnnotationId.value;
    const d = doc.value;
    const defs: ShortcutDefinition[] = [];
    if (
      base.showShortcuts.value ||
      base.mobileInspectorOpen.value ||
      selId ||
      toolMode.value !== 'select'
    ) {
      defs.push(
        escapeKeyShortcut(() => {
          if (base.showShortcuts.value) base.showShortcuts.value = false;
          else if (base.mobileInspectorOpen.value) base.mobileInspectorOpen.value = false;
          else if (selectedAnnotationId.value) selectedAnnotationId.value = null;
          else toolMode.value = 'select';
        }, 'Deselect / return to select'),
      );
    }
    if (d) {
      defs.push(
        base.shortcutsToggleDef(),
        cmdKeyShortcut('fill-export', 's', 'Export filled PDF', () => void exportPdf()),
        cmdKeyShortcut('fill-undo', 'z', 'Undo annotation', undo),
        cmdKeyShortcut('fill-redo', 'z', 'Redo annotation', redo, { shift: true }),
        plainKeyShortcut('fill-text', 't', 'Place text mode', () => setToolMode('text')),
        plainKeyShortcut('fill-check', 'x', 'Checkmark mode', () => setToolMode('check')),
      );
    }
    if (selId) {
      for (const k of ['Delete', 'Backspace']) {
        defs.push(
          plainKeyShortcut(`fill-${k}`, k, 'Remove selected annotation', () =>
            deleteAnnotation(selId),
          ),
        );
      }
      defs.push(
        plainKeyShortcut('fill-up', 'ArrowUp', 'Nudge up', (e) => nudgeSelected(0, -nudgeStep(e))),
        plainKeyShortcut('fill-down', 'ArrowDown', 'Nudge down', (e) =>
          nudgeSelected(0, nudgeStep(e)),
        ),
      );
    }
    for (const [key, dir] of [
      ['ArrowLeft', -1],
      ['ArrowRight', 1],
    ] as const) {
      const canPage =
        d !== null &&
        (dir < 0 ? currentPageIndex.value > 0 : currentPageIndex.value < d.pageCount - 1);
      if (selId || canPage) {
        defs.push(
          plainKeyShortcut(`fill-${key}`, key, 'Page or nudge', (e) =>
            selId ? nudgeSelected(dir * nudgeStep(e), 0) : goToPage(currentPageIndex.value + dir),
          ),
        );
      }
    }
    return defs;
  });

  base.session.onDispose(wipeAllState);

  return {
    ...base,
    doc,
    preview,
    history,
    currentPageIndex,
    fieldValues,
    selectedFieldName,
    annotations,
    selectedAnnotation,
    toolMode,
    activeToolbarGroup,
    inspectorTab,
    defaultFontSize,
    defaultInkColor,
    defaultFontWeight,
    flattenForm,
    stripMetadata,
    showAdvanced,
    unsupportedChars,
    headerMeta,
    canvasAriaLabel,
    canvasRenderKey,
    exportButtonLabel,
    drawFillCanvas,
    handleFillPointerDown,
    undo,
    redo,
    wipeAllState,
    handlePdfFiles,
    setToolMode,
    goToPage,
    focusField,
    updateFieldValue,
    handleCanvasPlaceAtPoint,
    handlePlaceSignature,
    handlePreviewRect,
    handleCommitRect,
    deleteAnnotation,
    patchSelectedAnnotation,
    exportPdf,
    cancelActiveOperation,
  };
}

export type FillWorkbenchController = ReturnType<typeof useFillWorkbench>;
