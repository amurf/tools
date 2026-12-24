<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue';
import {
  copyTextToClipboard,
  detectDeviceProfile,
  ensureHeavyAssetsCached,
  evaluateGuardrails,
  formatByteSize,
  getToolById,
  HeavyAssetLoadError,
  isHeavyAssetSetCached,
  loadHtmlImage,
  rotateClockwise90,
  rotateNormalizedBox90,
  type GuardrailWarning,
  type HeavyAssetLoadState,
  type NormalizedBox,
  type QuarterTurnDegrees,
} from '@suite/core';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  hasNonEmptySelection,
  HeavyAssetCue,
  InspectorPanel,
  isPrimaryModifier,
  ProcessingGuardrailStrip,
  SegmentedControl,
  ShortcutsPopover,
  SuiteButton,
  SuiteInput,
  SuiteSwitch,
  SuiteToast,
  useKeyboardShortcuts,
  useToolSession,
  type SegmentedOption,
  type ShortcutDisplayItem,
} from '@suite/ui';
import OcrCropCanvas from './OcrCropCanvas.vue';
import { renderSourceToOcrRgba } from './image-preprocess.ts';
import { getOcrHeavyAssetDescriptors, OCR_TOTAL_DISPLAY_BYTES } from './ocr-assets.ts';
import { createOcrRunner, OcrEngineError, type OcrErrorCode } from './ocr-runner.ts';
import {
  inspectPdfForOcr,
  PDF_OCR_TARGET_DPI,
  rasterizePdfPagesSequentially,
  renderPdfPagePreviewBlob,
} from './pdf-rasterizer.ts';
import {
  computeTextStats,
  deriveExportFilename,
  formatOcrPagesOutput,
  parseOcrPageSelection,
  type OcrExportFormat,
  type OcrPageText,
} from './text-format.ts';

const tool = getToolById('ocr');
const session = useToolSession();
const advancedPanelId = useId();

const shortcutsList: readonly ShortcutDisplayItem[] = [
  { keys: '⌘/Ctrl + V', label: 'Paste image from clipboard' },
  { keys: 'R', label: 'Rotate source 90°' },
  { keys: '⌘/Ctrl + C', label: 'Copy extracted text (when nothing selected)' },
  { keys: '⌘/Ctrl + S', label: 'Download extracted text' },
  { keys: 'Esc', label: 'Cancel / close panel' },
  { keys: '?', label: 'Toggle shortcuts' },
];

const mobileTabOptions: readonly SegmentedOption[] = [
  { value: 'source', label: 'Source' },
  { value: 'text', label: 'Text' },
];

const exportFormatOptions: readonly SegmentedOption[] = [
  { value: 'txt', label: 'Plain (.txt)' },
  { value: 'md', label: 'Markdown (.md)' },
];

const editorFontOptions: readonly SegmentedOption[] = [
  { value: 'sans', label: 'Sans' },
  { value: 'mono', label: 'Mono' },
];

const ACCEPTED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const ACCEPTED_IMAGE_EXT_RE = /\.(?:png|jpe?g|webp)$/i;

// Heavy asset warm-up & cache state (ADR-0004)
const heavyAssetDescriptors = getOcrHeavyAssetDescriptors();
const heavyAssetState = ref<HeavyAssetLoadState>('idle');
const heavyAssetProgress = ref<number | null>(null);
const heavyAssetError = ref('');
let heavyAssetAbort: AbortController | null = null;

// Source file state
type SourceKind = 'image' | 'pdf';
const sourceKind = ref<SourceKind | null>(null);
const sourceName = ref('');
const sourceSize = ref(0);
const sourceMime = ref('');
const imagePreviewUrl = ref('');
const imageWidth = ref(0);
const imageHeight = ref(0);
const pdfBytes = shallowRef<Uint8Array | null>(null);
const pdfTotalPages = ref(0);
const pdfPreviewPage = ref(1);
const pageRangeInput = ref('');

// Preprocessing & layout options
const rotation = ref<QuarterTurnDegrees>(0);
const cropRect = ref<NormalizedBox | null>(null);
const grayscaleContrast = ref(false);
const unwrapParagraphs = ref(false);
const exportFormat = ref<OcrExportFormat>('txt');
const editorFont = ref<'sans' | 'mono'>('mono');
const mobileTab = ref<'source' | 'text'>('source');
const showAdvanced = ref(false);
const mobileInspectorOpen = ref(false);
const showShortcuts = ref(false);

// OCR output state
const ocrPages = shallowRef<readonly OcrPageText[]>([]);
const extractedText = ref('');
const hasRunOcr = ref(false);
const userEditedText = ref(false);
const downloadUrl = ref('');
const downloadName = ref('extracted-text.txt');
const downloadFile = shallowRef<File | null>(null);
const downloadAnchorRef = shallowRef<HTMLAnchorElement | null>(null);

// Processing, guardrails & errors
const processing = ref(false);
const processingProgress = ref<number | null>(null);
const statusLabel = ref('Running local OCR…');
const guardrailWarnings = ref<readonly GuardrailWarning[]>([]);
const guardrailAccepted = ref(false);
const errorMessage = ref('');
const errorCode = ref<OcrErrorCode | ''>('');
const showDiagnostics = ref(false);
const toastMessage = ref('');

const ocrRunner = createOcrRunner();
let activeAbort: AbortController | null = null;

const hasActiveFile = computed(() => sourceKind.value !== null);
const blockedByGuardrail = computed(
  () => guardrailWarnings.value.length > 0 && !guardrailAccepted.value,
);

const pageSelectionResult = computed(() =>
  parseOcrPageSelection(pageRangeInput.value, Math.max(0, pdfTotalPages.value)),
);
const pageSelectionError = computed(() =>
  pageSelectionResult.value.ok ? '' : pageSelectionResult.value.error,
);

const textStats = computed(() => computeTextStats(extractedText.value));

const averageConfidence = computed<number | null>(() => {
  if (ocrPages.value.length === 0) return null;
  const total = ocrPages.value.reduce((sum, p) => sum + p.confidence, 0);
  return Math.round(total / ocrPages.value.length);
});

const sourceSummary = computed(() => {
  if (sourceKind.value === 'pdf') {
    const pagesLabel = `${pdfTotalPages.value} ${pdfTotalPages.value === 1 ? 'page' : 'pages'}`;
    return `${pagesLabel} · ${formatByteSize(sourceSize.value)}`;
  }
  if (imageWidth.value > 0 && imageHeight.value > 0) {
    return `${imageWidth.value}×${imageHeight.value} · ${formatByteSize(sourceSize.value)}`;
  }
  return formatByteSize(sourceSize.value);
});

function beginAbortableOp(): AbortSignal {
  activeAbort?.abort();
  activeAbort = new AbortController();
  return activeAbort.signal;
}

function setMobileTab(next: string): void {
  mobileTab.value = next === 'text' ? 'text' : 'source';
}

function setExportFormat(next: string): void {
  exportFormat.value = next === 'md' ? 'md' : 'txt';
}

function setEditorFont(next: string): void {
  editorFont.value = next === 'sans' ? 'sans' : 'mono';
}

function revokePreviewUrl(): void {
  if (imagePreviewUrl.value) {
    session.urls.revoke(imagePreviewUrl.value);
    imagePreviewUrl.value = '';
  }
}

function revokeDownloadUrl(): void {
  if (downloadUrl.value) {
    session.urls.revoke(downloadUrl.value);
    downloadUrl.value = '';
  }
  downloadFile.value = null;
}

function refreshDownloadArtifact(text: string): void {
  revokeDownloadUrl();
  if (!text) return;
  const ext = exportFormat.value;
  const filename = deriveExportFilename(sourceName.value, ext);
  downloadName.value = filename;
  const mime = ext === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8';
  const blob = new Blob([text], { type: mime });
  downloadUrl.value = session.urls.create(blob);
  downloadFile.value = new File([blob], filename, { type: mime });
}

function rebuildFormattedText(): void {
  if (ocrPages.value.length === 0 || userEditedText.value) return;
  const formatted = formatOcrPagesOutput(ocrPages.value, {
    unwrapParagraphs: unwrapParagraphs.value,
    format: exportFormat.value,
  });
  extractedText.value = formatted;
  refreshDownloadArtifact(formatted);
}

async function refreshHeavyAssetCacheStatus(): Promise<boolean> {
  try {
    const cached = await isHeavyAssetSetCached(heavyAssetDescriptors);
    if (cached) {
      heavyAssetState.value = 'ready';
      heavyAssetError.value = '';
      return true;
    }
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    heavyAssetState.value = offline ? 'offline-uncached' : 'idle';
    return false;
  } catch {
    heavyAssetState.value = 'idle';
    return false;
  }
}

async function ensureOcrAssetsReady(): Promise<boolean> {
  if (heavyAssetState.value === 'ready') return true;
  if (heavyAssetState.value === 'downloading') return false;

  heavyAssetAbort?.abort();
  heavyAssetAbort = new AbortController();
  heavyAssetState.value = 'downloading';
  heavyAssetProgress.value = 0;
  heavyAssetError.value = '';
  errorMessage.value = '';

  try {
    await ensureHeavyAssetsCached(heavyAssetDescriptors, {
      signal: heavyAssetAbort.signal,
      onProgress: (p) => {
        heavyAssetProgress.value = Math.round(p.ratio * 100);
      },
    });
    heavyAssetState.value = 'ready';
    heavyAssetProgress.value = null;
    return true;
  } catch (error: unknown) {
    heavyAssetProgress.value = null;
    if (error instanceof HeavyAssetLoadError) {
      if (error.code === 'ABORTED') {
        heavyAssetState.value = 'idle';
        return false;
      }
      if (error.code === 'OFFLINE_UNCACHED') {
        heavyAssetState.value = 'offline-uncached';
        return false;
      }
      heavyAssetState.value = 'error';
      heavyAssetError.value = error.message;
      return false;
    }
    heavyAssetState.value = 'error';
    heavyAssetError.value = 'Could not download the English OCR engine and language data.';
    return false;
  } finally {
    heavyAssetAbort = null;
  }
}

function handleCancelAssetDownload(): void {
  heavyAssetAbort?.abort();
  heavyAssetAbort = null;
  heavyAssetState.value = 'idle';
  heavyAssetProgress.value = null;
}

async function handleDownloadAssetsAndRun(): Promise<void> {
  const ready = await ensureOcrAssetsReady();
  if (ready && hasActiveFile.value && !blockedByGuardrail.value) {
    await runOcr();
  }
}

function updateGuardrails(): boolean {
  const device = detectDeviceProfile();
  if (sourceKind.value === 'pdf') {
    const pagesCount = pageSelectionResult.value.ok
      ? pageSelectionResult.value.pages.length
      : pdfTotalPages.value;
    const check = evaluateGuardrails({
      toolId: 'ocr',
      device,
      totalBytes: sourceSize.value,
      pageCount: pagesCount,
    });
    guardrailWarnings.value = check.softWarnings;
    guardrailAccepted.value = !check.hasSoftWarning;
    return check.hasSoftWarning;
  }

  const check = evaluateGuardrails({
    toolId: 'ocr',
    device,
    totalBytes: sourceSize.value,
    imageWidth: imageWidth.value,
    imageHeight: imageHeight.value,
  });
  guardrailWarnings.value = check.softWarnings;
  guardrailAccepted.value = !check.hasSoftWarning;
  return check.hasSoftWarning;
}

async function runOcr(): Promise<void> {
  if (!hasActiveFile.value || processing.value) return;
  if (sourceKind.value === 'pdf' && !pageSelectionResult.value.ok) {
    errorMessage.value = pageSelectionResult.value.error;
    return;
  }

  const cached = await refreshHeavyAssetCacheStatus();
  if (!cached) {
    const ok = await ensureOcrAssetsReady();
    if (!ok) return;
  }

  errorMessage.value = '';
  errorCode.value = '';
  showDiagnostics.value = false;
  userEditedText.value = false;

  const signal = beginAbortableOp();
  processing.value = true;
  processingProgress.value = 0;
  statusLabel.value = 'Running local OCR…';

  const device = detectDeviceProfile();

  try {
    if (sourceKind.value === 'image') {
      if (!imagePreviewUrl.value) return;
      const img = await loadHtmlImage(imagePreviewUrl.value);
      if (signal.aborted) return;
      if (!img) {
        throw new OcrEngineError('INVALID_INPUT', 'Could not decode that image locally.');
      }

      const prepared = renderSourceToOcrRgba(img, {
        rotation: rotation.value,
        cropRect: cropRect.value,
        grayscaleContrast: grayscaleContrast.value,
        isMobile: device.isMobile,
      });

      const result = await ocrRunner.recognizeRgba(
        {
          rgba: prepared.rgba,
          width: prepared.width,
          height: prepared.height,
          dpi: 150,
        },
        {
          signal,
          onProgress: (pct) => {
            processingProgress.value = pct;
            statusLabel.value = `Recognizing English text (${pct}%)…`;
          },
        },
      );
      if (signal.aborted) return;

      ocrPages.value = [{ pageNumber: 1, text: result.text, confidence: result.confidence }];
      hasRunOcr.value = true;
      rebuildFormattedText();
      mobileTab.value = 'text';
      session.markDirty();
      return;
    }

    // Scanned PDF path: sequential concurrency = 1 rasterization + ephemeral OCR worker per page
    const bytes = pdfBytes.value;
    if (!bytes || !pageSelectionResult.value.ok) return;
    const selectedPages = pageSelectionResult.value.pages;
    const collected: OcrPageText[] = [];

    await rasterizePdfPagesSequentially(
      bytes,
      selectedPages,
      {
        signal,
        isMobile: device.isMobile,
        targetDpi: PDF_OCR_TARGET_DPI,
        rotation: rotation.value,
        cropRect: cropRect.value,
        grayscaleContrast: grayscaleContrast.value,
      },
      async (pageNumber, bitmap, index, total) => {
        if (signal.aborted) return;
        statusLabel.value = `OCR page ${index + 1} of ${total} (p. ${pageNumber})…`;

        const result = await ocrRunner.recognizeRgba(
          {
            rgba: bitmap.rgba,
            width: bitmap.width,
            height: bitmap.height,
            dpi: PDF_OCR_TARGET_DPI,
          },
          {
            signal,
            onProgress: (pagePct) => {
              const overall = Math.round(((index + pagePct / 100) / Math.max(1, total)) * 100);
              processingProgress.value = Math.max(0, Math.min(100, overall));
            },
          },
        );
        collected.push({
          pageNumber,
          text: result.text,
          confidence: result.confidence,
        });
      },
    );

    if (signal.aborted) return;
    ocrPages.value = collected;
    hasRunOcr.value = true;
    rebuildFormattedText();
    mobileTab.value = 'text';
    session.markDirty();
  } catch (error: unknown) {
    if (signal.aborted || (error instanceof OcrEngineError && error.code === 'CANCELLED')) {
      return;
    }
    if (error instanceof OcrEngineError) {
      errorCode.value = error.code;
      if (error.code === 'HEAVY_ASSET_UNAVAILABLE') {
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
        heavyAssetState.value = offline ? 'offline-uncached' : 'error';
        heavyAssetError.value = error.message;
      } else {
        errorMessage.value = error.message;
        showDiagnostics.value = error.code === 'PROCESSING_FAILED';
      }
    } else {
      errorCode.value = 'PROCESSING_FAILED';
      errorMessage.value = 'Could not extract text locally.';
      showDiagnostics.value = true;
    }
  } finally {
    processing.value = false;
    processingProgress.value = null;
  }
}

async function loadPdfPagePreview(pageNumber: number): Promise<void> {
  const bytes = pdfBytes.value;
  if (!bytes) return;
  try {
    const { blob, width, height } = await renderPdfPagePreviewBlob(bytes, pageNumber);
    if (pdfBytes.value !== bytes) return;
    revokePreviewUrl();
    imagePreviewUrl.value = session.urls.create(blob);
    imageWidth.value = width;
    imageHeight.value = height;
    pdfPreviewPage.value = pageNumber;
  } catch {
    // Preview failure should not block OCR extraction
  }
}

async function handleFilesPicked(files: File[]): Promise<void> {
  const file = files[0];
  if (!file) return;

  handleWipe();

  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  const isImage = ACCEPTED_IMAGE_MIMES.has(file.type) || ACCEPTED_IMAGE_EXT_RE.test(file.name);

  if (!isPdf && !isImage) {
    errorCode.value = 'INVALID_INPUT';
    errorMessage.value = 'Please choose a PNG, JPEG, WebP image, or a PDF file.';
    return;
  }

  sourceName.value = file.name || (isPdf ? 'document.pdf' : 'image.png');
  sourceSize.value = file.size;
  sourceMime.value = file.type || (isPdf ? 'application/pdf' : 'image/png');

  if (isImage) {
    const url = session.urls.create(file);
    try {
      const img = await loadHtmlImage(url);
      if (!img) {
        throw new Error('Image decode returned null');
      }
      sourceKind.value = 'image';
      imagePreviewUrl.value = url;
      imageWidth.value = img.naturalWidth;
      imageHeight.value = img.naturalHeight;
      mobileTab.value = 'source';

      const hasWarning = updateGuardrails();
      const assetsReady = await refreshHeavyAssetCacheStatus();
      if (!hasWarning && assetsReady) {
        await runOcr();
      }
    } catch {
      session.urls.revoke(url);
      errorCode.value = 'INVALID_INPUT';
      errorMessage.value = 'Could not decode that image locally.';
    }
    return;
  }

  // PDF intake
  const signal = beginAbortableOp();
  processing.value = true;
  statusLabel.value = 'Inspecting PDF pages…';

  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const { pageCount } = await inspectPdfForOcr(bytes, { signal });
    if (signal.aborted) return;

    sourceKind.value = 'pdf';
    pdfBytes.value = bytes;
    pdfTotalPages.value = pageCount;
    pdfPreviewPage.value = 1;
    pageRangeInput.value = '';
    mobileTab.value = 'source';

    await loadPdfPagePreview(1);
    processing.value = false;

    const hasWarning = updateGuardrails();
    const assetsReady = await refreshHeavyAssetCacheStatus();
    if (!hasWarning && assetsReady) {
      await runOcr();
    }
  } catch (error: unknown) {
    processing.value = false;
    if (signal.aborted || (error instanceof OcrEngineError && error.code === 'CANCELLED')) {
      return;
    }
    if (error instanceof OcrEngineError) {
      errorCode.value = error.code;
      errorMessage.value = error.message;
      showDiagnostics.value = error.code === 'PROCESSING_FAILED';
    } else {
      errorCode.value = 'PROCESSING_FAILED';
      errorMessage.value = 'Could not open this PDF locally.';
      showDiagnostics.value = true;
    }
  }
}

function handleRotate90(): void {
  if (!hasActiveFile.value || processing.value) return;
  rotation.value = rotateClockwise90(rotation.value);
  if (cropRect.value) {
    cropRect.value = rotateNormalizedBox90(cropRect.value);
  }
}

function handleOverrideGuardrail(): void {
  guardrailAccepted.value = true;
  if (heavyAssetState.value === 'ready') {
    void runOcr();
  }
}

function handleCancel(): void {
  activeAbort?.abort();
  activeAbort = null;
  ocrRunner.cancel();
  processing.value = false;
  processingProgress.value = null;
  toastMessage.value = 'OCR cancelled.';
}

function handleTextEdited(event: Event): void {
  if (!(event.target instanceof HTMLTextAreaElement)) return;
  userEditedText.value = true;
  extractedText.value = event.target.value;
  refreshDownloadArtifact(extractedText.value);
  session.markDirty();
}

function handleCopied(): void {
  session.markClean();
  toastMessage.value = 'Extracted text copied to clipboard.';
}

function handleDownloaded(): void {
  session.markClean();
  toastMessage.value = `Downloaded ${downloadName.value}.`;
}

function handleWipe(): void {
  activeAbort?.abort();
  activeAbort = null;
  heavyAssetAbort?.abort();
  heavyAssetAbort = null;
  ocrRunner.cancel();
  processing.value = false;
  processingProgress.value = null;
  sourceKind.value = null;
  sourceName.value = '';
  sourceSize.value = 0;
  sourceMime.value = '';
  imageWidth.value = 0;
  imageHeight.value = 0;
  pdfBytes.value = null;
  pdfTotalPages.value = 0;
  pdfPreviewPage.value = 1;
  pageRangeInput.value = '';
  rotation.value = 0;
  cropRect.value = null;
  ocrPages.value = [];
  extractedText.value = '';
  hasRunOcr.value = false;
  userEditedText.value = false;
  guardrailWarnings.value = [];
  guardrailAccepted.value = false;
  errorMessage.value = '';
  errorCode.value = '';
  showDiagnostics.value = false;
  mobileInspectorOpen.value = false;
  revokePreviewUrl();
  revokeDownloadUrl();
  session.urls.revokeAll();
  session.markClean();
}

function handleWindowPaste(event: ClipboardEvent): void {
  if (!hasActiveFile.value) return;
  const items = event.clipboardData?.items;
  if (!items) return;
  for (const item of Array.from(items)) {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      const pasted = item.getAsFile();
      if (pasted) {
        event.preventDefault();
        void handleFilesPicked([pasted]);
        return;
      }
    }
  }
}

watch([unwrapParagraphs, exportFormat], () => {
  if (hasRunOcr.value && ocrPages.value.length > 0) {
    userEditedText.value = false;
    rebuildFormattedText();
  } else if (extractedText.value) {
    refreshDownloadArtifact(extractedText.value);
  }
});

watch(pageRangeInput, () => {
  if (sourceKind.value === 'pdf') {
    updateGuardrails();
  }
});

onMounted(() => {
  void refreshHeavyAssetCacheStatus();
  if (typeof window !== 'undefined') {
    window.addEventListener('paste', handleWindowPaste);
  }
});

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('paste', handleWindowPaste);
  }
  activeAbort?.abort();
  activeAbort = null;
  heavyAssetAbort?.abort();
  heavyAssetAbort = null;
  ocrRunner.dispose();
  revokePreviewUrl();
  revokeDownloadUrl();
});

useKeyboardShortcuts(() => [
  {
    id: 'toggle-shortcuts',
    keys: '?',
    label: 'Toggle shortcuts',
    match: (e) => e.key === '?' && !e.metaKey && !e.ctrlKey && !e.altKey,
    handler: () => {
      showShortcuts.value = !showShortcuts.value;
    },
  },
  {
    id: 'rotate-90',
    keys: 'R',
    label: 'Rotate 90°',
    match: (e) => !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'r',
    handler: () => {
      handleRotate90();
    },
  },
  {
    id: 'copy-text',
    keys: '⌘C',
    label: 'Copy extracted text',
    match: (e) => isPrimaryModifier(e) && e.key.toLowerCase() === 'c' && !hasNonEmptySelection(),
    handler: () => {
      if (!extractedText.value) return;
      void copyTextToClipboard(extractedText.value).then((ok) => {
        if (ok) handleCopied();
      });
    },
  },
  {
    id: 'download-text',
    keys: '⌘S',
    label: 'Download extracted text',
    allowInInput: true,
    match: (e) => isPrimaryModifier(e) && e.key.toLowerCase() === 's',
    handler: () => {
      if (downloadUrl.value && downloadAnchorRef.value) {
        downloadAnchorRef.value.click();
        handleDownloaded();
      }
    },
  },
  {
    id: 'escape',
    keys: 'Esc',
    label: 'Cancel / close panel',
    allowInInput: true,
    match: (e) => e.key === 'Escape',
    handler: () => {
      if (processing.value) handleCancel();
      else if (heavyAssetState.value === 'downloading') handleCancelAssetDownload();
      else if (showShortcuts.value) showShortcuts.value = false;
      else if (mobileInspectorOpen.value) mobileInspectorOpen.value = false;
    },
  },
]);
</script>

<template>
  <!-- STAGE 1: Centered dropzone -->
  <section
    v-if="!hasActiveFile"
    class="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center py-8"
  >
    <header class="mb-6 text-center">
      <h1 class="text-xl font-medium tracking-tight text-ink">
        {{ tool.name }}
      </h1>
      <p class="mt-1.5 text-sm leading-relaxed text-ink-secondary">
        Extract English text locally from screenshots, photos, and scanned PDFs.
      </p>
    </header>

    <FileDropzone
      title="Drop or paste an image or scanned PDF"
      description="English text (v1) · Paste screenshot with ⌘/Ctrl+V"
      formats="PNG · JPEG · WebP · PDF"
      accept="image/png,image/jpeg,image/webp,application/pdf"
      enable-paste
      button-label="Choose image or PDF"
      @files="handleFilesPicked"
    />

    <p v-if="errorMessage" role="alert" class="mt-4 text-center text-xs text-danger">
      {{ errorMessage }}
    </p>
  </section>

  <!-- STAGE 2: Active OCR Workbench -->
  <section v-else class="flex w-full flex-1 flex-col gap-3.5 py-1">
    <header class="flex items-start justify-between gap-3 sm:items-center">
      <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
        <h1 class="shrink-0 text-sm font-medium tracking-tight text-ink">
          {{ tool.name }}
        </h1>
        <span class="hidden h-3.5 w-px shrink-0 bg-border sm:inline-block" aria-hidden="true" />
        <p class="w-full truncate font-mono text-xs text-ink-secondary tabular-nums sm:w-auto">
          English text · {{ sourceSummary }}
          <template v-if="hasRunOcr">
            · {{ textStats.words.toLocaleString() }} words ·
            {{ textStats.characters.toLocaleString() }} chars
            <template v-if="averageConfidence !== null"> · {{ averageConfidence }}% conf </template>
          </template>
        </p>
      </div>

      <div class="flex shrink-0 items-center gap-2">
        <div class="lg:hidden">
          <SegmentedControl
            :model-value="mobileTab"
            :options="mobileTabOptions"
            label="OCR panel view"
            compact
            @update:model-value="setMobileTab"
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

    <HeavyAssetCue
      asset-label="English OCR engine & language data"
      :total-bytes="OCR_TOTAL_DISPLAY_BYTES"
      :state="heavyAssetState"
      :progress="heavyAssetProgress"
      :error-message="heavyAssetError"
      action-label="Download OCR & extract"
      @download="handleDownloadAssetsAndRun"
      @cancel="handleCancelAssetDownload"
      @retry="handleDownloadAssetsAndRun"
    />

    <ProcessingGuardrailStrip
      :active="processing"
      :status-label
      :progress="processingProgress"
      :warnings="guardrailWarnings"
      :override-accepted="guardrailAccepted"
      @cancel="handleCancel"
      @override="handleOverrideGuardrail"
    />

    <div
      v-if="errorMessage"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-strong bg-surface p-3 text-xs text-danger"
    >
      <span>{{ errorMessage }}</span>
      <SuiteButton variant="outline" compact @click="handleWipe">Choose another file</SuiteButton>
    </div>

    <DiagnosticsBanner
      v-if="showDiagnostics"
      variant="error"
      :input="{
        toolId: 'ocr',
        errorCode: errorCode || 'PROCESSING_FAILED',
        message: 'Local OCR failed to complete.',
        fileMime: sourceMime || undefined,
        fileSizeBytes: sourceSize,
      }"
      @dismiss="showDiagnostics = false"
    />

    <div class="flex min-h-0 flex-1 flex-col gap-4 md:flex-row">
      <!-- Main Stage + Pinned Action Bar -->
      <div class="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
        <div class="grid min-h-0 flex-1 gap-3 lg:grid-cols-2">
          <!-- Source / Optional Region Crop Canvas -->
          <div
            :class="[
              'flex min-h-0 flex-col gap-2',
              mobileTab === 'source' ? 'flex' : 'hidden lg:flex',
            ]"
          >
            <OcrCropCanvas
              :image-url="imagePreviewUrl"
              :rotation
              :crop-rect
              :disabled="processing"
              @update:crop-rect="cropRect = $event"
            />

            <div
              v-if="sourceKind === 'pdf' && pdfTotalPages > 1"
              class="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 py-1.5 text-xs"
            >
              <SuiteButton
                variant="outline"
                compact
                :disabled="processing || pdfPreviewPage <= 1"
                @click="loadPdfPagePreview(pdfPreviewPage - 1)"
              >
                Prev page
              </SuiteButton>
              <span class="font-mono text-ink-secondary tabular-nums">
                Preview page {{ pdfPreviewPage }} / {{ pdfTotalPages }}
              </span>
              <SuiteButton
                variant="outline"
                compact
                :disabled="processing || pdfPreviewPage >= pdfTotalPages"
                @click="loadPdfPagePreview(pdfPreviewPage + 1)"
              >
                Next page
              </SuiteButton>
            </div>
          </div>

          <!-- Editable Extracted Text Output Pane -->
          <div
            :class="[
              'flex min-h-64 flex-col rounded-lg border border-border bg-surface',
              mobileTab === 'text' ? 'flex' : 'hidden lg:flex',
            ]"
          >
            <div
              class="flex items-center justify-between gap-2 border-b border-border px-3 py-2 text-xs text-ink-secondary"
            >
              <span>Extracted text (English)</span>
              <span v-if="hasRunOcr" class="font-mono text-[11px] text-ink-muted tabular-nums">
                {{ textStats.words.toLocaleString() }}w ·
                {{ textStats.characters.toLocaleString() }}c
                <template v-if="averageConfidence !== null"> · {{ averageConfidence }}% </template>
              </span>
            </div>

            <textarea
              aria-label="Extracted text"
              :value="extractedText"
              :disabled="processing"
              spellcheck="false"
              :class="[
                'min-h-60 w-full flex-1 resize-none rounded-b-lg bg-transparent p-3.5 text-xs leading-relaxed text-ink outline-none placeholder:text-ink-muted',
                editorFont === 'mono' ? 'font-mono' : 'font-sans',
              ]"
              :placeholder="
                heavyAssetState !== 'ready'
                  ? 'Download the English OCR engine above to extract text locally…'
                  : 'Run OCR to extract English text locally…'
              "
              @input="handleTextEdited"
            />
          </div>
        </div>

        <!-- Pinned Bottom Action / Export Bar -->
        <div
          class="sticky bottom-0 -mx-4 border-t border-border bg-surface px-4 py-2.5 md:static md:mx-0 md:rounded-lg md:border md:px-3.5"
        >
          <ActionExportBar
            :copy-text="extractedText"
            copy-label="Copy text"
            :share-file="downloadFile"
            clear-label="Wipe"
            :disabled="processing"
            @copied="handleCopied"
            @shared="session.markClean()"
            @clear="handleWipe"
          >
            <a
              v-if="downloadUrl && downloadName"
              :href="downloadUrl"
              :download="downloadName"
              class="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md border border-border-strong bg-surface px-3.5 py-1.5 text-xs font-medium text-ink hover:bg-surface-subtle md:min-h-8"
              @click="handleDownloaded"
            >
              Download .{{ exportFormat }}
            </a>
          </ActionExportBar>
          <a
            v-if="downloadUrl && downloadName"
            ref="downloadAnchorRef"
            :href="downloadUrl"
            :download="downloadName"
            class="sr-only"
            tabindex="-1"
            aria-hidden="true"
          >
            Hidden text download
          </a>
        </div>
      </div>

      <!-- Desktop 268px Inspector / Mobile Bottom Sheet -->
      <InspectorPanel
        title="OCR options"
        :mobile-open="mobileInspectorOpen"
        collapsible
        @update:mobile-open="mobileInspectorOpen = $event"
      >
        <div class="space-y-4">
          <SuiteButton
            variant="primary"
            class="w-full"
            :disabled="
              processing ||
              heavyAssetState === 'downloading' ||
              blockedByGuardrail ||
              (sourceKind === 'pdf' && !pageSelectionResult.ok)
            "
            @click="runOcr"
          >
            {{ hasRunOcr ? 'Re-run OCR' : 'Extract text' }}
          </SuiteButton>

          <div
            class="flex items-center justify-between rounded-md border border-border bg-surface-subtle px-2.5 py-2 text-xs"
          >
            <span class="text-ink-secondary">Language</span>
            <span class="font-mono text-[11px] text-ink">English (v1)</span>
          </div>

          <SuiteInput
            v-if="sourceKind === 'pdf'"
            v-model="pageRangeInput"
            label="Pages to OCR"
            placeholder="All (e.g. 1-3, 5)"
            monospace
            :disabled="processing"
            :hint="pageSelectionError || `1–${Math.max(1, pdfTotalPages)} pages`"
          />

          <div class="flex gap-2">
            <SuiteButton
              variant="outline"
              compact
              class="flex-1"
              shortcut="R"
              :disabled="processing"
              @click="handleRotate90"
            >
              Rotate 90°
            </SuiteButton>
            <SuiteButton
              v-if="cropRect"
              variant="outline"
              compact
              :disabled="processing"
              @click="cropRect = null"
            >
              Clear crop
            </SuiteButton>
          </div>

          <div class="space-y-2.5 border-t border-border pt-3">
            <SuiteSwitch
              v-model="grayscaleContrast"
              label="Auto-contrast & grayscale"
              description="Boost dim receipt photos & shadows"
              :disabled="processing"
            />
            <SuiteSwitch
              v-model="unwrapParagraphs"
              label="Unwrap paragraphs"
              description="Join wrapped lines (off preserves breaks)"
              :disabled="processing"
            />
          </div>

          <div class="border-t border-border pt-3">
            <button
              type="button"
              :aria-expanded="showAdvanced"
              :aria-controls="advancedPanelId"
              class="suite-touch-target flex w-full cursor-pointer items-center justify-between text-left text-xs font-medium text-ink-secondary hover:text-ink"
              @click="showAdvanced = !showAdvanced"
            >
              <span>Advanced</span>
              <span class="font-mono text-ink-muted" aria-hidden="true">{{
                showAdvanced ? '▾' : '▸'
              }}</span>
            </button>

            <div v-if="showAdvanced" :id="advancedPanelId" class="mt-3 space-y-3">
              <div class="space-y-1.5">
                <p class="text-[11px] font-medium text-ink-secondary">Export format</p>
                <SegmentedControl
                  :model-value="exportFormat"
                  :options="exportFormatOptions"
                  label="Export format"
                  compact
                  @update:model-value="setExportFormat"
                />
              </div>

              <div class="space-y-1.5">
                <p class="text-[11px] font-medium text-ink-secondary">Text font</p>
                <SegmentedControl
                  :model-value="editorFont"
                  :options="editorFontOptions"
                  label="Text font"
                  compact
                  @update:model-value="setEditorFont"
                />
              </div>
            </div>
          </div>
        </div>
      </InspectorPanel>
    </div>

    <SuiteToast :message="toastMessage" tone="success" @dismiss="toastMessage = ''" />
  </section>
</template>
