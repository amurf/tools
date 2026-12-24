<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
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
import type {
  PdfFlattenMode,
  PdfPageStamp,
  RenderedSignatureAsset,
  SignatureInkColor,
} from '@suite/engine-pdf';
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
  SuiteSwitch,
  SuiteToast,
  useKeyboardShortcuts,
  useToolSession,
  type SegmentedOption,
  type ShortcutDisplayItem,
} from '@suite/ui';
import SignatureCreatorPanel from './SignatureCreatorPanel.vue';
import SignPageCanvas from './SignPageCanvas.vue';
import {
  buildSignedFilename,
  createCenteredStampRect,
  type PlacedStamp,
  type SessionStampAsset,
} from './sign-types.ts';

const NON_PKI_DISCLOSURE =
  'Visual ink signature for everyday forms — not a cryptographic PKI/eIDAS digital certificate signature.';

const tool = getToolById('sign');
const session = useToolSession();

const shortcutsList: readonly ShortcutDisplayItem[] = [
  { keys: '← / →', label: 'Previous / next page' },
  { keys: '⌘/Ctrl + Z', label: 'Undo placement' },
  { keys: '⌘/Ctrl + ⇧ + Z', label: 'Redo placement' },
  { keys: 'Delete', label: 'Remove selected stamp' },
  { keys: '⌘/Ctrl + S', label: 'Export signed PDF' },
  { keys: 'Esc', label: 'Deselect stamp / close menu' },
  { keys: '?', label: 'Toggle shortcuts' },
];

const flattenOptions: readonly SegmentedOption[] = [
  { value: 'signed-pages', label: 'Signed' },
  { value: 'all-pages', label: 'All' },
  { value: 'none', label: 'Vector' },
];

// Active PDF state (in-memory only)
const pdfBytes = shallowRef<Uint8Array | null>(null);
const pdfFileName = ref('');
const pdfByteSize = ref(0);
const pageCount = ref(0);
const currentPageIndex = ref(0);
const existingSignatureCount = ref(0);

// Rendered preview image for current page
const pagePreviewUrl = ref('');
const pagePreviewImage = shallowRef<HTMLImageElement | null>(null);
const pageLoading = ref(false);

// In-session stamp library + placed stamps + undo/redo history
const sessionAssets = ref<SessionStampAsset[]>([]);
const stampImageMap = shallowRef<Map<string, HTMLImageElement>>(new Map());
const placedStamps = ref<PlacedStamp[]>([]);
const selectedStampId = ref<string | null>(null);
const undoStack = ref<PlacedStamp[][]>([]);
const redoStack = ref<PlacedStamp[][]>([]);

// Export & privacy controls
const flattenMode = ref<PdfFlattenMode>('signed-pages');
const stripMetadata = ref(true);
const showAdvanced = ref(false);
const mobileInspectorOpen = ref(false);
const showShortcuts = ref(false);

// Guardrail, processing, export & feedback state
const guardrailWarnings = ref<readonly GuardrailWarning[]>([]);
const guardrailAccepted = ref(false);
const processing = ref(false);
const processingProgress = ref<number | null>(null);
const statusLabel = ref('Working locally…');
const errorMessage = ref('');
const errorCode = ref('SIGN_ERROR');
const showDiagnostics = ref(false);
const toastMessage = ref('');

const exportedUrl = ref('');
const exportedFile = shallowRef<File | null>(null);

let activeAbort: AbortController | null = null;
let cancelRequested = false;
let idSeq = 0;

function beginAbortableOp(): AbortSignal {
  activeAbort?.abort();
  activeAbort = new AbortController();
  return activeAbort.signal;
}

async function loadPdfEngine(): Promise<typeof PdfEngineNs> {
  return import('@suite/engine-pdf');
}

const hasDocument = computed(() => pdfBytes.value !== null && pageCount.value > 0);
const currentPageStamps = computed(() =>
  placedStamps.value.filter((stamp) => stamp.pageIndex === currentPageIndex.value),
);
const selectedStamp = computed(
  () => placedStamps.value.find((stamp) => stamp.id === selectedStampId.value) ?? null,
);
const blockedByGuardrail = computed(
  () => guardrailWarnings.value.length > 0 && !guardrailAccepted.value,
);
const signedPageCount = computed(() => {
  const unique = new Set(placedStamps.value.map((stamp) => stamp.pageIndex));
  return unique.size;
});

const exportButtonLabel = computed(() => {
  if (processing.value) return 'Exporting…';
  if (flattenMode.value === 'none') return 'Export signed PDF';
  return 'Export flattened PDF';
});

const flattenHint = computed(() => {
  if (flattenMode.value === 'signed-pages') {
    return 'Rasterizes only signed pages (180 DPI) so signatures cannot be lifted; unsigned pages stay vector.';
  }
  if (flattenMode.value === 'all-pages') {
    return 'Rasterizes every page into flat images (180 DPI, clamped <= 16 MP on mobile).';
  }
  return 'Keeps all pages vector with embedded signature images and selectable text.';
});

function setFlattenMode(next: string): void {
  if (next === 'signed-pages' || next === 'all-pages' || next === 'none') {
    flattenMode.value = next;
  }
}

function cloneStamps(list: readonly PlacedStamp[]): PlacedStamp[] {
  return list.map((stamp) => ({ ...stamp, rect: { ...stamp.rect } }));
}

function pushHistorySnapshot(snapshot: readonly PlacedStamp[]): void {
  undoStack.value = [...undoStack.value.slice(-39), cloneStamps(snapshot)];
  redoStack.value = [];
}

function undo(): void {
  const prev = undoStack.value[undoStack.value.length - 1];
  if (!prev) return;
  redoStack.value = [...redoStack.value, cloneStamps(placedStamps.value)];
  undoStack.value = undoStack.value.slice(0, -1);
  placedStamps.value = cloneStamps(prev);
  if (
    selectedStampId.value &&
    !placedStamps.value.some((stamp) => stamp.id === selectedStampId.value)
  ) {
    selectedStampId.value = null;
  }
  clearExportArtifact();
}

function redo(): void {
  const next = redoStack.value[redoStack.value.length - 1];
  if (!next) return;
  undoStack.value = [...undoStack.value, cloneStamps(placedStamps.value)];
  redoStack.value = redoStack.value.slice(0, -1);
  placedStamps.value = cloneStamps(next);
  clearExportArtifact();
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
  statusLabel.value = 'Inspecting PDF locally…';

  try {
    const rawBytes = new Uint8Array(await file.arrayBuffer());
    const engine = await loadPdfEngine();
    const inspection = await engine.inspectPdfDocument(rawBytes);

    if (inspection.pageCount <= 0) {
      errorCode.value = 'EMPTY_PDF';
      errorMessage.value = 'This PDF contains no pages to sign.';
      return;
    }

    wipeAllState();

    pdfBytes.value = rawBytes;
    pdfFileName.value = file.name;
    pdfByteSize.value = file.size;
    pageCount.value = inspection.pageCount;
    currentPageIndex.value = 0;
    existingSignatureCount.value = inspection.signatures.signatureCount;

    const evaluation = evaluateGuardrails({
      toolId: 'sign',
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
        'This PDF is password-protected or encrypted. Remove password protection before signing it locally.';
    } else {
      errorCode.value = 'PDF_LOAD_FAILED';
      errorMessage.value =
        'Could not open this PDF. Confirm it is a valid, unencrypted PDF document.';
    }
  } finally {
    processing.value = false;
  }
}

function getPageAspectRatio(): number {
  const img = pagePreviewImage.value;
  if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
    return img.naturalWidth / img.naturalHeight;
  }
  return 0.75;
}

function placeSessionAssetOnCurrentPage(asset: SessionStampAsset): void {
  pushHistorySnapshot(placedStamps.value);
  const rect = createCenteredStampRect(
    asset.aspectRatio,
    getPageAspectRatio(),
    currentPageStamps.value.length,
    asset.kind === 'text' ? 0.24 : 0.3,
  );
  const placed: PlacedStamp = {
    id: `placed-${++idSeq}`,
    assetId: asset.id,
    kind: asset.kind,
    label: asset.label,
    pageIndex: currentPageIndex.value,
    rect,
    aspectRatio: asset.aspectRatio,
    text: asset.kind === 'text' ? asset.text : undefined,
    inkColor: asset.kind === 'text' ? asset.inkColor : undefined,
  };
  placedStamps.value = [...placedStamps.value, placed];
  selectedStampId.value = placed.id;
  clearExportArtifact();
  session.markDirty();
}

async function onCreateImageAsset(payload: {
  readonly source: 'draw' | 'type' | 'upload';
  readonly label: string;
  readonly asset: RenderedSignatureAsset;
}): Promise<void> {
  const blob = new Blob([toExactArrayBuffer(payload.asset.bytes)], { type: 'image/png' });
  const previewUrl = session.urls.create(blob);
  const img = await loadHtmlImage(previewUrl);
  const id = `asset-${++idSeq}`;

  if (img) {
    const nextMap = new Map(stampImageMap.value);
    nextMap.set(id, img);
    stampImageMap.value = nextMap;
  }

  const entry: SessionStampAsset = {
    id,
    kind: 'image',
    label: payload.label,
    source: payload.source,
    bytes: payload.asset.bytes,
    mime: 'image/png',
    previewUrl,
    aspectRatio: payload.asset.aspectRatio,
  };
  sessionAssets.value = [...sessionAssets.value, entry];
  placeSessionAssetOnCurrentPage(entry);
  mobileInspectorOpen.value = false;
  toastMessage.value = `${payload.label} placed on page ${currentPageIndex.value + 1}.`;
}

function onCreateTextAsset(payload: {
  readonly label: string;
  readonly text: string;
  readonly inkColor: SignatureInkColor;
}): void {
  const id = `asset-${++idSeq}`;
  const aspectRatio = Math.max(2.4, Math.min(8, payload.text.length * 0.52));
  const entry: SessionStampAsset = {
    id,
    kind: 'text',
    label: payload.label,
    text: payload.text,
    inkColor: payload.inkColor,
    aspectRatio,
  };
  sessionAssets.value = [...sessionAssets.value, entry];
  placeSessionAssetOnCurrentPage(entry);
  mobileInspectorOpen.value = false;
  toastMessage.value = `Placed "${payload.text}" on page ${currentPageIndex.value + 1}.`;
}

function onPlaceExistingAsset(assetId: string): void {
  const asset = sessionAssets.value.find((entry) => entry.id === assetId);
  if (!asset) return;
  placeSessionAssetOnCurrentPage(asset);
  mobileInspectorOpen.value = false;
}

// Live drag preview without polluting Undo stack until pointerup
let dragBaselineSnapshot: PlacedStamp[] | null = null;

function onPreviewStampRect(payload: {
  readonly stampId: string;
  readonly rect: NormalizedBox;
}): void {
  if (!dragBaselineSnapshot) {
    dragBaselineSnapshot = cloneStamps(placedStamps.value);
  }
  placedStamps.value = placedStamps.value.map((stamp) =>
    stamp.id === payload.stampId ? { ...stamp, rect: payload.rect } : stamp,
  );
}

function onCommitStampRect(payload: {
  readonly stampId: string;
  readonly rect: NormalizedBox;
}): void {
  if (dragBaselineSnapshot) {
    pushHistorySnapshot(dragBaselineSnapshot);
    dragBaselineSnapshot = null;
  } else {
    pushHistorySnapshot(placedStamps.value);
  }
  placedStamps.value = placedStamps.value.map((stamp) =>
    stamp.id === payload.stampId ? { ...stamp, rect: payload.rect } : stamp,
  );
  clearExportArtifact();
  session.markDirty();
}

function deleteStampById(stampId: string): void {
  if (!placedStamps.value.some((stamp) => stamp.id === stampId)) return;
  pushHistorySnapshot(placedStamps.value);
  placedStamps.value = placedStamps.value.filter((stamp) => stamp.id !== stampId);
  if (selectedStampId.value === stampId) {
    selectedStampId.value = null;
  }
  clearExportArtifact();
  session.markDirty();
}

function goToPage(nextIndex: number): void {
  const clamped = Math.max(0, Math.min(pageCount.value - 1, nextIndex));
  if (clamped === currentPageIndex.value) return;
  currentPageIndex.value = clamped;
  selectedStampId.value = null;
}

function triggerBrowserDownload(url: string, filename: string): void {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}

async function exportSignedPdf(): Promise<void> {
  const bytes = pdfBytes.value;
  if (!bytes || processing.value || blockedByGuardrail.value) return;

  errorMessage.value = '';
  cancelRequested = false;
  processing.value = true;
  processingProgress.value = 0;
  statusLabel.value =
    flattenMode.value === 'none' ? 'Stamping PDF locally…' : 'Stamping and flattening PDF locally…';

  const signal = beginAbortableOp();
  try {
    const engine = await loadPdfEngine();
    const assetLookup = new Map(sessionAssets.value.map((asset) => [asset.id, asset]));
    const engineStamps: PdfPageStamp[] = [];

    for (const placed of placedStamps.value) {
      const asset = assetLookup.get(placed.assetId);
      if (!asset) continue;
      if (asset.kind === 'image') {
        engineStamps.push({
          id: placed.id,
          kind: 'image',
          pageIndex: placed.pageIndex,
          rect: placed.rect,
          imageBytes: asset.bytes,
          mime: asset.mime,
        });
      } else {
        engineStamps.push({
          id: placed.id,
          kind: 'text',
          pageIndex: placed.pageIndex,
          rect: placed.rect,
          text: asset.text,
          colorRgb: engine.SIGNATURE_INK_STYLES[asset.inkColor].rgb,
        });
      }
    }

    const device = detectDeviceProfile();
    const outBytes = await engine.applyStampsAndExportPdf(bytes, engineStamps, {
      flattenMode: flattenMode.value,
      stripMetadata: stripMetadata.value,
      isMobile: device.isMobile,
      rasterDpi: 180,
      onProgress: (pct) => {
        processingProgress.value = pct;
      },
      shouldCancel: () => cancelRequested,
      signal,
    });

    if (cancelRequested || signal.aborted) return;

    clearExportArtifact();
    const outName = buildSignedFilename(pdfFileName.value);
    const outBlob = new Blob([toExactArrayBuffer(outBytes)], { type: 'application/pdf' });
    const url = session.urls.create(outBlob);
    exportedUrl.value = url;
    exportedFile.value = new File([outBlob], outName, { type: 'application/pdf' });

    triggerBrowserDownload(url, outName);
    session.markClean();
    toastMessage.value = `Downloaded ${outName} (${formatByteSize(outBytes.byteLength)})`;
  } catch (error: unknown) {
    if (!cancelRequested && !signal.aborted) {
      errorCode.value = 'PDF_EXPORT_FAILED';
      errorMessage.value =
        error instanceof Error && /offline|fetch|import/i.test(error.message)
          ? 'Offline PDF engine asset is uncached. Connect once or warm up tools in About.'
          : 'Could not export signed PDF locally.';
    }
  } finally {
    processing.value = false;
    processingProgress.value = null;
  }
}

function cancelProcessing(): void {
  cancelRequested = true;
  activeAbort?.abort();
  processing.value = false;
  processingProgress.value = null;
  toastMessage.value = 'Export cancelled.';
}

function wipeAllState(): void {
  cancelRequested = true;
  activeAbort?.abort();
  activeAbort = null;
  dragBaselineSnapshot = null;

  clearExportArtifact();
  releasePagePreview();
  session.urls.revokeAll();

  pdfBytes.value = null;
  pdfFileName.value = '';
  pdfByteSize.value = 0;
  pageCount.value = 0;
  currentPageIndex.value = 0;
  existingSignatureCount.value = 0;

  sessionAssets.value = [];
  stampImageMap.value = new Map();
  placedStamps.value = [];
  selectedStampId.value = null;
  undoStack.value = [];
  redoStack.value = [];

  guardrailWarnings.value = [];
  guardrailAccepted.value = false;
  processing.value = false;
  processingProgress.value = null;
  errorMessage.value = '';
  showDiagnostics.value = false;
  mobileInspectorOpen.value = false;
  showShortcuts.value = false;
  session.markClean();
}

watch(currentPageIndex, () => {
  if (hasDocument.value) {
    void renderCurrentPage();
  }
});

session.onCleanup(() => {
  activeAbort?.abort();
  activeAbort = null;
});

onBeforeUnmount(() => {
  wipeAllState();
});

useKeyboardShortcuts(() => [
  {
    id: 'shortcuts',
    keys: '?',
    label: 'Toggle shortcuts popover',
    match: (e) => e.key === '?' && !isPrimaryModifier(e) && !e.altKey,
    handler: () => {
      if (hasDocument.value) {
        showShortcuts.value = !showShortcuts.value;
      }
    },
  },
  {
    id: 'escape',
    keys: 'Esc',
    label: 'Deselect stamp or close overlays',
    allowInInput: true,
    match: (e) => e.key === 'Escape',
    handler: () => {
      if (showShortcuts.value) {
        showShortcuts.value = false;
      } else if (mobileInspectorOpen.value) {
        mobileInspectorOpen.value = false;
      } else if (selectedStampId.value) {
        selectedStampId.value = null;
      }
    },
  },
  {
    id: 'prev-page',
    keys: '←',
    label: 'Previous PDF page',
    match: (e) => e.key === 'ArrowLeft' && !isPrimaryModifier(e) && !e.altKey,
    handler: () => {
      if (hasDocument.value && currentPageIndex.value > 0) {
        goToPage(currentPageIndex.value - 1);
      }
    },
  },
  {
    id: 'next-page',
    keys: '→',
    label: 'Next PDF page',
    match: (e) => e.key === 'ArrowRight' && !isPrimaryModifier(e) && !e.altKey,
    handler: () => {
      if (hasDocument.value && currentPageIndex.value < pageCount.value - 1) {
        goToPage(currentPageIndex.value + 1);
      }
    },
  },
  {
    id: 'delete-stamp',
    keys: 'Delete',
    label: 'Delete selected stamp',
    match: (e) => (e.key === 'Delete' || e.key === 'Backspace') && !isPrimaryModifier(e),
    handler: () => {
      if (selectedStampId.value) {
        deleteStampById(selectedStampId.value);
      }
    },
  },
  {
    id: 'undo-redo',
    keys: '⌘/Ctrl + Z',
    label: 'Undo or redo stamp placement',
    match: (e) => isPrimaryModifier(e) && e.key.toLowerCase() === 'z',
    handler: (e) => {
      if (!hasDocument.value) return;
      if (e.shiftKey) {
        redo();
      } else {
        undo();
      }
    },
  },
  {
    id: 'export',
    keys: '⌘/Ctrl + S',
    label: 'Export signed PDF',
    allowInInput: true,
    match: (e) => isPrimaryModifier(e) && e.key.toLowerCase() === 's',
    handler: () => {
      if (hasDocument.value && !processing.value && !blockedByGuardrail.value) {
        void exportSignedPdf();
      }
    },
  },
]);
</script>

<template>
  <section class="flex flex-1 flex-col gap-4 py-4">
    <!-- Stage 1: Idle Intake -->
    <div
      v-if="!hasDocument"
      class="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center gap-4"
    >
      <header class="text-center">
        <h1 class="text-xl font-medium tracking-tight text-ink">
          {{ tool.name }}
        </h1>
        <p class="mt-1.5 text-sm text-ink-secondary">
          Draw, type, or upload ink signatures and date stamps onto PDFs locally.
        </p>
      </header>

      <FileDropzone
        title="Drop a PDF to sign"
        description="Sign leases, forms, and contracts completely offline with optional page flattening."
        formats="PDF"
        accept="application/pdf,.pdf"
        button-label="Choose PDF"
        :disabled="processing"
        @files="handlePdfFiles"
      />

      <p v-if="processing" role="status" class="text-center text-xs text-ink-muted">
        {{ statusLabel }}
      </p>

      <div
        v-if="errorMessage"
        role="alert"
        class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-danger/40 bg-danger/5 px-3.5 py-2.5 text-xs text-danger"
      >
        <span>{{ errorMessage }}</span>
        <SuiteButton variant="ghost" compact @click="showDiagnostics = !showDiagnostics">
          {{ showDiagnostics ? 'Hide debug info' : 'Debug info' }}
        </SuiteButton>
      </div>

      <DiagnosticsBanner
        v-if="showDiagnostics && errorMessage"
        :input="{
          toolId: 'sign',
          errorCode,
          message: errorMessage,
          fileMime: 'application/pdf',
          fileSizeBytes: pdfByteSize || undefined,
        }"
        variant="error"
        @dismiss="showDiagnostics = false"
      />

      <div class="space-y-1 text-center text-xs text-ink-muted">
        <p>Stays on your device · Zero uploads · Signatures never saved to browser storage</p>
        <p>{{ NON_PKI_DISCLOSURE }}</p>
      </div>
    </div>

    <!-- Stage 2: Active Signing Workbench -->
    <template v-else>
      <header class="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          <h1 class="text-sm font-medium text-ink">
            {{ tool.name }}
          </h1>
          <span class="hidden h-3.5 w-px bg-border sm:inline-block" aria-hidden="true" />
          <p class="truncate font-mono text-xs tabular-nums text-ink-secondary">
            {{ pdfFileName }} · Page {{ currentPageIndex + 1 }}/{{ pageCount }} ·
            {{ placedStamps.length }} stamp{{ placedStamps.length === 1 ? '' : 's' }}
          </p>
        </div>

        <div class="flex items-center gap-1.5">
          <SuiteButton
            variant="ghost"
            compact
            shortcut="⌘Z"
            :disabled="undoStack.length === 0"
            @click="undo"
          >
            Undo
          </SuiteButton>
          <SuiteButton
            variant="ghost"
            compact
            shortcut="⇧⌘Z"
            :disabled="redoStack.length === 0"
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

      <!-- Honest non-PKI disclosure -->
      <p class="text-xs text-ink-muted">
        {{ NON_PKI_DISCLOSURE }}
      </p>

      <!-- Existing digital certificate signature warning -->
      <div
        v-if="existingSignatureCount > 0"
        role="alert"
        class="rounded-lg border border-warning/40 bg-warning/10 px-3.5 py-2.5 text-xs text-warning"
      >
        This PDF contains an existing digital certificate signature — saving a visual signature will
        invalidate it.
      </div>

      <!-- Guardrails & processing strip -->
      <ProcessingGuardrailStrip
        :active="processing"
        :status-label
        :progress="processingProgress"
        :warnings="guardrailWarnings"
        :override-accepted="guardrailAccepted"
        @cancel="cancelProcessing"
        @override="guardrailAccepted = true"
      />

      <!-- Inline error banner -->
      <div
        v-if="errorMessage"
        role="alert"
        class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-danger/40 bg-danger/5 px-3.5 py-2.5 text-xs text-danger"
      >
        <span>{{ errorMessage }}</span>
        <SuiteButton variant="ghost" compact @click="showDiagnostics = !showDiagnostics">
          {{ showDiagnostics ? 'Hide debug info' : 'Debug info' }}
        </SuiteButton>
      </div>

      <DiagnosticsBanner
        v-if="showDiagnostics && errorMessage"
        :input="{
          toolId: 'sign',
          errorCode,
          message: errorMessage,
          fileMime: 'application/pdf',
          fileSizeBytes: pdfByteSize,
        }"
        variant="error"
        @dismiss="showDiagnostics = false"
      />

      <!-- Main Stage + Desktop Collapsible Inspector -->
      <div class="flex flex-1 flex-col gap-4 md:flex-row md:items-start">
        <div class="flex min-w-0 flex-1 flex-col gap-3">
          <!-- Page stepper & selected stamp quick control -->
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-1.5">
              <SuiteButton
                variant="outline"
                compact
                :disabled="currentPageIndex <= 0"
                @click="goToPage(currentPageIndex - 1)"
              >
                Prev page
              </SuiteButton>
              <span class="px-1.5 font-mono text-xs tabular-nums text-ink-secondary">
                Page {{ currentPageIndex + 1 }} of {{ pageCount }}
              </span>
              <SuiteButton
                variant="outline"
                compact
                :disabled="currentPageIndex >= pageCount - 1"
                @click="goToPage(currentPageIndex + 1)"
              >
                Next page
              </SuiteButton>
            </div>

            <SuiteButton
              v-if="selectedStamp"
              variant="destructive"
              compact
              @click="deleteStampById(selectedStamp.id)"
            >
              Remove selected
            </SuiteButton>
          </div>

          <SignPageCanvas
            :page-image="pagePreviewImage"
            :page-number="currentPageIndex + 1"
            :page-stamps="currentPageStamps"
            :selected-stamp-id
            :stamp-images="stampImageMap"
            :loading="pageLoading"
            @select="selectedStampId = $event"
            @preview-rect="onPreviewStampRect"
            @commit-rect="onCommitStampRect"
            @delete-stamp="deleteStampById"
          />
        </div>

        <InspectorPanel
          title="Sign & Export"
          collapsible
          :mobile-open="mobileInspectorOpen"
          @update:mobile-open="mobileInspectorOpen = $event"
        >
          <SignatureCreatorPanel
            :assets="sessionAssets"
            :disabled="processing"
            @create-image-asset="onCreateImageAsset"
            @create-text-asset="onCreateTextAsset"
            @place-asset="onPlaceExistingAsset"
            @error="errorMessage = $event"
          />

          <!-- Export & Flatten controls -->
          <div class="space-y-2.5 py-3">
            <div class="space-y-1.5">
              <p class="text-[11px] font-medium text-ink-muted">Flatten pages</p>
              <SegmentedControl
                :model-value="flattenMode"
                :options="flattenOptions"
                label="Flatten pages mode"
                compact
                @update:model-value="setFlattenMode"
              />
              <p class="text-[11px] leading-relaxed text-ink-muted">
                {{ flattenHint }}
              </p>
            </div>

            <div class="border-t border-border pt-2.5">
              <button
                type="button"
                class="suite-touch-target flex w-full items-center justify-between text-xs font-medium text-ink-secondary hover:text-ink cursor-pointer"
                :aria-expanded="showAdvanced"
                @click="showAdvanced = !showAdvanced"
              >
                <span>Advanced ({{ stripMetadata ? 'Metadata stripped' : 'Keep metadata' }})</span>
                <span aria-hidden="true">{{ showAdvanced ? '▾' : '▸' }}</span>
              </button>

              <div v-if="showAdvanced" class="mt-2">
                <SuiteSwitch
                  v-model="stripMetadata"
                  label="Strip PDF metadata"
                  description="Clear Info dictionary and XMP metadata on export."
                />
              </div>
            </div>
          </div>
        </InspectorPanel>
      </div>

      <!-- Sticky Bottom Action Bar -->
      <div
        class="sticky bottom-0 -mx-4 border-t border-border bg-surface/95 px-4 py-3 backdrop-blur-xs md:static md:mx-0 md:rounded-lg md:border md:bg-surface"
      >
        <ActionExportBar
          :share-file="exportedFile"
          clear-label="Wipe"
          :disabled="processing"
          @clear="wipeAllState"
        >
          <SuiteButton
            variant="primary"
            shortcut="⌘S"
            :disabled="processing || blockedByGuardrail"
            @click="exportSignedPdf"
          >
            {{ exportButtonLabel }}
          </SuiteButton>
          <span v-if="signedPageCount > 0" class="font-mono text-xs tabular-nums text-ink-muted">
            {{ signedPageCount }} signed page{{ signedPageCount === 1 ? '' : 's' }}
          </span>
        </ActionExportBar>
      </div>
    </template>

    <SuiteToast :message="toastMessage" tone="success" @dismiss="toastMessage = ''" />
  </section>
</template>
