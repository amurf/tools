<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue';
import {
  detectDeviceProfile,
  evaluateGuardrails,
  formatByteSize,
  getToolById,
  loadHtmlImage,
  toExactArrayBuffer,
  type GuardrailWarning,
  type NormalizedBox,
} from '@suite/core';
import type * as PdfEngineNs from '@suite/engine-pdf';
import type { PdfPageGeometry, RenderedSignatureAsset, SignatureInkColor } from '@suite/engine-pdf';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  InspectorPanel,
  isPrimaryModifier,
  ProcessingGuardrailStrip,
  SegmentedControl,
  ShortcutsPopover,
  SuiteButton,
  SuiteToast,
  useKeyboardShortcuts,
  useToolSession,
  type SegmentedOption,
  type ShortcutDisplayItem,
} from '@suite/ui';
import FillInspectorControls, { type InspectorTab } from './FillInspectorControls.vue';
import FillPageCanvas from './FillPageCanvas.vue';
import {
  exportFilledPdf,
  inspectPdfForm,
  type AcroFormFieldDescriptor,
  type FillAnnotation,
  type FillFontWeight,
  type FillMarkSymbol,
  type FormFieldValues,
} from './fill-engine.ts';
import {
  buildFilledFilename,
  createClickAnnotationRect,
  nudgeFillRect,
  type FillToolMode,
} from './fill-state.ts';

const tool = getToolById('fill');
const session = useToolSession();

const shortcutsList: readonly ShortcutDisplayItem[] = [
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

const toolModeOptions: readonly SegmentedOption[] = [
  { value: 'select', label: 'Select' },
  { value: 'text', label: 'Text' },
  { value: 'check', label: '✓' },
  { value: 'cross', label: '✗' },
  { value: 'bullet', label: '•' },
  { value: 'date', label: 'Date' },
  { value: 'sign', label: 'Sign' },
];

// Active PDF document state (in-memory only)
const pdfBytes = shallowRef<Uint8Array | null>(null);
const pdfFileName = ref('');
const pdfByteSize = ref(0);
const pageCount = ref(0);
const pageGeometries = shallowRef<readonly PdfPageGeometry[]>([]);
const currentPageIndex = ref(0);
const existingSignatureCount = ref(0);
const hasXfa = ref(false);
const isXfaOnly = ref(false);

// AcroForm fields + live edited values
const formFields = ref<readonly AcroFormFieldDescriptor[]>([]);
const fieldValues = ref<Record<string, string | boolean>>({});
const selectedFieldName = ref<string | null>(null);

// Flat-PDF annotations + undo/redo stack
const annotations = ref<FillAnnotation[]>([]);
const selectedAnnotationId = ref<string | null>(null);
const undoStack = ref<FillAnnotation[][]>([]);
const redoStack = ref<FillAnnotation[][]>([]);
const signatureImageMap = shallowRef<Map<string, HTMLImageElement>>(new Map());
const signatureUrls = new Map<string, string>();

// Active canvas preview
const pagePreviewUrl = ref('');
const pagePreviewImage = shallowRef<HTMLImageElement | null>(null);
const pageLoading = ref(false);

// Workbench UI controls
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

// Guardrails, status, export & feedback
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
const exportedFile = shallowRef<File | null>(null);

let activeAbort: AbortController | null = null;
let cancelRequested = false;
let idSeq = 0;
let cachedEngine: typeof PdfEngineNs | null = null;

async function loadPdfEngine(): Promise<typeof PdfEngineNs> {
  cachedEngine ??= await import('@suite/engine-pdf');
  return cachedEngine;
}

function beginAbortableOp(): AbortSignal {
  activeAbort?.abort();
  activeAbort = new AbortController();
  return activeAbort.signal;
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

function cloneAnnotations(list: readonly FillAnnotation[]): FillAnnotation[] {
  return list.map((ann) => ({ ...ann, rect: { ...ann.rect } }));
}

function pushUndoSnapshot(snapshot: readonly FillAnnotation[]): void {
  undoStack.value = [...undoStack.value.slice(-39), cloneAnnotations(snapshot)];
  redoStack.value = [];
}

function undo(): void {
  const prev = undoStack.value[undoStack.value.length - 1];
  if (!prev) return;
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
  refreshWinAnsiWarning();
}

function redo(): void {
  const next = redoStack.value[redoStack.value.length - 1];
  if (!next) return;
  undoStack.value = [...undoStack.value, cloneAnnotations(annotations.value)];
  redoStack.value = redoStack.value.slice(0, -1);
  annotations.value = cloneAnnotations(next);
  clearExportArtifact();
  refreshWinAnsiWarning();
}

function clearExportArtifact(): void {
  if (exportedUrl.value) {
    session.urls.revoke(exportedUrl.value);
    exportedUrl.value = '';
  }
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
    if (!img || signal.aborted) return;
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
  } else if (field.kind === 'radio' && payload.optionValue) {
    fieldValues.value = { ...fieldValues.value, [field.name]: payload.optionValue };
    clearExportArtifact();
  }
}

function updateFieldValue(payload: {
  readonly name: string;
  readonly value: string | boolean;
}): void {
  fieldValues.value = { ...fieldValues.value, [payload.name]: payload.value };
  clearExportArtifact();
  refreshWinAnsiWarning();
}

function formatTodayIso(): string {
  const now = new Date();
  const y = String(now.getFullYear());
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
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
  toastMessage.value = 'Signature placed on page.';
}

function handlePreviewRect(payload: {
  readonly annotationId: string;
  readonly rect: NormalizedBox;
}): void {
  annotations.value = annotations.value.map((ann) =>
    ann.id === payload.annotationId ? { ...ann, rect: payload.rect } : ann,
  );
}

function handleCommitRect(payload: {
  readonly annotationId: string;
  readonly rect: NormalizedBox;
}): void {
  pushUndoSnapshot(annotations.value);
  annotations.value = annotations.value.map((ann) =>
    ann.id === payload.annotationId ? { ...ann, rect: payload.rect } : ann,
  );
  clearExportArtifact();
}

function deleteAnnotation(annotationId: string): void {
  if (!annotations.value.some((ann) => ann.id === annotationId)) return;
  pushUndoSnapshot(annotations.value);
  annotations.value = annotations.value.filter((ann) => ann.id !== annotationId);
  if (selectedAnnotationId.value === annotationId) {
    selectedAnnotationId.value = null;
  }
  clearExportArtifact();
  refreshWinAnsiWarning();
}

function updateSelectedAnnotationText(text: string): void {
  const id = selectedAnnotationId.value;
  if (!id) return;
  annotations.value = annotations.value.map((ann) =>
    ann.id === id && (ann.kind === 'text' || ann.kind === 'date') ? { ...ann, text } : ann,
  );
  clearExportArtifact();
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
}

function updateSelectedAnnotationInk(color: SignatureInkColor): void {
  const id = selectedAnnotationId.value;
  if (!id) return;
  annotations.value = annotations.value.map((ann) =>
    ann.id === id && ann.kind !== 'signature' ? { ...ann, inkColor: color } : ann,
  );
  clearExportArtifact();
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
}

function nudgeSelectedAnnotation(dx: number, dy: number): void {
  const sel = selectedAnnotation.value;
  if (!sel) return;
  pushUndoSnapshot(annotations.value);
  annotations.value = annotations.value.map((ann) =>
    ann.id === sel.id ? { ...ann, rect: nudgeFillRect(ann.rect, dx, dy) } : ann,
  );
  clearExportArtifact();
}

function triggerDownload(url: string, filename: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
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
      fieldValues: fieldValues.value as FormFieldValues,
      annotations: annotations.value,
      flattenForm: flattenForm.value,
      stripMetadata: stripMetadata.value,
      signal,
      shouldCancel: () => cancelRequested,
      onProgress: (p) => {
        processingProgress.value = p;
      },
    });

    if (cancelRequested || signal.aborted) return;

    clearExportArtifact();
    const outName = buildFilledFilename(pdfFileName.value);
    const blob = new Blob([toExactArrayBuffer(outBytes)], { type: 'application/pdf' });
    const url = session.urls.create(blob);
    exportedUrl.value = url;
    exportedFile.value = new File([blob], outName, { type: 'application/pdf' });
    triggerDownload(url, outName);
    toastMessage.value = flattenForm.value
      ? `Exported flattened ${outName}.`
      : `Exported editable ${outName}.`;
  } catch (error: unknown) {
    if (!cancelRequested && !signal.aborted) {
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
    match: (e) => !e.metaKey && !e.ctrlKey && !e.altKey && e.key === '?',
    handler: () => {
      showShortcuts.value = !showShortcuts.value;
    },
  },
  {
    id: 'fill-escape',
    keys: 'Esc',
    label: 'Deselect / return to select',
    match: (e) => e.key === 'Escape',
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
    match: (e) => isPrimaryModifier(e) && e.key.toLowerCase() === 's',
    allowInInput: true,
    handler: () => {
      if (hasDocument.value) void exportPdf();
    },
  },
  {
    id: 'fill-undo',
    keys: '⌘/Ctrl + Z',
    label: 'Undo annotation',
    match: (e) => isPrimaryModifier(e) && !e.shiftKey && e.key.toLowerCase() === 'z',
    handler: () => {
      if (hasDocument.value) undo();
    },
  },
  {
    id: 'fill-redo',
    keys: '⌘/Ctrl + ⇧ + Z',
    label: 'Redo annotation',
    match: (e) => isPrimaryModifier(e) && e.shiftKey && e.key.toLowerCase() === 'z',
    handler: () => {
      if (hasDocument.value) redo();
    },
  },
  {
    id: 'fill-text-mode',
    keys: 'T',
    label: 'Place text mode',
    match: (e) => !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 't',
    handler: () => {
      if (hasDocument.value) setToolMode('text');
    },
  },
  {
    id: 'fill-check-mode',
    keys: 'X',
    label: 'Checkmark mode',
    match: (e) => !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'x',
    handler: () => {
      if (hasDocument.value) setToolMode('check');
    },
  },
  {
    id: 'fill-delete',
    keys: 'Delete',
    label: 'Remove selected annotation',
    match: (e) =>
      !e.metaKey && !e.ctrlKey && !e.altKey && (e.key === 'Delete' || e.key === 'Backspace'),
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
    match: (e) => !e.metaKey && !e.ctrlKey && !e.altKey && e.key === 'ArrowLeft',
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
    match: (e) => !e.metaKey && !e.ctrlKey && !e.altKey && e.key === 'ArrowRight',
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
    match: (e) => !e.metaKey && !e.ctrlKey && !e.altKey && e.key === 'ArrowUp',
    handler: (e) => {
      if (selectedAnnotationId.value) {
        nudgeSelectedAnnotation(0, e.shiftKey ? -0.02 : -0.005);
      }
    },
  },
  {
    id: 'fill-down',
    keys: '↓',
    label: 'Nudge selected annotation down',
    match: (e) => !e.metaKey && !e.ctrlKey && !e.altKey && e.key === 'ArrowDown',
    handler: (e) => {
      if (selectedAnnotationId.value) {
        nudgeSelectedAnnotation(0, e.shiftKey ? 0.02 : 0.005);
      }
    },
  },
]);

session.onCleanup(() => {
  wipeAllState();
});

onBeforeUnmount(() => {
  wipeAllState();
});
</script>

<template>
  <!-- Stage 1: Calm Centered Intake -->
  <section
    v-if="!hasDocument"
    class="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center gap-4 py-8 sm:py-12"
  >
    <header class="text-center">
      <h1 class="text-xl font-medium tracking-tight text-ink">
        {{ tool.name }}
      </h1>
      <p class="mt-2 text-sm leading-relaxed text-ink-secondary">
        Fill AcroForm fields, stamp text, checkmarks, dates, and ink signatures onto any PDF
        locally.
      </p>
    </header>

    <FileDropzone
      title="Drop a PDF form to fill"
      description="Works with interactive AcroForm PDFs and flat scanned forms."
      formats=".pdf"
      accept="application/pdf,.pdf"
      button-label="Choose PDF"
      :disabled="processing"
      @files="handlePdfFiles"
    />

    <ProcessingGuardrailStrip
      :active="processing"
      :status-label
      :progress="processingProgress"
      @cancel="cancelActiveOperation"
    />

    <p
      v-if="errorMessage"
      role="alert"
      class="rounded-lg border border-danger/30 bg-danger/5 px-3.5 py-2.5 text-xs text-danger"
    >
      {{ errorMessage }}
    </p>

    <DiagnosticsBanner
      v-if="showDiagnostics && errorMessage"
      :input="{
        toolId: 'fill',
        errorCode,
        message: errorMessage,
        fileMime: 'application/pdf',
        fileSizeBytes: pdfByteSize || undefined,
      }"
      variant="error"
      @dismiss="showDiagnostics = false"
    />
  </section>

  <!-- Stage 2: Active Form Filler & Annotator Workbench -->
  <section v-else class="flex min-h-0 flex-1 flex-col gap-3 py-2 sm:py-3">
    <!-- Slim single-row workbench header -->
    <header class="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
      <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
        <h1 class="text-sm font-medium text-ink">
          {{ tool.name }}
        </h1>
        <span class="hidden h-3.5 w-px bg-border sm:inline-block" aria-hidden="true" />
        <p class="truncate font-mono text-xs text-ink-muted tabular-nums">
          {{ pdfFileName }} · {{ formatByteSize(pdfByteSize) }} · {{ pageCount }}
          {{ pageCount === 1 ? 'page' : 'pages' }} · {{ formFields.length }}
          {{ formFields.length === 1 ? 'field' : 'fields' }} · {{ annotations.length }}
          {{ annotations.length === 1 ? 'stamp' : 'stamps' }}
        </p>
      </div>

      <div class="flex items-center gap-1.5">
        <SuiteButton
          variant="ghost"
          compact
          :disabled="undoStack.length === 0 || processing"
          @click="undo"
        >
          Undo
        </SuiteButton>
        <SuiteButton
          variant="ghost"
          compact
          :disabled="redoStack.length === 0 || processing"
          @click="redo"
        >
          Redo
        </SuiteButton>
        <SuiteButton
          variant="outline"
          compact
          class="md:hidden"
          @click="mobileInspectorOpen = true"
        >
          Settings
        </SuiteButton>
        <ShortcutsPopover
          :open="showShortcuts"
          :shortcuts="shortcutsList"
          @toggle="showShortcuts = !showShortcuts"
          @close="showShortcuts = false"
        />
      </div>
    </header>

    <!-- Guardrails / Progress Strip -->
    <ProcessingGuardrailStrip
      :active="processing"
      :status-label
      :progress="processingProgress"
      :warnings="guardrailWarnings"
      :override-accepted="guardrailAccepted"
      @cancel="cancelActiveOperation"
      @override="guardrailAccepted = true"
    />

    <!-- Existing digital signature warning -->
    <p
      v-if="existingSignatureCount > 0"
      role="status"
      class="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning"
    >
      Existing digital signature detected ({{ existingSignatureCount }}). Modifying and saving this
      PDF will invalidate the original cryptographic certificate signature.
    </p>

    <!-- Dynamic XFA notice -->
    <p
      v-if="hasXfa"
      role="status"
      class="rounded-lg border border-border-strong bg-surface-subtle px-3 py-2 text-xs text-ink-secondary"
    >
      {{
        isXfaOnly
          ? 'Dynamic XFA-only form detected. XFA scripting is unsupported, but flat text, checkmarks, dates, and signatures still work anywhere on this PDF.'
          : 'Dynamic XFA extensions detected. Interactive AcroForm fields and flat text/signature overlays remain available locally.'
      }}
    </p>

    <p
      v-if="errorMessage"
      role="alert"
      class="rounded-lg border border-danger/30 bg-danger/5 px-3 py-2 text-xs text-danger"
    >
      {{ errorMessage }}
    </p>

    <DiagnosticsBanner
      v-if="showDiagnostics && errorMessage"
      :input="{
        toolId: 'fill',
        errorCode,
        message: errorMessage,
        fileMime: 'application/pdf',
        fileSizeBytes: pdfByteSize || undefined,
      }"
      variant="error"
      @dismiss="showDiagnostics = false"
    />

    <!-- Main Workbench Grid: Stage + Collapsible Inspector -->
    <div class="flex min-h-0 flex-1 flex-col gap-3 md:flex-row">
      <div class="flex min-w-0 flex-1 flex-col gap-2.5">
        <!-- Mode Bar + Page Navigation -->
        <div
          class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface px-2.5 py-2"
        >
          <SegmentedControl
            :model-value="toolMode"
            :options="toolModeOptions"
            label="Placement tool mode"
            compact
            @update:model-value="setToolMode"
          />

          <div v-if="pageCount > 1" class="flex items-center gap-1.5">
            <SuiteButton
              variant="outline"
              compact
              :disabled="currentPageIndex <= 0 || pageLoading"
              @click="goToPage(currentPageIndex - 1)"
            >
              Prev
            </SuiteButton>
            <span class="px-1.5 font-mono text-xs text-ink-secondary tabular-nums">
              {{ currentPageIndex + 1 }} / {{ pageCount }}
            </span>
            <SuiteButton
              variant="outline"
              compact
              :disabled="currentPageIndex >= pageCount - 1 || pageLoading"
              @click="goToPage(currentPageIndex + 1)"
            >
              Next
            </SuiteButton>
          </div>
        </div>

        <FillPageCanvas
          :page-image="pagePreviewImage"
          :page-index="currentPageIndex"
          :page-visual-height-pt="currentPageVisualHeightPt"
          :fields="formFields"
          :field-values
          :selected-field-name
          :annotations
          :selected-annotation-id
          :signature-images="signatureImageMap"
          :tool-mode
          :loading="pageLoading"
          @select-field="handleCanvasSelectField"
          @select-annotation="selectedAnnotationId = $event"
          @place-at-point="handleCanvasPlaceAtPoint"
          @preview-rect="handlePreviewRect"
          @commit-rect="handleCommitRect"
          @delete-annotation="deleteAnnotation"
        />
      </div>

      <InspectorPanel
        title="Form & annotations"
        :mobile-open="mobileInspectorOpen"
        collapsible
        @update:mobile-open="mobileInspectorOpen = $event"
      >
        <FillInspectorControls
          :active-tab="inspectorTab"
          :fields="formFields"
          :field-values
          :selected-field-name
          :selected-annotation
          :default-font-size
          :default-ink-color
          :default-font-weight
          :unsupported-chars
          :flatten-form
          :strip-metadata
          :show-advanced
          :disabled="processing"
          @update:active-tab="inspectorTab = $event"
          @update:flatten-form="flattenForm = $event"
          @update:strip-metadata="stripMetadata = $event"
          @update:show-advanced="showAdvanced = $event"
          @update:default-font-size="defaultFontSize = $event"
          @update:default-ink-color="defaultInkColor = $event"
          @update:default-font-weight="defaultFontWeight = $event"
          @focus-field="focusField"
          @update-field-value="updateFieldValue"
          @quick-add-text="handleQuickAddText"
          @quick-add-mark="handleQuickAddMark"
          @quick-add-date="handleQuickAddDate"
          @update-annotation-text="updateSelectedAnnotationText"
          @update-annotation-font-size="updateSelectedAnnotationFontSize"
          @update-annotation-ink="updateSelectedAnnotationInk"
          @update-annotation-weight="updateSelectedAnnotationWeight"
          @delete-selected-annotation="
            selectedAnnotationId && deleteAnnotation(selectedAnnotationId)
          "
          @place-signature="handlePlaceSignature"
          @error="errorMessage = $event"
        />
      </InspectorPanel>
    </div>

    <!-- Pinned Bottom Action / Export Bar -->
    <ActionExportBar
      :share-file="exportedFile"
      clear-label="Wipe"
      :disabled="processing"
      @clear="wipeAllState"
    >
      <SuiteButton
        variant="primary"
        :disabled="processing || blockedByGuardrail"
        shortcut="⌘S"
        @click="exportPdf"
      >
        {{ exportButtonLabel }}
      </SuiteButton>
    </ActionExportBar>

    <SuiteToast :message="toastMessage" tone="success" @dismiss="toastMessage = ''" />
  </section>
</template>
