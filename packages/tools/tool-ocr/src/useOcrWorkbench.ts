import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  useId,
  watch,
  type ShallowRef,
} from 'vue';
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
  hasNonEmptySelection,
  isEditableTarget,
  isPrimaryModifier,
  useKeyboardShortcuts,
  useToolSession,
  type SegmentedOption,
  type ShortcutDisplayItem,
} from '@suite/ui';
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

export const OCR_SHORTCUTS: readonly ShortcutDisplayItem[] = [
  { keys: '⌘/Ctrl + V', label: 'Paste image from clipboard' },
  { keys: 'R', label: 'Rotate source 90°' },
  { keys: '⌘/Ctrl + C', label: 'Copy extracted text (when nothing selected)' },
  { keys: '⌘/Ctrl + S', label: 'Download extracted text' },
  { keys: 'Esc', label: 'Cancel / close panel' },
  { keys: '?', label: 'Toggle shortcuts' },
];

export const OCR_MOBILE_TAB_OPTIONS: readonly SegmentedOption[] = [
  { value: 'source', label: 'Source' },
  { value: 'text', label: 'Text' },
];

export const OCR_EXPORT_FORMAT_OPTIONS: readonly SegmentedOption[] = [
  { value: 'txt', label: 'Plain (.txt)' },
  { value: 'md', label: 'Markdown (.md)' },
];

export const OCR_EDITOR_FONT_OPTIONS: readonly SegmentedOption[] = [
  { value: 'sans', label: 'Sans' },
  { value: 'mono', label: 'Mono' },
];

const ACCEPTED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const ACCEPTED_IMAGE_EXT_RE = /\.(?:png|jpe?g|webp)$/i;

function isAborted(signal: AbortSignal): boolean {
  return signal.aborted;
}

export function useOcrWorkbench(
  downloadAnchorRef: ShallowRef<HTMLAnchorElement | null> = shallowRef<HTMLAnchorElement | null>(
    null,
  ),
) {
  const tool = getToolById('ocr');
  const session = useToolSession();
  const advancedPanelId = useId();

  const heavyAssetDescriptors = getOcrHeavyAssetDescriptors();
  const heavyAssetState = ref<HeavyAssetLoadState>('idle');
  const heavyAssetProgress = ref<number | null>(null);
  const heavyAssetError = ref('');
  let heavyAssetAbort: AbortController | null = null;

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

  const ocrPages = shallowRef<readonly OcrPageText[]>([]);
  const extractedText = ref('');
  const hasRunOcr = ref(false);
  const userEditedText = ref(false);
  const downloadUrl = ref('');
  const downloadName = ref('extracted-text.txt');
  const downloadFile = shallowRef<File | null>(null);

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
  let previewAbort: AbortController | null = null;
  let previewLoadSeq = 0;
  let pickSeq = 0;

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
      const offline = typeof navigator !== 'undefined' && !navigator.onLine;
      heavyAssetState.value = offline ? 'offline-uncached' : 'idle';
      return false;
    } catch {
      heavyAssetState.value = 'idle';
      return false;
    }
  }

  async function ensureOcrAssetsReady(
    options: { readonly forceRefresh?: boolean } = {},
  ): Promise<boolean> {
    if (!options.forceRefresh && heavyAssetState.value === 'ready') return true;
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
        forceRefresh: options.forceRefresh,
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

  async function handleRetryAssetsAndRun(): Promise<void> {
    const ready = await ensureOcrAssetsReady({ forceRefresh: true });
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

    if (heavyAssetState.value !== 'ready') {
      const cached = await refreshHeavyAssetCacheStatus();
      if (!cached) {
        const ok = await ensureOcrAssetsReady();
        if (!ok) return;
      }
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
        if (isAborted(signal)) return;

        ocrPages.value = [{ pageNumber: 1, text: result.text, confidence: result.confidence }];
        hasRunOcr.value = true;
        rebuildFormattedText();
        mobileTab.value = 'text';
        session.markDirty();
        return;
      }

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
          const offline = typeof navigator !== 'undefined' && !navigator.onLine;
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
    previewAbort?.abort();
    const ctrl = new AbortController();
    previewAbort = ctrl;
    const seq = ++previewLoadSeq;
    try {
      const { blob, width, height } = await renderPdfPagePreviewBlob(bytes, pageNumber, {
        signal: ctrl.signal,
      });
      if (seq !== previewLoadSeq || ctrl.signal.aborted || pdfBytes.value !== bytes) return;
      revokePreviewUrl();
      imagePreviewUrl.value = session.urls.create(blob);
      imageWidth.value = width;
      imageHeight.value = height;
      pdfPreviewPage.value = pageNumber;
    } catch {
      // Preview failure should not block OCR extraction
    } finally {
      if (previewAbort === ctrl) {
        previewAbort = null;
      }
    }
  }

  async function handleFilesPicked(files: File[]): Promise<void> {
    const file = files[0];
    if (!file) return;

    handleWipe();
    const myPickSeq = ++pickSeq;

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
        if (myPickSeq !== pickSeq) {
          session.urls.revoke(url);
          return;
        }
        if (!img) {
          throw new Error('Image decode returned null');
        }
        sourceKind.value = 'image';
        imagePreviewUrl.value = url;
        imageWidth.value = img.naturalWidth;
        imageHeight.value = img.naturalHeight;
        mobileTab.value = 'source';

        const hasWarning = updateGuardrails();
        const assetsReady =
          heavyAssetState.value === 'ready' ? true : await refreshHeavyAssetCacheStatus();
        if (myPickSeq !== pickSeq) return;
        if (!hasWarning && assetsReady) {
          await runOcr();
        }
      } catch {
        session.urls.revoke(url);
        if (myPickSeq !== pickSeq) return;
        errorCode.value = 'INVALID_INPUT';
        errorMessage.value = 'Could not decode that image locally.';
      }
      return;
    }

    const signal = beginAbortableOp();
    processing.value = true;
    statusLabel.value = 'Inspecting PDF pages…';

    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (isAborted(signal) || myPickSeq !== pickSeq) return;
      const { pageCount } = await inspectPdfForOcr(bytes, { signal });
      if (isAborted(signal) || myPickSeq !== pickSeq) return;

      sourceKind.value = 'pdf';
      pdfBytes.value = bytes;
      pdfTotalPages.value = pageCount;
      pdfPreviewPage.value = 1;
      pageRangeInput.value = '';
      mobileTab.value = 'source';

      await loadPdfPagePreview(1);
      if (isAborted(signal) || myPickSeq !== pickSeq) return;
      processing.value = false;

      const hasWarning = updateGuardrails();
      const assetsReady =
        heavyAssetState.value === 'ready' ? true : await refreshHeavyAssetCacheStatus();
      if (isAborted(signal) || myPickSeq !== pickSeq) return;
      if (!hasWarning && assetsReady) {
        await runOcr();
      }
    } catch (error: unknown) {
      processing.value = false;
      if (
        signal.aborted ||
        myPickSeq !== pickSeq ||
        (error instanceof OcrEngineError && error.code === 'CANCELLED')
      ) {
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
    pickSeq += 1;
    previewLoadSeq += 1;
    activeAbort?.abort();
    activeAbort = null;
    previewAbort?.abort();
    previewAbort = null;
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
    if (!hasActiveFile.value || processing.value || isEditableTarget(event.target)) return;
    const files = event.clipboardData?.files;
    if (files && files.length > 0) {
      const first = files[0];
      if (first) {
        event.preventDefault();
        void handleFilesPicked([first]);
        return;
      }
    }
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

  function handleStage2DragOver(event: DragEvent): void {
    if (!hasActiveFile.value) return;
    event.preventDefault();
  }

  function handleStage2Drop(event: DragEvent): void {
    if (!hasActiveFile.value) return;
    event.preventDefault();
    if (processing.value) return;
    const dropped = event.dataTransfer?.files;
    if (dropped && dropped.length > 0) {
      void handleFilesPicked(Array.from(dropped));
    }
  }

  watch(unwrapParagraphs, () => {
    if (hasRunOcr.value && ocrPages.value.length > 0) {
      userEditedText.value = false;
      rebuildFormattedText();
    } else if (extractedText.value) {
      refreshDownloadArtifact(extractedText.value);
    }
  });

  watch(exportFormat, () => {
    if (userEditedText.value) {
      refreshDownloadArtifact(extractedText.value);
    } else if (hasRunOcr.value && ocrPages.value.length > 0) {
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
      window.addEventListener('dragover', handleStage2DragOver);
      window.addEventListener('drop', handleStage2Drop);
    }
  });

  onBeforeUnmount(() => {
    pickSeq += 1;
    previewLoadSeq += 1;
    if (typeof window !== 'undefined') {
      window.removeEventListener('paste', handleWindowPaste);
      window.removeEventListener('dragover', handleStage2DragOver);
      window.removeEventListener('drop', handleStage2Drop);
    }
    activeAbort?.abort();
    activeAbort = null;
    previewAbort?.abort();
    previewAbort = null;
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
        if (!processing.value && downloadUrl.value && downloadAnchorRef.value) {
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

  return {
    tool,
    session,
    advancedPanelId,
    OCR_TOTAL_DISPLAY_BYTES,
    shortcutsList: OCR_SHORTCUTS,
    mobileTabOptions: OCR_MOBILE_TAB_OPTIONS,
    exportFormatOptions: OCR_EXPORT_FORMAT_OPTIONS,
    editorFontOptions: OCR_EDITOR_FONT_OPTIONS,
    heavyAssetState,
    heavyAssetProgress,
    heavyAssetError,
    sourceKind,
    sourceSize,
    sourceMime,
    imagePreviewUrl,
    pdfTotalPages,
    pdfPreviewPage,
    pageRangeInput,
    rotation,
    cropRect,
    grayscaleContrast,
    unwrapParagraphs,
    exportFormat,
    editorFont,
    mobileTab,
    showAdvanced,
    mobileInspectorOpen,
    showShortcuts,
    extractedText,
    hasRunOcr,
    downloadUrl,
    downloadName,
    downloadFile,
    processing,
    processingProgress,
    statusLabel,
    guardrailWarnings,
    guardrailAccepted,
    errorMessage,
    errorCode,
    showDiagnostics,
    toastMessage,
    hasActiveFile,
    blockedByGuardrail,
    pageSelectionResult,
    pageSelectionError,
    textStats,
    averageConfidence,
    sourceSummary,
    setMobileTab,
    setExportFormat,
    setEditorFont,
    handleCancelAssetDownload,
    handleDownloadAssetsAndRun,
    handleRetryAssetsAndRun,
    runOcr,
    loadPdfPagePreview,
    handleFilesPicked,
    handleRotate90,
    handleOverrideGuardrail,
    handleCancel,
    handleTextEdited,
    handleCopied,
    handleDownloaded,
    handleWipe,
  };
}
