import { computed, ref, shallowRef } from 'vue';
import {
  STANDARD_PDF_GUARDRAIL_POLICY,
  findUnsupportedWinAnsiChars,
  formatByteSize,
  formatTodayIso,
  isPdfEngineError,
  isPdfFile,
  loadHtmlImage,
  nextLocalId,
  toExactArrayBuffer,
} from '@tools/core';
import type * as PdfEngineNs from '@tools/engine-pdf';
import type { RenderedSignatureAsset, SignatureInkColor } from '@tools/engine-pdf';
import {
  cmdKeyShortcut,
  escapeKeyShortcut,
  plainKeyShortcut,
  useKeyboardShortcuts,
  usePdfOverlayEditor,
  useWorkbenchBase,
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
  hitTestAcroFormFields,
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
const nudgeStep = (e: KeyboardEvent): number => (e.shiftKey ? 0.02 : 0.005);

export function useFillWorkbench() {
  const doc = shallowRef<LoadedFillDocument | null>(null);
  const fieldValues = ref<Record<string, string | boolean>>({});
  const selectedFieldName = ref<string | null>(null);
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

  function refreshUnsupportedChars(): void {
    const texts = [
      ...Object.values(fieldValues.value).filter(
        (v): v is string => typeof v === 'string' && v.length > 0,
      ),
      ...editor.items.value.flatMap((a) =>
        (a.kind === 'text' || a.kind === 'date') && a.text.length > 0 ? [a.text] : [],
      ),
    ];
    unsupportedChars.value = findUnsupportedWinAnsiChars(texts.join('\n'));
  }

  function markEdited(checkWinAnsi = false): void {
    base.clearExport();
    base.session.markDirty();
    if (checkWinAnsi) refreshUnsupportedChars();
  }

  const editor = usePdfOverlayEditor<FillAnnotation>({
    urls: base.session.urls,
    document: () => doc.value,
    bounds: FILL_OVERLAY_BOUNDS,
    renderPage: async (bytes, pageNumber, signal) =>
      (await loadPdfEngine()).renderPdfPageToBlob(bytes, pageNumber, {
        maxWidthPx: 1120,
        background: '#ffffff',
        mime: 'image/png',
        signal,
      }),
    getHitPadPx: (ann) => (ann.kind === 'mark' ? 10 : 6),
    getDragSpec: (ann) => ({
      aspectRatio: ann.kind === 'signature' ? ann.aspectRatio : 1,
      lockAspect: ann.kind === 'signature' || ann.kind === 'mark',
    }),
    onMissPointerDown: (point, viewport, pageIndex) => {
      if (isPlaceable(toolMode.value)) {
        handleCanvasPlaceAtPoint(point);
        return true;
      }
      const fieldHit = hitTestAcroFormFields({
        pageIndex,
        point,
        viewport,
        fields: doc.value?.fields ?? [],
      });
      if (fieldHit) {
        selectedFieldName.value = fieldHit.fieldName;
        inspectorTab.value = 'fields';
        const field = doc.value?.fields.find((e) => e.name === fieldHit.fieldName);
        if (field && !field.readOnly) {
          if (field.kind === 'checkbox')
            updateFieldValue(field.name, fieldValues.value[field.name] !== true);
          else if (field.kind === 'radio' && fieldHit.optionValue)
            updateFieldValue(field.name, fieldHit.optionValue);
        }
      }
      return false;
    },
    onMutate: (reason) => {
      markEdited(reason === 'add' || reason === 'delete' || reason === 'undo' || reason === 'redo');
    },
    onRenderError: (msg) => base.setError(msg, 'PDF_RENDER_FAILED'),
  });

  const currentPageVisualSize = computed(() => {
    const g = doc.value?.pageGeometries[editor.currentPageIndex.value];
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
    const [pc, fc, ac] = [d.pageCount, d.fields.length, editor.items.value.length];
    return `${d.name} · ${formatByteSize(d.size)} · ${pc} ${pc === 1 ? 'page' : 'pages'} · ${fc} ${fc === 1 ? 'field' : 'fields'} · ${ac} ${ac === 1 ? 'stamp' : 'stamps'}`;
  });
  const canvasAriaLabel = computed(() => {
    const idx = editor.currentPageIndex.value;
    const f = (doc.value?.fields ?? []).filter((x) =>
      x.widgets.some((w) => w.pageIndex === idx),
    ).length;
    const a = editor.currentPageItems.value.length;
    return `PDF page ${idx + 1} form canvas with ${f} form field${f === 1 ? '' : 's'} and ${a} annotation${a === 1 ? '' : 's'}`;
  });
  const canvasExtraDeps = computed(
    () =>
      [
        doc.value?.fields,
        fieldValues.value,
        selectedFieldName.value,
        signatureImageMap.value.size,
      ] as const,
  );

  function wipeAllState(): void {
    doc.value = null;
    editor.reset();
    signatureImageMap.value = new Map();
    fieldValues.value = {};
    selectedFieldName.value = null;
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
      await editor.renderCurrentPage();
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

  function focusField(fieldName: string): void {
    selectedFieldName.value = fieldName;
    editor.select(null);
    const p = doc.value?.fields.find((e) => e.name === fieldName)?.widgets[0]?.pageIndex;
    if (p !== undefined) editor.goToPage(p);
  }

  function updateFieldValue(name: string, value: string | boolean): void {
    fieldValues.value = { ...fieldValues.value, [name]: value };
    markEdited(true);
  }

  function handleCanvasPlaceAtPoint(point: { readonly x: number; readonly y: number }): void {
    const mode = toolMode.value;
    if (!isPlaceable(mode)) return;
    const id = nextLocalId('ann');
    const next: FillAnnotation =
      mode === 'text' || mode === 'date'
        ? {
            id,
            kind: mode,
            pageIndex: editor.currentPageIndex.value,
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
            pageIndex: editor.currentPageIndex.value,
            rect: createClickAnnotationRect(point, 'mark'),
            inkColor: defaultInkColor.value,
          };
    editor.addItem(next);
    selectedFieldName.value = null;
    inspectorTab.value = 'annotate';
    if (mode === 'text') toolMode.value = 'select';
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
    editor.addItem({
      id,
      kind: 'signature',
      pageIndex: editor.currentPageIndex.value,
      rect: createClickAnnotationRect({ x: 0.5, y: 0.78 }, 'signature', {
        aspectRatio: asset.aspectRatio,
        pageAspectRatio: w / Math.max(1, h),
      }),
      imageBytes: asset.bytes,
      mime: asset.mime,
      aspectRatio: asset.aspectRatio,
    });
    selectedFieldName.value = null;
    toolMode.value = 'select';
    base.toast.show('Signature placed on page.', 'success');
  }

  function patchSelectedAnnotation(
    patch: (ann: FillAnnotation) => FillAnnotation,
    checkWinAnsi = false,
  ): void {
    editor.patchSelected(patch);
    if (checkWinAnsi) refreshUnsupportedChars();
  }

  function drawFillCanvas(canvas: HTMLCanvasElement, pageImage: HTMLImageElement): void {
    drawFillStageCanvas({
      canvas,
      pageImage,
      pageIndex: editor.currentPageIndex.value,
      pageVisualHeightPt: currentPageVisualSize.value.h,
      fields: doc.value?.fields ?? [],
      fieldValues: fieldValues.value,
      selectedFieldName: selectedFieldName.value,
      annotations: editor.items.value,
      selectedAnnotationId: editor.selectedId.value,
      signatureImages: signatureImageMap.value,
    });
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
        annotations: editor.items.value,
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
    const selId = editor.selectedId.value;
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
          else if (editor.selectedId.value) editor.select(null);
          else toolMode.value = 'select';
        }, 'Deselect / return to select'),
      );
    }
    if (d) {
      defs.push(
        base.shortcutsToggleDef(),
        cmdKeyShortcut('fill-export', 's', 'Export filled PDF', () => void exportPdf()),
        cmdKeyShortcut('fill-undo', 'z', 'Undo annotation', () => editor.undo()),
        cmdKeyShortcut('fill-redo', 'z', 'Redo annotation', () => editor.redo(), { shift: true }),
        plainKeyShortcut('fill-text', 't', 'Place text mode', () => setToolMode('text')),
        plainKeyShortcut('fill-check', 'x', 'Checkmark mode', () => setToolMode('check')),
      );
    }
    if (selId) {
      for (const k of ['Delete', 'Backspace']) {
        defs.push(
          plainKeyShortcut(`fill-${k}`, k, 'Remove selected annotation', () =>
            editor.deleteSelected(),
          ),
        );
      }
      defs.push(
        plainKeyShortcut('fill-up', 'ArrowUp', 'Nudge up', (e) =>
          editor.nudgeSelected(0, -nudgeStep(e)),
        ),
        plainKeyShortcut('fill-down', 'ArrowDown', 'Nudge down', (e) =>
          editor.nudgeSelected(0, nudgeStep(e)),
        ),
      );
    }
    for (const [key, dir] of [
      ['ArrowLeft', -1],
      ['ArrowRight', 1],
    ] as const) {
      const canPage = d !== null && (dir < 0 ? editor.canGoPrev.value : editor.canGoNext.value);
      if (selId || canPage) {
        defs.push(
          plainKeyShortcut(`fill-${key}`, key, 'Page or nudge', (e) =>
            selId
              ? editor.nudgeSelected(dir * nudgeStep(e), 0)
              : editor.goToPage(editor.currentPageIndex.value + dir),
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
    editor,
    fieldValues,
    selectedFieldName,
    annotations: editor.items,
    selectedAnnotation: editor.selectedItem,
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
    canvasExtraDeps,
    exportButtonLabel,
    drawFillCanvas,
    wipeAllState,
    handlePdfFiles,
    setToolMode,
    focusField,
    updateFieldValue,
    handleCanvasPlaceAtPoint,
    handlePlaceSignature,
    deleteAnnotation: editor.deleteItem,
    patchSelectedAnnotation,
    exportPdf,
    cancelActiveOperation,
  };
}

export type FillWorkbenchController = ReturnType<typeof useFillWorkbench>;
