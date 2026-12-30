import { computed, ref, shallowRef } from 'vue';
import {
  STANDARD_PDF_GUARDRAIL_POLICY,
  getToolById,
  loadHtmlImage,
  moveOverlayRect,
  toExactArrayBuffer,
  triggerBrowserDownload,
  type NormalizedBox,
  type OverlayPoint,
  type OverlayViewportSize,
} from '@tools/core';
import type * as PdfEngineNs from '@tools/engine-pdf';
import type { PdfPageGeometry, RenderedSignatureAsset, SignatureInkColor } from '@tools/engine-pdf';
import {
  isPrimaryModifier,
  useGuardrails,
  useKeyboardShortcuts,
  useOverlayHistory,
  usePdfPagePreview,
  useToast,
  useToolSession,
  useWindowFileIntake,
  type PdfOverlayPointerAction,
  type SegmentedOption,
  type ShortcutDisplayItem,
} from '@tools/ui';
import { drawFillStageCanvas } from './fill-canvas.ts';
import {
  exportFilledPdf,
  inspectPdfForm,
  type AcroFormFieldDescriptor,
  type FillAnnotation,
  type FillFontWeight,
} from './fill-engine.ts';

export type InspectorTab = 'fields' | 'annotate' | 'sign';
export type FillToolbarGroup = 'select' | 'text' | 'mark' | 'sign';
export type FillMarkToolMode = 'check' | 'cross' | 'bullet' | 'date';
import {
  buildFilledFilename,
  createClickAnnotationRect,
  FILL_OVERLAY_BOUNDS,
  hitTestFillPage,
  type FillToolMode,
} from './fill-state.ts';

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

function cloneAnnotations(list: readonly FillAnnotation[]): FillAnnotation[] {
  return list.map((ann) => ({ ...ann, rect: { ...ann.rect } }));
}

function formatTodayIso(): string {
  const now = new Date();
  const y = String(now.getFullYear());
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function useFillWorkbench() {
  const tool = getToolById('fill');
  const session = useToolSession();

  const pdfBytes = shallowRef<Uint8Array | null>(null);
  const pdfFileName = ref('');
  const pdfByteSize = ref(0);
  const pageCount = ref(0);
  const pageGeometries = shallowRef<readonly PdfPageGeometry[]>([]);
  const currentPageIndex = ref(0);
  const existingSignatureCount = ref(0);
  const hasXfa = ref(false);
  const isXfaOnly = ref(false);

  const formFields = ref<readonly AcroFormFieldDescriptor[]>([]);
  const fieldValues = ref<Record<string, string | boolean>>({});
  const selectedFieldName = ref<string | null>(null);

  const guardrails = useGuardrails(STANDARD_PDF_GUARDRAIL_POLICY);
  const preview = usePdfPagePreview({
    urls: session.urls,
    renderPage: async (bytes, pageIndex, signal) => {
      const engine = await loadPdfEngine();
      return engine.renderSinglePdfPagePreview(bytes, pageIndex, { signal });
    },
    onError: (message) => {
      errorCode.value = 'PDF_RENDER_FAILED';
      errorMessage.value = message;
    },
  });
  const history = useOverlayHistory<FillAnnotation>({ clone: cloneAnnotations });

  const annotations = history.items;
  const selectedAnnotationId = ref<string | null>(null);
  const undoStack = history.undoStack;
  const redoStack = history.redoStack;
  const signatureImageMap = shallowRef<Map<string, HTMLImageElement>>(new Map());
  const signatureUrls = new Map<string, string>();

  const pagePreviewImage = preview.pageImage;
  const pageLoading = preview.pageLoading;

  const toolMode = ref<FillToolMode>('select');
  const lastMarkMode = ref<FillMarkToolMode>('check');
  const inspectorTab = ref<InspectorTab>('annotate');
  const defaultFontSize = ref(12);
  const defaultInkColor = ref<SignatureInkColor>('black');
  const defaultFontWeight = ref<FillFontWeight>('regular');
  const flattenForm = ref(true);
  const stripMetadata = ref(true);
  const showAdvanced = ref(false);
  const mobileInspectorOpen = ref(false);
  const showShortcuts = ref(false);

  const guardrailWarnings = guardrails.warnings;
  const guardrailAccepted = guardrails.overrideAccepted;
  const processing = ref(false);
  const processingProgress = ref<number | null>(null);
  const statusLabel = ref('Working locally…');
  const errorMessage = ref('');
  const errorCode = ref('FILL_ERROR');
  const showDiagnostics = ref(false);
  const toast = useToast('success');
  const unsupportedChars = ref<readonly string[]>([]);

  const exportedUrl = ref('');
  const exportedFile = shallowRef<File | null>(null);

  let activeAbort: AbortController | null = null;
  let cancelRequested = false;
  let idSeq = 0;
  let cachedEngine: typeof PdfEngineNs | null = null;

  async function loadPdfEngine(): Promise<typeof PdfEngineNs> {
    cachedEngine ??= await import('@tools/engine-pdf');
    return cachedEngine;
  }

  function beginAbortableOp(): AbortSignal {
    activeAbort?.abort();
    activeAbort = new AbortController();
    return activeAbort.signal;
  }

  function isExportAborted(signal: AbortSignal): boolean {
    return cancelRequested || signal.aborted;
  }

  const hasDocument = computed(() => pdfBytes.value !== null && pageCount.value > 0);
  const blockedByGuardrail = guardrails.isBlocked;

  const selectedAnnotation = computed(
    () => annotations.value.find((ann) => ann.id === selectedAnnotationId.value) ?? null,
  );

  const currentPageVisualHeightPt = computed(() => {
    const geom = pageGeometries.value[currentPageIndex.value];
    if (!geom) return 792;
    return geom.rotation === 90 || geom.rotation === 270 ? geom.cropBox.width : geom.cropBox.height;
  });

  const currentPageAspectRatio = computed(() => {
    const geom = pageGeometries.value[currentPageIndex.value];
    if (!geom) return 612 / 792;
    const visW =
      geom.rotation === 90 || geom.rotation === 270 ? geom.cropBox.height : geom.cropBox.width;
    const visH =
      geom.rotation === 90 || geom.rotation === 270 ? geom.cropBox.width : geom.cropBox.height;
    return visW / Math.max(1, visH);
  });

  const exportButtonLabel = computed(() => {
    if (processing.value) return 'Exporting…';
    return flattenForm.value ? 'Export flattened PDF' : 'Export editable PDF';
  });

  const activeToolbarGroup = computed<FillToolbarGroup>(() => {
    if (toolMode.value === 'select' || toolMode.value === 'text' || toolMode.value === 'sign') {
      return toolMode.value;
    }
    return 'mark';
  });

  function refreshWinAnsiWarning(): void {
    if (!cachedEngine) return;
    const texts: string[] = [];
    for (const val of Object.values(fieldValues.value)) {
      if (typeof val === 'string' && val.length > 0) texts.push(val);
    }
    for (const ann of annotations.value) {
      if ((ann.kind === 'text' || ann.kind === 'date') && ann.text.length > 0) {
        texts.push(ann.text);
      }
    }
    unsupportedChars.value = cachedEngine.findUnsupportedWinAnsiChars(texts.join('\n'));
  }

  function pushUndoSnapshot(snapshot: readonly FillAnnotation[]): void {
    history.pushSnapshot(snapshot);
  }

  function undo(): void {
    if (!history.undo()) return;
    if (
      selectedAnnotationId.value &&
      !annotations.value.some((ann) => ann.id === selectedAnnotationId.value)
    ) {
      selectedAnnotationId.value = null;
    }
    clearExportArtifact();
    session.markDirty();
    refreshWinAnsiWarning();
  }

  function redo(): void {
    if (!history.redo()) return;
    clearExportArtifact();
    session.markDirty();
    refreshWinAnsiWarning();
  }

  function clearExportArtifact(): void {
    if (exportedUrl.value) {
      session.urls.revoke(exportedUrl.value);
      exportedUrl.value = '';
    }
    exportedFile.value = null;
  }

  function releaseSignatureImages(): void {
    for (const url of signatureUrls.values()) {
      session.urls.revoke(url);
    }
    signatureUrls.clear();
    signatureImageMap.value = new Map();
  }

  async function renderCurrentPage(): Promise<void> {
    const bytes = pdfBytes.value;
    if (!bytes || pageCount.value <= 0) return;
    await preview.loadPage(bytes, currentPageIndex.value);
  }

  function wipeAllState(): void {
    cancelRequested = true;
    activeAbort?.abort();
    activeAbort = null;
    preview.cancel();
    preview.release();
    releaseSignatureImages();
    clearExportArtifact();

    pdfBytes.value = null;
    pdfFileName.value = '';
    pdfByteSize.value = 0;
    pageCount.value = 0;
    pageGeometries.value = [];
    currentPageIndex.value = 0;
    existingSignatureCount.value = 0;
    hasXfa.value = false;
    isXfaOnly.value = false;

    formFields.value = [];
    fieldValues.value = {};
    selectedFieldName.value = null;

    history.reset();
    selectedAnnotationId.value = null;

    toolMode.value = 'select';
    lastMarkMode.value = 'check';
    inspectorTab.value = 'annotate';
    guardrails.reset();
    processing.value = false;
    processingProgress.value = null;
    errorMessage.value = '';
    showDiagnostics.value = false;
    unsupportedChars.value = [];
    mobileInspectorOpen.value = false;
    showShortcuts.value = false;
    session.markClean();
  }

  async function handlePdfFiles(files: File[]): Promise<void> {
    const file = files[0];
    if (!file) return;

    errorMessage.value = '';
    showDiagnostics.value = false;

    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    if (!isPdf) {
      errorCode.value = 'UNSUPPORTED_FILE';
      errorMessage.value = 'Please choose a local .pdf document.';
      return;
    }

    processing.value = true;
    processingProgress.value = null;
    statusLabel.value = 'Inspecting PDF form locally…';

    try {
      const rawBytes = new Uint8Array(await file.arrayBuffer());
      await loadPdfEngine();
      const inspection = await inspectPdfForm(rawBytes);

      if (inspection.pageCount <= 0) {
        errorCode.value = 'EMPTY_PDF';
        errorMessage.value = 'This PDF contains no pages to fill.';
        return;
      }

      wipeAllState();

      pdfBytes.value = rawBytes;
      pdfFileName.value = file.name;
      pdfByteSize.value = file.size;
      pageCount.value = inspection.pageCount;
      pageGeometries.value = inspection.pageGeometries;
      currentPageIndex.value = 0;
      existingSignatureCount.value = inspection.signatures.signatureCount;
      hasXfa.value = inspection.hasXfa;
      isXfaOnly.value = inspection.isXfaOnly;
      formFields.value = inspection.fields;

      const initialValues: Record<string, string | boolean> = {};
      for (const field of inspection.fields) {
        if (field.kind === 'checkbox') {
          initialValues[field.name] = field.checked;
        } else {
          initialValues[field.name] = field.value;
        }
      }
      fieldValues.value = initialValues;
      inspectorTab.value = inspection.fields.length > 0 ? 'fields' : 'annotate';

      guardrails.evaluate({
        totalBytes: file.size,
        pageCount: inspection.pageCount,
      });

      session.markDirty();
      await renderCurrentPage();
    } catch (error: unknown) {
      if (error instanceof Error && error.name === 'PdfEncryptedError') {
        errorCode.value = 'PDF_ENCRYPTED';
        errorMessage.value =
          'This PDF is password-protected or encrypted. Remove password protection before filling it locally.';
      } else {
        errorCode.value = 'PDF_LOAD_FAILED';
        errorMessage.value =
          'Could not open this PDF. Confirm it is a valid, unencrypted PDF document.';
        showDiagnostics.value = true;
      }
    } finally {
      processing.value = false;
    }
  }

  function setToolMode(next: string): void {
    if (
      next === 'select' ||
      next === 'text' ||
      next === 'check' ||
      next === 'cross' ||
      next === 'bullet' ||
      next === 'date' ||
      next === 'sign'
    ) {
      toolMode.value = next;
      if (next === 'check' || next === 'cross' || next === 'bullet' || next === 'date') {
        lastMarkMode.value = next;
      }
      if (next === 'sign') {
        inspectorTab.value = 'sign';
      } else if (next !== 'select') {
        inspectorTab.value = 'annotate';
      }
    }
  }

  function setToolbarGroup(next: string): void {
    if (next === 'select' || next === 'text' || next === 'sign') {
      setToolMode(next);
    } else if (next === 'mark') {
      setToolMode(lastMarkMode.value);
    }
  }

  function goToPage(nextIndex: number): void {
    if (nextIndex < 0 || nextIndex >= pageCount.value || nextIndex === currentPageIndex.value) {
      return;
    }
    currentPageIndex.value = nextIndex;
    selectedAnnotationId.value = null;
    void renderCurrentPage();
  }

  function focusField(fieldName: string): void {
    selectedFieldName.value = fieldName;
    selectedAnnotationId.value = null;
    const field = formFields.value.find((entry) => entry.name === fieldName);
    const firstWidgetPage = field?.widgets[0]?.pageIndex;
    if (firstWidgetPage !== undefined && firstWidgetPage !== currentPageIndex.value) {
      goToPage(firstWidgetPage);
    }
  }

  function handleCanvasSelectField(payload: {
    readonly fieldName: string;
    readonly optionValue?: string;
  }): void {
    selectedFieldName.value = payload.fieldName;
    selectedAnnotationId.value = null;
    inspectorTab.value = 'fields';

    const field = formFields.value.find((entry) => entry.name === payload.fieldName);
    if (!field || field.readOnly) return;

    if (field.kind === 'checkbox') {
      const current = fieldValues.value[field.name] === true;
      fieldValues.value = { ...fieldValues.value, [field.name]: !current };
      clearExportArtifact();
      session.markDirty();
    } else if (field.kind === 'radio' && payload.optionValue) {
      fieldValues.value = { ...fieldValues.value, [field.name]: payload.optionValue };
      clearExportArtifact();
      session.markDirty();
    }
  }

  function updateFieldValue(payload: {
    readonly name: string;
    readonly value: string | boolean;
  }): void {
    fieldValues.value = { ...fieldValues.value, [payload.name]: payload.value };
    clearExportArtifact();
    session.markDirty();
    refreshWinAnsiWarning();
  }

  function addAnnotationAtPoint(
    point: { readonly x: number; readonly y: number },
    kind: 'text' | 'check' | 'cross' | 'bullet' | 'date',
  ): void {
    idSeq += 1;
    const id = `ann-${idSeq}`;
    pushUndoSnapshot(annotations.value);

    let next: FillAnnotation;
    if (kind === 'text') {
      next = {
        id,
        kind: 'text',
        pageIndex: currentPageIndex.value,
        rect: createClickAnnotationRect(point, 'text'),
        text: '',
        fontSize: defaultFontSize.value,
        inkColor: defaultInkColor.value,
        fontWeight: defaultFontWeight.value,
      };
    } else if (kind === 'date') {
      next = {
        id,
        kind: 'date',
        pageIndex: currentPageIndex.value,
        rect: createClickAnnotationRect(point, 'date'),
        text: formatTodayIso(),
        fontSize: defaultFontSize.value,
        inkColor: defaultInkColor.value,
        fontWeight: defaultFontWeight.value,
      };
    } else {
      next = {
        id,
        kind: 'mark',
        markSymbol: kind,
        pageIndex: currentPageIndex.value,
        rect: createClickAnnotationRect(point, 'mark'),
        inkColor: defaultInkColor.value,
      };
    }

    annotations.value = [...annotations.value, next];
    selectedAnnotationId.value = id;
    selectedFieldName.value = null;
    inspectorTab.value = 'annotate';
    if (kind === 'text') {
      toolMode.value = 'select';
    }
    clearExportArtifact();
    session.markDirty();
    refreshWinAnsiWarning();
  }

  function handleCanvasPlaceAtPoint(point: { readonly x: number; readonly y: number }): void {
    if (
      toolMode.value === 'text' ||
      toolMode.value === 'check' ||
      toolMode.value === 'cross' ||
      toolMode.value === 'bullet' ||
      toolMode.value === 'date'
    ) {
      addAnnotationAtPoint(point, toolMode.value);
    }
  }

  async function handlePlaceSignature(asset: RenderedSignatureAsset): Promise<void> {
    idSeq += 1;
    const id = `sig-${idSeq}`;
    const blob = new Blob([toExactArrayBuffer(asset.bytes)], { type: asset.mime });
    const url = session.urls.create(blob);
    const img = await loadHtmlImage(url);
    if (!img) {
      session.urls.revoke(url);
      return;
    }

    signatureUrls.set(id, url);
    const nextMap = new Map(signatureImageMap.value);
    nextMap.set(id, img);
    signatureImageMap.value = nextMap;

    pushUndoSnapshot(annotations.value);
    const sigAnn: FillAnnotation = {
      id,
      kind: 'signature',
      pageIndex: currentPageIndex.value,
      rect: createClickAnnotationRect({ x: 0.5, y: 0.78 }, 'signature', {
        aspectRatio: asset.aspectRatio,
        pageAspectRatio: currentPageAspectRatio.value,
      }),
      imageBytes: asset.bytes,
      mime: asset.mime,
      aspectRatio: asset.aspectRatio,
    };
    annotations.value = [...annotations.value, sigAnn];
    selectedAnnotationId.value = id;
    selectedFieldName.value = null;
    toolMode.value = 'select';
    clearExportArtifact();
    session.markDirty();
    toast.show('Signature placed on page.', 'success');
  }

  function handlePreviewRect(payload: { readonly id: string; readonly rect: NormalizedBox }): void {
    history.beginDrag();
    annotations.value = annotations.value.map((ann) =>
      ann.id === payload.id ? { ...ann, rect: payload.rect } : ann,
    );
  }

  function handleCommitRect(payload: { readonly id: string; readonly rect: NormalizedBox }): void {
    history.commitDrag();
    annotations.value = annotations.value.map((ann) =>
      ann.id === payload.id ? { ...ann, rect: payload.rect } : ann,
    );
    clearExportArtifact();
    session.markDirty();
  }

  function deleteAnnotation(annotationId: string): void {
    if (!annotations.value.some((ann) => ann.id === annotationId)) return;
    pushUndoSnapshot(annotations.value);
    annotations.value = annotations.value.filter((ann) => ann.id !== annotationId);
    if (selectedAnnotationId.value === annotationId) {
      selectedAnnotationId.value = null;
    }
    clearExportArtifact();
    session.markDirty();
    refreshWinAnsiWarning();
  }

  function updateSelectedAnnotationText(text: string): void {
    const id = selectedAnnotationId.value;
    if (!id) return;
    annotations.value = annotations.value.map((ann) =>
      ann.id === id && (ann.kind === 'text' || ann.kind === 'date') ? { ...ann, text } : ann,
    );
    clearExportArtifact();
    session.markDirty();
    refreshWinAnsiWarning();
  }

  function updateSelectedAnnotationFontSize(size: number): void {
    const id = selectedAnnotationId.value;
    if (!id) return;
    annotations.value = annotations.value.map((ann) =>
      ann.id === id && (ann.kind === 'text' || ann.kind === 'date')
        ? { ...ann, fontSize: size }
        : ann,
    );
    clearExportArtifact();
    session.markDirty();
  }

  function updateSelectedAnnotationInk(color: SignatureInkColor): void {
    const id = selectedAnnotationId.value;
    if (!id) return;
    annotations.value = annotations.value.map((ann) =>
      ann.id === id && ann.kind !== 'signature' ? { ...ann, inkColor: color } : ann,
    );
    clearExportArtifact();
    session.markDirty();
  }

  function updateSelectedAnnotationWeight(weight: FillFontWeight): void {
    const id = selectedAnnotationId.value;
    if (!id) return;
    annotations.value = annotations.value.map((ann) =>
      ann.id === id && (ann.kind === 'text' || ann.kind === 'date')
        ? { ...ann, fontWeight: weight }
        : ann,
    );
    clearExportArtifact();
    session.markDirty();
  }

  function nudgeSelectedAnnotation(dx: number, dy: number): void {
    const sel = selectedAnnotation.value;
    if (!sel) return;
    pushUndoSnapshot(annotations.value);
    annotations.value = annotations.value.map((ann) =>
      ann.id === sel.id
        ? { ...ann, rect: moveOverlayRect(ann.rect, dx, dy, FILL_OVERLAY_BOUNDS) }
        : ann,
    );
    clearExportArtifact();
    session.markDirty();
  }

  const canvasAriaLabel = computed(() => {
    const pageFieldsCount = formFields.value.filter((f) =>
      f.widgets.some((w) => w.pageIndex === currentPageIndex.value),
    ).length;
    const pageAnnotationsCount = annotations.value.filter(
      (ann) => ann.pageIndex === currentPageIndex.value,
    ).length;
    return `PDF page ${currentPageIndex.value + 1} form canvas with ${pageFieldsCount} form field${pageFieldsCount === 1 ? '' : 's'} and ${pageAnnotationsCount} annotation${pageAnnotationsCount === 1 ? '' : 's'}`;
  });

  const canvasRenderKey = computed(
    () =>
      [
        currentPageIndex.value,
        formFields.value,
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
      pageVisualHeightPt: currentPageVisualHeightPt.value,
      fields: formFields.value,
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
      fields: formFields.value,
    });

    if (hit?.kind === 'annotation-delete') {
      deleteAnnotation(hit.annotationId);
      return { kind: 'handled' };
    }

    if (hit?.kind === 'annotation-move' || hit?.kind === 'annotation-resize') {
      const ann = annotations.value.find((entry) => entry.id === hit.annotationId);
      if (!ann) return { kind: 'handled' };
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

    if (
      toolMode.value === 'text' ||
      toolMode.value === 'check' ||
      toolMode.value === 'cross' ||
      toolMode.value === 'bullet' ||
      toolMode.value === 'date'
    ) {
      handleCanvasPlaceAtPoint(point);
      return { kind: 'handled' };
    }

    if (hit?.kind === 'field') {
      handleCanvasSelectField({
        fieldName: hit.fieldName,
        ...(hit.optionValue !== undefined ? { optionValue: hit.optionValue } : {}),
      });
      return { kind: 'handled' };
    }

    selectedAnnotationId.value = null;
    return { kind: 'handled' };
  }

  async function exportPdf(): Promise<void> {
    const bytes = pdfBytes.value;
    if (!bytes || processing.value || blockedByGuardrail.value) return;

    errorMessage.value = '';
    showDiagnostics.value = false;
    cancelRequested = false;
    processing.value = true;
    processingProgress.value = 0;
    statusLabel.value = flattenForm.value
      ? 'Flattening and exporting PDF locally…'
      : 'Saving editable PDF locally…';

    const signal = beginAbortableOp();
    try {
      const outBytes = await exportFilledPdf(bytes, {
        fieldValues: fieldValues.value,
        annotations: annotations.value,
        flattenForm: flattenForm.value,
        stripMetadata: stripMetadata.value,
        signal,
        shouldCancel: () => cancelRequested,
        onProgress: (p) => {
          processingProgress.value = p;
        },
      });

      if (isExportAborted(signal)) return;

      clearExportArtifact();
      const outName = buildFilledFilename(pdfFileName.value);
      const blob = new Blob([toExactArrayBuffer(outBytes)], { type: 'application/pdf' });
      const url = session.urls.create(blob);
      exportedUrl.value = url;
      exportedFile.value = new File([blob], outName, { type: 'application/pdf' });
      triggerBrowserDownload(url, outName);
      session.markClean();
      toast.show(
        flattenForm.value ? `Exported flattened ${outName}.` : `Exported editable ${outName}.`,
        'success',
      );
    } catch (error: unknown) {
      if (!isExportAborted(signal)) {
        errorCode.value = 'PDF_EXPORT_FAILED';
        errorMessage.value =
          error instanceof Error && /offline|fetch|import/i.test(error.message)
            ? 'This tool needs a one-time download while online, or use "Download all tools for offline use" in About.'
            : 'Could not export the filled PDF locally.';
        showDiagnostics.value = true;
      }
    } finally {
      processing.value = false;
      processingProgress.value = null;
    }
  }

  function cancelActiveOperation(): void {
    cancelRequested = true;
    activeAbort?.abort();
    processing.value = false;
    processingProgress.value = null;
    toast.show('Cancelled.', 'default');
  }

  useKeyboardShortcuts(() => [
    {
      id: 'fill-shortcuts',
      keys: '?',
      label: 'Toggle shortcuts',
      match: (e) => hasDocument.value && !e.metaKey && !e.ctrlKey && !e.altKey && e.key === '?',
      handler: () => {
        showShortcuts.value = !showShortcuts.value;
      },
    },
    {
      id: 'fill-escape',
      keys: 'Esc',
      label: 'Deselect / return to select',
      match: (e) =>
        e.key === 'Escape' &&
        (showShortcuts.value ||
          mobileInspectorOpen.value ||
          Boolean(selectedAnnotationId.value) ||
          toolMode.value !== 'select'),
      allowInInput: true,
      handler: () => {
        if (showShortcuts.value) {
          showShortcuts.value = false;
        } else if (mobileInspectorOpen.value) {
          mobileInspectorOpen.value = false;
        } else if (selectedAnnotationId.value) {
          selectedAnnotationId.value = null;
        } else if (toolMode.value !== 'select') {
          toolMode.value = 'select';
        }
      },
    },
    {
      id: 'fill-export',
      keys: '⌘/Ctrl + S',
      label: 'Export filled PDF',
      match: (e) => hasDocument.value && isPrimaryModifier(e) && e.key.toLowerCase() === 's',
      allowInInput: true,
      handler: () => {
        void exportPdf();
      },
    },
    {
      id: 'fill-undo',
      keys: '⌘/Ctrl + Z',
      label: 'Undo annotation',
      match: (e) =>
        hasDocument.value && isPrimaryModifier(e) && !e.shiftKey && e.key.toLowerCase() === 'z',
      handler: () => {
        undo();
      },
    },
    {
      id: 'fill-redo',
      keys: '⌘/Ctrl + ⇧ + Z',
      label: 'Redo annotation',
      match: (e) =>
        hasDocument.value && isPrimaryModifier(e) && e.shiftKey && e.key.toLowerCase() === 'z',
      handler: () => {
        redo();
      },
    },
    {
      id: 'fill-text-mode',
      keys: 'T',
      label: 'Place text mode',
      match: (e) =>
        hasDocument.value && !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 't',
      handler: () => {
        setToolMode('text');
      },
    },
    {
      id: 'fill-check-mode',
      keys: 'X',
      label: 'Checkmark mode',
      match: (e) =>
        hasDocument.value && !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'x',
      handler: () => {
        setToolMode('check');
      },
    },
    {
      id: 'fill-delete',
      keys: 'Delete',
      label: 'Remove selected annotation',
      match: (e) =>
        Boolean(selectedAnnotationId.value) &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        (e.key === 'Delete' || e.key === 'Backspace'),
      handler: () => {
        if (selectedAnnotationId.value) {
          deleteAnnotation(selectedAnnotationId.value);
        }
      },
    },
    {
      id: 'fill-left',
      keys: '←',
      label: 'Previous page or nudge left',
      match: (e) =>
        (Boolean(selectedAnnotationId.value) ||
          (hasDocument.value && currentPageIndex.value > 0)) &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        e.key === 'ArrowLeft',
      handler: (e) => {
        if (selectedAnnotationId.value) {
          nudgeSelectedAnnotation(e.shiftKey ? -0.02 : -0.005, 0);
        } else if (hasDocument.value) {
          goToPage(currentPageIndex.value - 1);
        }
      },
    },
    {
      id: 'fill-right',
      keys: '→',
      label: 'Next page or nudge right',
      match: (e) =>
        (Boolean(selectedAnnotationId.value) ||
          (hasDocument.value && currentPageIndex.value < pageCount.value - 1)) &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        e.key === 'ArrowRight',
      handler: (e) => {
        if (selectedAnnotationId.value) {
          nudgeSelectedAnnotation(e.shiftKey ? 0.02 : 0.005, 0);
        } else if (hasDocument.value) {
          goToPage(currentPageIndex.value + 1);
        }
      },
    },
    {
      id: 'fill-up',
      keys: '↑',
      label: 'Nudge selected annotation up',
      match: (e) =>
        Boolean(selectedAnnotationId.value) &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        e.key === 'ArrowUp',
      handler: (e) => {
        nudgeSelectedAnnotation(0, e.shiftKey ? -0.02 : -0.005);
      },
    },
    {
      id: 'fill-down',
      keys: '↓',
      label: 'Nudge selected annotation down',
      match: (e) =>
        Boolean(selectedAnnotationId.value) &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        e.key === 'ArrowDown',
      handler: (e) => {
        nudgeSelectedAnnotation(0, e.shiftKey ? 0.02 : 0.005);
      },
    },
  ]);

  const { isWindowDragOver } = useWindowFileIntake({
    multiple: false,
    canDropFiles: () => !hasDocument.value && !processing.value,
    onDropFiles: (files) => {
      void handlePdfFiles(files);
    },
  });

  session.onDispose(() => {
    wipeAllState();
  });

  return {
    tool,
    isWindowDragOver,
    shortcutsList: FILL_SHORTCUTS,
    toolbarGroupOptions: FILL_TOOLBAR_GROUP_OPTIONS,
    pdfFileName,
    pdfByteSize,
    pageCount,
    currentPageIndex,
    existingSignatureCount,
    hasXfa,
    isXfaOnly,
    formFields,
    fieldValues,
    selectedFieldName,
    annotations,
    selectedAnnotationId,
    undoStack,
    redoStack,
    signatureImageMap,
    pagePreviewImage,
    pageLoading,
    toolMode,
    activeToolbarGroup,
    inspectorTab,
    defaultFontSize,
    defaultInkColor,
    defaultFontWeight,
    flattenForm,
    stripMetadata,
    showAdvanced,
    mobileInspectorOpen,
    showShortcuts,
    guardrailWarnings,
    guardrailAccepted,
    acceptGuardrailOverride: guardrails.acceptOverride,
    processing,
    processingProgress,
    statusLabel,
    errorMessage,
    errorCode,
    showDiagnostics,
    toast,
    unsupportedChars,
    exportedFile,
    hasDocument,
    blockedByGuardrail,
    selectedAnnotation,
    currentPageVisualHeightPt,
    canvasAriaLabel,
    canvasRenderKey,
    overlayBounds: FILL_OVERLAY_BOUNDS,
    drawFillCanvas,
    handleFillPointerDown,
    exportButtonLabel,
    undo,
    redo,
    wipeAllState,
    handlePdfFiles,
    setToolMode,
    setToolbarGroup,
    goToPage,
    focusField,
    handleCanvasSelectField,
    updateFieldValue,
    handleCanvasPlaceAtPoint,
    handlePlaceSignature,
    handlePreviewRect,
    handleCommitRect,
    deleteAnnotation,
    updateSelectedAnnotationText,
    updateSelectedAnnotationFontSize,
    updateSelectedAnnotationInk,
    updateSelectedAnnotationWeight,
    exportPdf,
    cancelActiveOperation,
  };
}
