<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, useId, watch } from 'vue';
import {
  detectDeviceProfile,
  evaluateGuardrails,
  formatByteSize,
  getToolById,
  rotateClockwise90,
  type GuardrailWarning,
  type QuarterTurnDegrees,
} from '@suite/core';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  isPrimaryModifier,
  ProcessingGuardrailStrip,
  SegmentedControl,
  ShortcutsPopover,
  StagePreviewFrame,
  SuiteButton,
  SuiteToast,
  useKeyboardShortcuts,
  useToolSession,
  type SegmentedOption,
  type ShortcutDisplayItem,
} from '@suite/ui';
import {
  DEFAULT_SCAN_QUAD,
  rotateQuadClockwise90,
  suggestDocumentQuad,
  type QuadCorners,
  type ScanExportFormat,
  type ScanFilterMode,
  type ScanPagePreset,
  type ScanPdfPageSize,
} from './homography.ts';
import {
  createScanWorkerRunner,
  decodePhotoFile,
  encodeRgbaToCleanImage,
  exportScannedImages,
  exportScannedPdf,
  rotateRgbaClockwise90,
  ScanEngineError,
  type ExportableScanPage,
  type ScanEngineErrorCode,
} from './scan-engine.ts';
import ScanInspector from './ScanInspector.vue';
import ScanPageStrip, { type ScanStripPageItem } from './ScanPageStrip.vue';
import ScanQuadCanvas from './ScanQuadCanvas.vue';

interface ScanSessionPage {
  readonly id: string;
  srcRgba: Uint8ClampedArray;
  srcWidth: number;
  srcHeight: number;
  sourceUrl: string;
  thumbnailUrl: string;
  quad: QuadCorners;
  rotation: QuarterTurnDegrees;
  readonly fileBytes: number;
  readonly mime: string;
}

const tool = getToolById('scan');
const session = useToolSession();
const stageCameraInputId = useId();
const stageCameraInputRef = ref<HTMLInputElement | null>(null);
const quadCanvasRef = ref<InstanceType<typeof ScanQuadCanvas> | null>(null);
const downloadAnchorRef = shallowRef<HTMLAnchorElement | null>(null);

const shortcutsList: readonly ShortcutDisplayItem[] = [
  { keys: 'R', label: 'Rotate active page 90°' },
  { keys: 'Space', label: 'Preview / hold-to-compare' },
  { keys: '← / →', label: 'Previous / next page' },
  { keys: '⌘/Ctrl + S', label: 'Export scan' },
  { keys: 'Esc', label: 'Cancel / reset handle / close' },
  { keys: '?', label: 'Toggle shortcuts' },
];

const viewModeOptions: readonly SegmentedOption[] = [
  { value: 'corners', label: 'Corners' },
  { value: 'preview', label: 'Preview' },
];

const FILTER_LABELS: Readonly<Record<ScanFilterMode, string>> = {
  bw: 'Document B&W',
  grayscale: 'Clean Grayscale',
  color: 'Enhanced Color',
  original: 'Original',
};

const pages = ref<ScanSessionPage[]>([]);
const activePageId = ref('');
const viewMode = ref<'corners' | 'preview'>('corners');

// Scan & export settings
const filterMode = ref<ScanFilterMode>('bw');
const pagePreset = ref<ScanPagePreset>('auto');
const exportFormat = ref<ScanExportFormat>('pdf');
const pdfPageSize = ref<ScanPdfPageSize>('a4');
const contrast = ref(50);
const jpegQuality = ref(86);

// Preview state
const previewUrl = ref('');
const previewDimensions = ref('');

// Export & UI state
const mobileInspectorOpen = ref(false);
const showShortcuts = ref(false);
const processing = ref(false);
const processingProgress = ref<number | null>(null);
const statusLabel = ref('Processing locally…');

const exportedUrl = ref('');
const exportedName = ref('');
const exportedFile = shallowRef<File | null>(null);

const guardrailWarnings = ref<readonly GuardrailWarning[]>([]);
const guardrailAccepted = ref(false);
const errorMessage = ref('');
const errorCode = ref<ScanEngineErrorCode | ''>('');
const showDiagnostics = ref(false);
const toastMessage = ref('');

let nextPageSeq = 1;
let cancelExportFlag = false;
let previewRequestSeq = 0;
let previewDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let workerRunner = createScanWorkerRunner();

const activeIndex = computed(() => pages.value.findIndex((p) => p.id === activePageId.value));
const activePage = computed<ScanSessionPage | null>(() => {
  if (pages.value.length === 0) return null;
  return pages.value[activeIndex.value] ?? pages.value[0] ?? null;
});

const totalInputBytes = computed(() => pages.value.reduce((acc, p) => acc + p.fileBytes, 0));

const stripItems = computed<readonly ScanStripPageItem[]>(() =>
  pages.value.map((p) => ({
    id: p.id,
    thumbnailUrl: p.thumbnailUrl,
    rotation: p.rotation,
  })),
);

const headerSummary = computed(() => {
  const count = pages.value.length;
  const pageText = `${count} ${count === 1 ? 'page' : 'pages'}`;
  const filterText = FILTER_LABELS[filterMode.value];
  const sizeText = formatByteSize(totalInputBytes.value);
  return previewDimensions.value && viewMode.value === 'preview'
    ? `${pageText} · ${filterText} · ${previewDimensions.value}`
    : `${pageText} · ${filterText} · ${sizeText}`;
});

const exportButtonLabel = computed(() => {
  const count = pages.value.length;
  if (exportFormat.value === 'pdf') {
    return `Export PDF (${count})`;
  }
  if (count > 1) {
    return `Export ZIP (${count})`;
  }
  return exportFormat.value === 'png' ? 'Export PNG' : 'Export JPEG';
});

const needsGuardrailOverride = computed(
  () => guardrailWarnings.value.length > 0 && !guardrailAccepted.value,
);

const primaryFileMime = computed(() => activePage.value?.mime ?? 'image/jpeg');

function refreshGuardrails(): void {
  const device = detectDeviceProfile();
  const evaluation = evaluateGuardrails({
    toolId: 'scan',
    device,
    pageCount: pages.value.length,
    totalBytes: totalInputBytes.value,
  });
  guardrailWarnings.value = evaluation.softWarnings;
  if (!evaluation.hasSoftWarning) {
    guardrailAccepted.value = false;
  }
}

function clearExportArtifact(): void {
  if (exportedUrl.value) {
    session.urls.revoke(exportedUrl.value);
    exportedUrl.value = '';
  }
  exportedName.value = '';
  exportedFile.value = null;
}

function clearPreviewArtifact(): void {
  if (previewUrl.value) {
    session.urls.revoke(previewUrl.value);
    previewUrl.value = '';
  }
  previewDimensions.value = '';
}

function cancelPendingWork(): void {
  if (previewDebounceTimer !== null) {
    clearTimeout(previewDebounceTimer);
    previewDebounceTimer = null;
  }
  previewRequestSeq += 1;
  cancelExportFlag = true;
  workerRunner.cancel();
}

function reportError(code: ScanEngineErrorCode, message: string): void {
  errorCode.value = code;
  errorMessage.value = message;
  showDiagnostics.value = true;
}

function clearError(): void {
  errorCode.value = '';
  errorMessage.value = '';
  showDiagnostics.value = false;
}

async function handleIncomingFiles(files: File[]): Promise<void> {
  if (files.length === 0) return;
  clearError();
  const imageFiles = files.filter((file) => !file.type || file.type.startsWith('image/'));
  if (imageFiles.length === 0) {
    reportError('DECODE_FAILED', 'Select JPEG, PNG, or WebP document photos.');
    return;
  }

  processing.value = true;
  processingProgress.value = 0;
  statusLabel.value =
    imageFiles.length === 1 ? 'Loading photo locally…' : `Loading ${imageFiles.length} photos…`;

  const device = detectDeviceProfile();
  let addedCount = 0;

  try {
    for (let i = 0; i < imageFiles.length; i += 1) {
      const file = imageFiles[i];
      if (!file) continue;
      const decoded = await decodePhotoFile(file, device);
      const displayEncoded = await encodeRgbaToCleanImage(
        decoded.rgba,
        decoded.width,
        decoded.height,
        'jpeg',
        86,
      );
      const sourceUrl = session.urls.create(displayEncoded.blob);
      const quad = suggestDocumentQuad(decoded.rgba, decoded.width, decoded.height);
      const id = `scan-page-${nextPageSeq}`;
      nextPageSeq += 1;

      pages.value.push({
        id,
        srcRgba: decoded.rgba,
        srcWidth: decoded.width,
        srcHeight: decoded.height,
        sourceUrl,
        thumbnailUrl: sourceUrl,
        quad,
        rotation: 0,
        fileBytes: file.size,
        mime: file.type || 'image/jpeg',
      });

      if (!activePageId.value) {
        activePageId.value = id;
      }
      addedCount += 1;
      processingProgress.value = Math.round(((i + 1) / imageFiles.length) * 100);
    }

    if (addedCount > 0) {
      session.markDirty();
      clearExportArtifact();
      refreshGuardrails();
      if (viewMode.value === 'preview') {
        schedulePreviewRender();
      }
    }
  } catch (error: unknown) {
    const code = error instanceof ScanEngineError ? error.code : 'DECODE_FAILED';
    const message = error instanceof Error ? error.message : 'Could not decode this photo.';
    reportError(code, message);
  } finally {
    processing.value = false;
    processingProgress.value = null;
  }
}

function onStageCameraInput(event: Event): void {
  const target = event.target;
  if (!(target instanceof HTMLInputElement) || !target.files || target.files.length === 0) {
    return;
  }
  void handleIncomingFiles(Array.from(target.files));
  target.value = '';
}

function selectPage(id: string): void {
  if (activePageId.value === id) return;
  activePageId.value = id;
  clearPreviewArtifact();
  if (viewMode.value === 'preview') {
    schedulePreviewRender();
  }
}

function selectAdjacentPage(delta: -1 | 1): void {
  if (pages.value.length <= 1) return;
  const idx = activeIndex.value;
  if (idx < 0) return;
  const nextIdx = Math.max(0, Math.min(pages.value.length - 1, idx + delta));
  const target = pages.value[nextIdx];
  if (target) {
    selectPage(target.id);
  }
}

function movePage(id: string, direction: -1 | 1): void {
  const idx = pages.value.findIndex((p) => p.id === id);
  if (idx < 0) return;
  const targetIdx = idx + direction;
  if (targetIdx < 0 || targetIdx >= pages.value.length) return;
  const next = [...pages.value];
  const [moved] = next.splice(idx, 1);
  if (!moved) return;
  next.splice(targetIdx, 0, moved);
  pages.value = next;
  session.markDirty();
  clearExportArtifact();
}

async function rotatePageById(id: string): Promise<void> {
  const page = pages.value.find((p) => p.id === id);
  if (!page || processing.value) return;
  clearError();

  try {
    const rotated = rotateRgbaClockwise90(page.srcRgba, page.srcWidth, page.srcHeight);
    const encoded = await encodeRgbaToCleanImage(
      rotated.rgba,
      rotated.width,
      rotated.height,
      'jpeg',
      86,
    );
    const nextUrl = session.urls.create(encoded.blob);
    const oldUrl = page.sourceUrl;

    page.srcRgba = rotated.rgba;
    page.srcWidth = rotated.width;
    page.srcHeight = rotated.height;
    page.quad = rotateQuadClockwise90(page.quad);
    page.rotation = rotateClockwise90(page.rotation);
    page.sourceUrl = nextUrl;
    page.thumbnailUrl = nextUrl;
    session.urls.revoke(oldUrl);

    session.markDirty();
    clearExportArtifact();
    if (page.id === activePageId.value && viewMode.value === 'preview') {
      schedulePreviewRender();
    }
  } catch (error: unknown) {
    reportError(
      'PROCESS_FAILED',
      error instanceof Error ? error.message : 'Could not rotate page.',
    );
  }
}

function removePage(id: string): void {
  const idx = pages.value.findIndex((p) => p.id === id);
  if (idx < 0) return;
  const target = pages.value[idx];
  if (target) {
    session.urls.revoke(target.sourceUrl);
  }
  const next = pages.value.filter((p) => p.id !== id);
  pages.value = next;
  clearExportArtifact();

  if (next.length === 0) {
    activePageId.value = '';
    clearPreviewArtifact();
    viewMode.value = 'corners';
    session.markClean();
  } else if (activePageId.value === id) {
    const fallback = next[Math.min(idx, next.length - 1)];
    activePageId.value = fallback?.id ?? '';
    clearPreviewArtifact();
    if (viewMode.value === 'preview') {
      schedulePreviewRender();
    }
  }
  refreshGuardrails();
}

function updateActiveQuad(nextQuad: QuadCorners): void {
  const page = activePage.value;
  if (!page) return;
  page.quad = nextQuad;
  session.markDirty();
  clearExportArtifact();
}

function autoDetectActiveCorners(): void {
  const page = activePage.value;
  if (!page) return;
  page.quad = suggestDocumentQuad(page.srcRgba, page.srcWidth, page.srcHeight);
  session.markDirty();
  clearExportArtifact();
  toastMessage.value = 'Suggested document corners';
  if (viewMode.value === 'preview') {
    schedulePreviewRender();
  }
}

function resetActiveCorners(): void {
  const page = activePage.value;
  if (!page) return;
  page.quad = DEFAULT_SCAN_QUAD;
  session.markDirty();
  clearExportArtifact();
  if (viewMode.value === 'preview') {
    schedulePreviewRender();
  }
}

function onViewModeChange(next: string): void {
  if (next !== 'corners' && next !== 'preview') return;
  viewMode.value = next;
  if (next === 'preview') {
    schedulePreviewRender(0);
  }
}

function schedulePreviewRender(delayMs = 110): void {
  if (previewDebounceTimer !== null) {
    clearTimeout(previewDebounceTimer);
    previewDebounceTimer = null;
  }
  if (!activePage.value) return;

  previewDebounceTimer = setTimeout(() => {
    previewDebounceTimer = null;
    void renderActivePreview();
  }, delayMs);
}

async function renderActivePreview(): Promise<void> {
  const page = activePage.value;
  if (!page) return;

  const seq = previewRequestSeq + 1;
  previewRequestSeq = seq;
  if (workerRunner.isRunning()) {
    workerRunner.cancel();
  }

  processing.value = true;
  processingProgress.value = 15;
  statusLabel.value = 'Dewarping & cleaning preview…';
  clearError();

  const device = detectDeviceProfile();
  try {
    const result = await workerRunner.process(
      {
        srcRgba: page.srcRgba,
        srcWidth: page.srcWidth,
        srcHeight: page.srcHeight,
        quadNorm: page.quad,
        preset: pagePreset.value,
        filterMode: filterMode.value,
        contrast: contrast.value,
        isMobile: device.isMobile,
        maxLongEdge: 1200,
      },
      {
        onProgress: (p) => {
          if (seq === previewRequestSeq) {
            processingProgress.value = p;
          }
        },
      },
    );

    if (seq !== previewRequestSeq) return;

    const encoded = await encodeRgbaToCleanImage(
      result.rgba,
      result.width,
      result.height,
      'jpeg',
      88,
    );
    if (seq !== previewRequestSeq) return;

    const nextUrl = session.urls.create(encoded.blob);
    const prevUrl = previewUrl.value;
    previewUrl.value = nextUrl;
    previewDimensions.value = `${result.width}×${result.height} px`;
    if (prevUrl) {
      session.urls.revoke(prevUrl);
    }
  } catch (error: unknown) {
    if (error instanceof ScanEngineError && error.code === 'CANCELLED') {
      return;
    }
    if (seq !== previewRequestSeq) return;
    const code = error instanceof ScanEngineError ? error.code : 'PROCESS_FAILED';
    reportError(code, error instanceof Error ? error.message : 'Preview render failed.');
  } finally {
    if (seq === previewRequestSeq) {
      processing.value = false;
      processingProgress.value = null;
    }
  }
}

async function runExport(): Promise<void> {
  if (pages.value.length === 0 || processing.value || needsGuardrailOverride.value) return;

  clearError();
  cancelPendingWork();
  cancelExportFlag = false;

  processing.value = true;
  processingProgress.value = 0;
  statusLabel.value =
    exportFormat.value === 'pdf'
      ? `Dewarping & building PDF (${pages.value.length} ${pages.value.length === 1 ? 'page' : 'pages'})…`
      : `Dewarping & encoding ${exportFormat.value.toUpperCase()}…`;

  const device = detectDeviceProfile();
  const totalPages = pages.value.length;
  const processedPages: ExportableScanPage[] = [];
  const encodeFormat: 'jpeg' | 'png' = exportFormat.value === 'png' ? 'png' : 'jpeg';

  try {
    for (let i = 0; i < totalPages; i += 1) {
      if (cancelExportFlag) {
        throw new ScanEngineError('CANCELLED', 'Export cancelled by user.');
      }
      const page = pages.value[i];
      if (!page) continue;

      statusLabel.value = `Scanning page ${i + 1} of ${totalPages}…`;
      const dewarped = await workerRunner.process(
        {
          srcRgba: page.srcRgba,
          srcWidth: page.srcWidth,
          srcHeight: page.srcHeight,
          quadNorm: page.quad,
          preset: pagePreset.value,
          filterMode: filterMode.value,
          contrast: contrast.value,
          isMobile: device.isMobile,
        },
        {
          onProgress: (p) => {
            const pageWeight = 80 / totalPages;
            processingProgress.value = Math.round(i * pageWeight + (p / 100) * pageWeight);
          },
        },
      );

      if (cancelExportFlag) {
        throw new ScanEngineError('CANCELLED', 'Export cancelled by user.');
      }

      const encoded = await encodeRgbaToCleanImage(
        dewarped.rgba,
        dewarped.width,
        dewarped.height,
        encodeFormat,
        jpegQuality.value,
      );

      processedPages.push({
        bytes: encoded.bytes,
        mime: encodeFormat === 'png' ? 'image/png' : 'image/jpeg',
        width: dewarped.width,
        height: dewarped.height,
      });
    }

    statusLabel.value =
      exportFormat.value === 'pdf' ? 'Assembling metadata-free PDF…' : 'Preparing download…';

    const result =
      exportFormat.value === 'pdf'
        ? await exportScannedPdf(processedPages, {
            pageSize: pdfPageSize.value,
            shouldCancel: () => cancelExportFlag,
            onProgress: (p) => {
              processingProgress.value = Math.round(80 + p * 0.2);
            },
          })
        : await exportScannedImages(processedPages, {
            format: encodeFormat,
            shouldCancel: () => cancelExportFlag,
            onProgress: (p) => {
              processingProgress.value = Math.round(80 + p * 0.2);
            },
          });

    clearExportArtifact();
    exportedUrl.value = session.urls.create(result.blob);
    exportedName.value = result.filename;
    exportedFile.value = new File([result.blob], result.filename, { type: result.mime });
    session.markClean();

    await nextTick();
    downloadAnchorRef.value?.click();
    toastMessage.value = `Exported ${result.filename} (${formatByteSize(result.bytes.byteLength)})`;
  } catch (error: unknown) {
    if (error instanceof ScanEngineError && error.code === 'CANCELLED') {
      toastMessage.value = 'Export cancelled';
      return;
    }
    const code = error instanceof ScanEngineError ? error.code : 'EXPORT_FAILED';
    reportError(code, error instanceof Error ? error.message : 'Scan export failed.');
  } finally {
    processing.value = false;
    processingProgress.value = null;
  }
}

function resetWorkbench(): void {
  cancelPendingWork();
  workerRunner.dispose();
  workerRunner = createScanWorkerRunner();
  pages.value = [];
  activePageId.value = '';
  viewMode.value = 'corners';
  previewUrl.value = '';
  previewDimensions.value = '';
  exportedUrl.value = '';
  exportedName.value = '';
  exportedFile.value = null;
  guardrailWarnings.value = [];
  guardrailAccepted.value = false;
  clearError();
  session.cleanup();
  toastMessage.value = 'Session cleared';
}

watch([filterMode, pagePreset, contrast], () => {
  clearExportArtifact();
  if (pages.value.length > 0 && viewMode.value === 'preview') {
    schedulePreviewRender();
  }
});

watch([exportFormat, pdfPageSize, jpegQuality], () => {
  clearExportArtifact();
});

useKeyboardShortcuts(() => [
  {
    id: 'scan-shortcuts',
    keys: '?',
    label: 'Toggle shortcuts',
    match: (e) => e.key === '?' && !e.metaKey && !e.ctrlKey && !e.altKey,
    handler: () => {
      showShortcuts.value = !showShortcuts.value;
    },
  },
  {
    id: 'scan-escape',
    keys: 'Esc',
    label: 'Cancel / reset handle / close',
    match: (e) => e.key === 'Escape',
    handler: () => {
      if (showShortcuts.value) {
        showShortcuts.value = false;
        return;
      }
      if (mobileInspectorOpen.value) {
        mobileInspectorOpen.value = false;
        return;
      }
      if (processing.value) {
        cancelPendingWork();
        processing.value = false;
        processingProgress.value = null;
        return;
      }
      quadCanvasRef.value?.cancelActiveDrag();
      if (viewMode.value === 'preview') {
        viewMode.value = 'corners';
      }
    },
  },
  {
    id: 'scan-rotate',
    keys: 'R',
    label: 'Rotate active page 90°',
    match: (e) =>
      e.key.toLowerCase() === 'r' &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      pages.value.length > 0,
    handler: () => {
      if (activePage.value) {
        void rotatePageById(activePage.value.id);
      }
    },
  },
  {
    id: 'scan-preview-space',
    keys: 'Space',
    label: 'Preview / hold-to-compare',
    match: (e) =>
      e.code === 'Space' &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      pages.value.length > 0 &&
      viewMode.value === 'corners',
    handler: () => {
      onViewModeChange('preview');
    },
  },
  {
    id: 'scan-prev-page',
    keys: '←',
    label: 'Previous page',
    match: (e) => e.key === 'ArrowLeft' && pages.value.length > 1,
    handler: () => selectAdjacentPage(-1),
  },
  {
    id: 'scan-next-page',
    keys: '→',
    label: 'Next page',
    match: (e) => e.key === 'ArrowRight' && pages.value.length > 1,
    handler: () => selectAdjacentPage(1),
  },
  {
    id: 'scan-export',
    keys: '⌘/Ctrl + S',
    label: 'Export scan',
    match: (e) => isPrimaryModifier(e) && e.key.toLowerCase() === 's' && pages.value.length > 0,
    handler: () => {
      void runExport();
    },
  },
]);

session.onCleanup(() => {
  cancelPendingWork();
  workerRunner.dispose();
});

onBeforeUnmount(() => {
  cancelPendingWork();
  workerRunner.dispose();
});
</script>

<template>
  <section class="flex w-full flex-1 flex-col">
    <!-- Stage 1: Idle Intake -->
    <div
      v-if="pages.length === 0"
      class="mx-auto flex w-full max-w-lg flex-1 flex-col items-center justify-center py-6"
    >
      <header class="mb-6 text-center">
        <h1 class="text-lg font-medium tracking-tight text-ink">
          {{ tool.name }}
        </h1>
        <p class="mt-1 text-xs leading-relaxed text-ink-secondary">
          Dewarp paper documents and receipts, remove shadows, and export clean multi-page PDFs.
        </p>
      </header>

      <FileDropzone
        title="Drop document or receipt photos"
        description="Paste, pick from gallery, or add multiple pages for one PDF."
        formats="JPEG · PNG · WebP"
        accept="image/jpeg,image/png,image/webp"
        multiple
        enable-paste
        :disabled="processing"
        button-label="Choose photos"
        @files="handleIncomingFiles"
      />

      <!-- Direct mobile camera trigger (zero getUserMedia friction) -->
      <div class="mt-4 flex items-center justify-center">
        <label :for="stageCameraInputId" class="sr-only">Scan with camera</label>
        <input
          :id="stageCameraInputId"
          ref="stageCameraInputRef"
          type="file"
          accept="image/*"
          capture="environment"
          :disabled="processing"
          class="sr-only"
          @change="onStageCameraInput"
        />
        <SuiteButton variant="outline" :disabled="processing" @click="stageCameraInputRef?.click()">
          Scan with camera
        </SuiteButton>
      </div>

      <div v-if="processing || errorMessage" class="mt-4 w-full space-y-3">
        <ProcessingGuardrailStrip
          :active="processing"
          :status-label
          :progress="processingProgress"
          @cancel="cancelPendingWork"
        />

        <DiagnosticsBanner
          v-if="showDiagnostics && errorMessage"
          variant="error"
          heading="Could not load photo"
          :description="errorMessage"
          :input="{
            toolId: 'scan',
            errorCode: errorCode || 'DECODE_FAILED',
            message: errorMessage,
            fileMime: primaryFileMime,
          }"
          @dismiss="clearError"
        />
      </div>
    </div>

    <!-- Stage 2: Active Perspective & Scan Cleanup Workbench -->
    <div v-else class="flex flex-1 flex-col gap-3">
      <!-- Slim 1-row header -->
      <header
        class="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5"
      >
        <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          <h1 class="text-sm font-medium tracking-tight text-ink">
            {{ tool.name }}
          </h1>
          <span class="hidden h-3.5 w-px bg-border sm:inline-block" aria-hidden="true" />
          <p class="font-mono text-xs tabular-nums text-ink-muted">
            {{ headerSummary }}
          </p>
        </div>

        <div class="flex items-center gap-1.5">
          <div class="w-36">
            <SegmentedControl
              :model-value="viewMode"
              :options="viewModeOptions"
              label="Workbench view"
              compact
              @update:model-value="onViewModeChange"
            />
          </div>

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

      <ProcessingGuardrailStrip
        :active="processing"
        :status-label
        :progress="processingProgress"
        :warnings="guardrailWarnings"
        :override-accepted="guardrailAccepted"
        @cancel="cancelPendingWork"
        @override="guardrailAccepted = true"
      />

      <DiagnosticsBanner
        v-if="showDiagnostics && errorMessage"
        variant="error"
        heading="Scan processing issue"
        :description="errorMessage"
        :input="{
          toolId: 'scan',
          errorCode: errorCode || 'PROCESS_FAILED',
          message: errorMessage,
          fileMime: primaryFileMime,
          fileSizeBytes: totalInputBytes,
        }"
        @dismiss="clearError"
      />

      <!-- Main desktop flex stage + collapsible right inspector -->
      <div class="flex flex-1 flex-col gap-3 md:flex-row">
        <div class="flex min-w-0 flex-1 flex-col gap-3">
          <!-- Stage canvas: Corners quad editor OR live Before/After Preview -->
          <template v-if="activePage && viewMode === 'corners'">
            <ScanQuadCanvas
              ref="quadCanvasRef"
              :image-url="activePage.sourceUrl"
              :quad="activePage.quad"
              :page-number="activeIndex + 1"
              :disabled="processing"
              @update:quad="updateActiveQuad"
            />

            <div class="flex flex-wrap items-center gap-1.5">
              <SuiteButton
                variant="outline"
                compact
                :disabled="processing"
                @click="autoDetectActiveCorners"
              >
                Auto-detect corners
              </SuiteButton>
              <SuiteButton
                variant="outline"
                compact
                :disabled="processing"
                @click="resetActiveCorners"
              >
                Reset corners
              </SuiteButton>
              <SuiteButton
                variant="outline"
                compact
                shortcut="R"
                :disabled="processing"
                @click="activePage && rotatePageById(activePage.id)"
              >
                Rotate 90°
              </SuiteButton>
            </div>
          </template>

          <StagePreviewFrame
            v-else-if="activePage"
            :original-url="activePage.sourceUrl"
            :processed-url="previewUrl"
            original-label="Original"
            processed-label="Scanned"
            :alt="`Before and after scan preview for page ${activeIndex + 1}`"
          />

          <!-- Multi-page session strip -->
          <ScanPageStrip
            :pages="stripItems"
            :active-page-id
            :disabled="processing"
            @select="selectPage"
            @add-files="handleIncomingFiles"
            @move="movePage"
            @rotate="rotatePageById"
            @remove="removePage"
          />
        </div>

        <ScanInspector
          :mobile-open="mobileInspectorOpen"
          :filter-mode
          :page-preset
          :export-format
          :pdf-page-size
          :contrast
          :jpeg-quality
          :disabled="processing"
          @update:mobile-open="mobileInspectorOpen = $event"
          @update:filter-mode="filterMode = $event"
          @update:page-preset="pagePreset = $event"
          @update:export-format="exportFormat = $event"
          @update:pdf-page-size="pdfPageSize = $event"
          @update:contrast="contrast = $event"
          @update:jpeg-quality="jpegQuality = $event"
        />
      </div>

      <!-- Pinned bottom action bar (1-click export + single ghost Reset) -->
      <div
        class="sticky bottom-0 z-10 -mx-4 border-t border-border bg-surface px-4 py-2.5 md:static md:mx-0 md:rounded-lg md:border md:px-3"
      >
        <a
          v-if="exportedUrl && exportedName"
          ref="downloadAnchorRef"
          :href="exportedUrl"
          :download="exportedName"
          class="sr-only"
          aria-hidden="true"
          tabindex="-1"
        >
          Download {{ exportedName }}
        </a>

        <ActionExportBar
          :share-file="exportedFile"
          clear-label="Reset"
          :disabled="processing"
          @clear="resetWorkbench"
        >
          <SuiteButton
            variant="primary"
            shortcut="⌘S"
            :disabled="processing || needsGuardrailOverride"
            @click="runExport"
          >
            {{ exportButtonLabel }}
          </SuiteButton>
        </ActionExportBar>
      </div>
    </div>

    <SuiteToast :message="toastMessage" tone="success" @dismiss="toastMessage = ''" />
  </section>
</template>
