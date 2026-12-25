import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import {
  detectDeviceProfile,
  evaluateGuardrails,
  getToolById,
  loadHtmlImage,
  toExactArrayBuffer,
  triggerBrowserDownload,
  type GuardrailWarning,
  type NormalizedBox,
} from '@suite/core';
import type * as PdfEngineNs from '@suite/engine-pdf';
import type { PdfPageGeometry, RenderedSignatureAsset, SignatureInkColor } from '@suite/engine-pdf';
import {
  isPrimaryModifier,
  useKeyboardShortcuts,
  useToolSession,
  type SegmentedOption,
  type ShortcutDisplayItem,
} from '@suite/ui';
import {
  exportFilledPdf,
  inspectPdfForm,
  type AcroFormFieldDescriptor,
  type FillAnnotation,
  type FillFontWeight,
  type FillMarkSymbol,
} from './fill-engine.ts';

export type InspectorTab = 'fields' | 'annotate' | 'sign';
import {
  buildFilledFilename,
  createClickAnnotationRect,
  nudgeFillRect,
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

export const FILL_TOOL_MODE_OPTIONS: readonly SegmentedOption[] = [
  { value: 'select', label: 'Select' },
  { value: 'text', label: 'Text' },
  { value: 'check', label: '✓' },
  { value: 'cross', label: '✗' },
  { value: 'bullet', label: '•' },
  { value: 'date', label: 'Date' },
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

function isAborted(signal: AbortSignal): boolean {
  return signal.aborted;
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

  const annotations = ref<FillAnnotation[]>([]);
  const selectedAnnotationId = ref<string | null>(null);
  const undoStack = ref<FillAnnotation[][]>([]);
  const redoStack = ref<FillAnnotation[][]>([]);
  const signatureImageMap = shallowRef<Map<string, HTMLImageElement>>(new Map());
  const signatureUrls = new Map<string, string>();

  const pagePreviewUrl = ref('');
  const pagePreviewImage = shallowRef<HTMLImageElement | null>(null);
  const pageLoading = ref(false);

  const toolMode = ref<FillToolMode>('select');
  const inspectorTab = ref<InspectorTab>('annotate');
  const defaultFontSize = ref(12);
  const defaultInkColor = ref<SignatureInkColor>('black');
  const defaultFontWeight = ref<FillFontWeight>('regular');
  const flattenForm = ref(true);
  const stripMetadata = ref(true);
  const showAdvanced = ref(false);
  const mobileInspectorOpen = ref(false);
  const showShortcuts = ref(false);

  const guardrailWarnings = ref<readonly GuardrailWarning[]>([]);
  const guardrailAccepted = ref(false);
  const processing = ref(false);
  const processingProgress = ref<number | null>(null);
  const statusLabel = ref('Working locally…');
  const errorMessage = ref('');
  const errorCode = ref('FILL_ERROR');
  const showDiagnostics = ref(false);
  const toastMessage = ref('');
  const unsupportedChars = ref<readonly string[]>([]);

  const exportedUrl = ref('');
  const exportedName = ref('');
  const exportedFile = shallowRef<File | null>(null);

  let activeAbort: AbortController | null = null;
  let cancelRequested = false;
  let idSeq = 0;
  let cachedEngine: typeof PdfEngineNs | null = null;
  let dragBaselineSnapshot: FillAnnotation[] | null = null;

  async function loadPdfEngine(): Promise<typeof PdfEngineNs> {
    cachedEngine ??= await import('@suite/engine-pdf');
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
  const blockedByGuardrail = computed(
    () => guardrailWarnings.value.length > 0 && !guardrailAccepted.value,
  );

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
    undoStack.value = [...undoStack.value.slice(-39), cloneAnnotations(snapshot)];
    redoStack.value = [];
  }

  function undo(): void {
    const prev = undoStack.value[undoStack.value.length - 1];
    if (!prev) return;
    dragBaselineSnapshot = null;
    redoStack.value = [...redoStack.value, cloneAnnotations(annotations.value)];
    undoStack.value = undoStack.value.slice(0, -1);
    annotations.value = cloneAnnotations(prev);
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
    const next = redoStack.value[redoStack.value.length - 1];
    if (!next) return;
    dragBaselineSnapshot = null;
    undoStack.value = [...undoStack.value, cloneAnnotations(annotations.value)];
    redoStack.value = redoStack.value.slice(0, -1);
    annotations.value = cloneAnnotations(next);
    clearExportArtifact();
    session.markDirty();
    refreshWinAnsiWarning();
  }

  function clearExportArtifact(): void {
    if (exportedUrl.value) {
      session.urls.revoke(exportedUrl.value);
      exportedUrl.value = '';
    }
    exportedName.value = '';
    exportedFile.value = null;
  }

  function releasePagePreview(): void {
    if (pagePreviewUrl.value) {
      session.urls.revoke(pagePreviewUrl.value);
      pagePreviewUrl.value = '';
    }
    pagePreviewImage.value = null;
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

    releasePagePreview();
    pageLoading.value = true;
    const signal = beginAbortableOp();
    try {
      const engine = await loadPdfEngine();
      const preview = await engine.renderSinglePdfPagePreview(bytes, currentPageIndex.value, {
        signal,
      });
      if (!preview || signal.aborted) return;
      const url = session.urls.create(preview.blob);
      pagePreviewUrl.value = url;
      const img = await loadHtmlImage(url);
      if (!img || isAborted(signal)) return;
      pagePreviewImage.value = img;
    } catch (error: unknown) {
      if (!signal.aborted) {
        errorCode.value = 'PDF_RENDER_FAILED';
        errorMessage.value =
          error instanceof Error && /offline|fetch|import/i.test(error.message)
            ? 'This tool needs a one-time download while online, or use "Download all tools for offline use" in About.'
            : 'Could not render this PDF page locally.';
      }
    } finally {
      pageLoading.value = false;
    }
  }

  function wipeAllState(): void {
    cancelRequested = true;
    activeAbort?.abort();
    activeAbort = null;
    dragBaselineSnapshot = null;
    releasePagePreview();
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

    annotations.value = [];
    selectedAnnotationId.value = null;
    undoStack.value = [];
    redoStack.value = [];

    toolMode.value = 'select';
    inspectorTab.value = 'annotate';
    guardrailWarnings.value = [];
    guardrailAccepted.value = false;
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

      const evaluation = evaluateGuardrails({
        toolId: 'fill',
        device: detectDeviceProfile(),
        totalBytes: file.size,
        pageCount: inspection.pageCount,
      });
      guardrailWarnings.value = evaluation.softWarnings;
      guardrailAccepted.value = false;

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
      if (next === 'sign') {
        inspectorTab.value = 'sign';
      } else if (next !== 'select') {
        inspectorTab.value = 'annotate';
      }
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

  function handleQuickAddText(): void {
    addAnnotationAtPoint({ x: 0.35, y: 0.35 }, 'text');
  }

  function handleQuickAddMark(symbol: FillMarkSymbol): void {
    addAnnotationAtPoint({ x: 0.5, y: 0.5 }, symbol);
  }

  function handleQuickAddDate(): void {
    addAnnotationAtPoint({ x: 0.65, y: 0.8 }, 'date');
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
    toastMessage.value = 'Signature placed on page.';
  }

  function handlePreviewRect(payload: {
    readonly annotationId: string;
    readonly rect: NormalizedBox;
  }): void {
    dragBaselineSnapshot ??= cloneAnnotations(annotations.value);
    annotations.value = annotations.value.map((ann) =>
      ann.id === payload.annotationId ? { ...ann, rect: payload.rect } : ann,
    );
  }

  function handleCommitRect(payload: {
    readonly annotationId: string;
    readonly rect: NormalizedBox;
  }): void {
    if (dragBaselineSnapshot) {
      pushUndoSnapshot(dragBaselineSnapshot);
      dragBaselineSnapshot = null;
    } else {
      pushUndoSnapshot(annotations.value);
    }
    annotations.value = annotations.value.map((ann) =>
      ann.id === payload.annotationId ? { ...ann, rect: payload.rect } : ann,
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
      ann.id === sel.id ? { ...ann, rect: nudgeFillRect(ann.rect, dx, dy) } : ann,
    );
    clearExportArtifact();
    session.markDirty();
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
      exportedName.value = outName;
      exportedFile.value = new File([blob], outName, { type: 'application/pdf' });
      triggerBrowserDownload(url, outName);
      session.markClean();
      toastMessage.value = flattenForm.value
        ? `Exported flattened ${outName}.`
        : `Exported editable ${outName}.`;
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
    toastMessage.value = 'Cancelled.';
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

  function preventStage2FileDrop(event: DragEvent): void {
    if (!hasDocument.value) return;
    event.preventDefault();
  }

  onMounted(() => {
    if (typeof window !== 'undefined') {
      window.addEventListener('dragover', preventStage2FileDrop);
      window.addEventListener('drop', preventStage2FileDrop);
    }
  });

  session.onCleanup(() => {
    wipeAllState();
  });

  onBeforeUnmount(() => {
    if (typeof window !== 'undefined') {
      window.removeEventListener('dragover', preventStage2FileDrop);
      window.removeEventListener('drop', preventStage2FileDrop);
    }
    wipeAllState();
  });

  return {
    tool,
    shortcutsList: FILL_SHORTCUTS,
    toolModeOptions: FILL_TOOL_MODE_OPTIONS,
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
    processing,
    processingProgress,
    statusLabel,
    errorMessage,
    errorCode,
    showDiagnostics,
    toastMessage,
    unsupportedChars,
    exportedUrl,
    exportedName,
    exportedFile,
    hasDocument,
    blockedByGuardrail,
    selectedAnnotation,
    currentPageVisualHeightPt,
    exportButtonLabel,
    undo,
    redo,
    wipeAllState,
    handlePdfFiles,
    setToolMode,
    goToPage,
    focusField,
    handleCanvasSelectField,
    updateFieldValue,
    handleCanvasPlaceAtPoint,
    handleQuickAddText,
    handleQuickAddMark,
    handleQuickAddDate,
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
