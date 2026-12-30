import { computed, ref, shallowRef, useId, watch, type Ref } from 'vue';
import {
  BYTES_PER_MB,
  detectDeviceProfile,
  evaluateGuardrails,
  formatByteSize,
  getToolById,
  rotateClockwise90,
  triggerBrowserDownload,
  type GuardrailPolicy,
  type GuardrailWarning,
  type QuarterTurnDegrees,
} from '@suite/core';
import {
  isPrimaryModifier,
  useKeyboardShortcuts,
  useToast,
  useToolSession,
  useWindowFileIntake,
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

export interface ScanStripPageItem {
  readonly id: string;
  readonly thumbnailUrl: string;
  readonly rotation: number;
}

export interface ScanQuadCanvasHandle {
  cancelActiveDrag(): void;
}

export interface ScanSessionPage {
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

export const SCAN_SHORTCUTS: readonly ShortcutDisplayItem[] = [
  { keys: 'R', label: 'Rotate active page 90°' },
  { keys: 'Space', label: 'Preview / hold-to-compare' },
  { keys: '← / →', label: 'Previous / next page' },
  { keys: '⌘/Ctrl + S', label: 'Export scan' },
  { keys: 'Esc', label: 'Cancel / reset handle / close' },
  { keys: '?', label: 'Toggle shortcuts' },
];

export const SCAN_VIEW_MODE_OPTIONS: readonly SegmentedOption[] = [
  { value: 'corners', label: 'Corners' },
  { value: 'preview', label: 'Preview' },
];

const FILTER_LABELS: Readonly<Record<ScanFilterMode, string>> = {
  bw: 'Document B&W',
  grayscale: 'Clean Grayscale',
  color: 'Enhanced Color',
  original: 'Original',
};

export const SCAN_GUARDRAIL_POLICY: GuardrailPolicy = {
  rules: [
    {
      code: 'SCAN_PAGES',
      metric: 'pageCount',
      mobileLimit: 12,
      desktopLimit: 30,
      formatMessage: (limit) =>
        `Over ${limit} scanned pages will process sequentially and may pressure device memory.`,
    },
    {
      code: 'SCAN_TOTAL_SIZE',
      metric: 'totalBytes',
      mobileLimit: 30 * BYTES_PER_MB,
      desktopLimit: 100 * BYTES_PER_MB,
      formatMessage: (_limit, isMobile) =>
        `Large photo batch (> ${isMobile ? '30 MB' : '100 MB'}) may be slow or pressure memory on this device.`,
    },
  ],
};

export function useScanWorkbench(refs?: {
  readonly quadCanvasRef?: Ref<ScanQuadCanvasHandle | null>;
}) {
  const tool = getToolById('scan');
  const session = useToolSession();
  const stageCameraInputId = useId();
  const stageCameraInputRef = ref<HTMLInputElement | null>(null);
  const quadCanvasRef = refs?.quadCanvasRef ?? ref<ScanQuadCanvasHandle | null>(null);

  const pages = ref<ScanSessionPage[]>([]);
  const activePageId = ref('');
  const viewMode = ref<'corners' | 'preview'>('corners');

  const filterMode = ref<ScanFilterMode>('bw');
  const pagePreset = ref<ScanPagePreset>('auto');
  const exportFormat = ref<ScanExportFormat>('pdf');
  const pdfPageSize = ref<ScanPdfPageSize>('a4');
  const contrast = ref(50);
  const jpegQuality = ref(86);

  const previewUrl = ref('');
  const previewDimensions = ref('');

  const mobileInspectorOpen = ref(false);
  const showShortcuts = ref(false);
  const processing = ref(false);
  const processingProgress = ref<number | null>(null);
  const statusLabel = ref('Processing locally…');

  const exportedUrl = ref('');
  const exportedFile = shallowRef<File | null>(null);

  const guardrailWarnings = ref<readonly GuardrailWarning[]>([]);
  const guardrailAccepted = ref(false);
  const errorMessage = ref('');
  const errorCode = ref<ScanEngineErrorCode | ''>('');
  const showDiagnostics = ref(false);
  const toast = useToast();

  let nextPageSeq = 1;
  let cancelExportFlag = false;
  let cancelIntakeFlag = false;
  let previewRequestSeq = 0;
  let previewDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  const workerRunner = session.manageWorker(createScanWorkerRunner());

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
    const evaluation = evaluateGuardrails(SCAN_GUARDRAIL_POLICY, {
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
    cancelIntakeFlag = true;
    workerRunner.cancel();
    processing.value = false;
    processingProgress.value = null;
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

    cancelIntakeFlag = false;
    processing.value = true;
    processingProgress.value = 0;
    statusLabel.value =
      imageFiles.length === 1 ? 'Loading photo locally…' : `Loading ${imageFiles.length} photos…`;

    const device = detectDeviceProfile();
    const isIntakeCancelled = (): boolean => cancelIntakeFlag;
    let addedCount = 0;

    try {
      for (let i = 0; i < imageFiles.length; i += 1) {
        if (isIntakeCancelled()) break;
        const file = imageFiles[i];
        if (!file) continue;
        const decoded = await decodePhotoFile(file, device);
        if (isIntakeCancelled()) break;
        const displayEncoded = await encodeRgbaToCleanImage(
          decoded.rgba,
          decoded.width,
          decoded.height,
          'jpeg',
          86,
        );
        if (isIntakeCancelled()) break;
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
      reportError(code, 'Could not decode this photo locally.');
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
    } catch {
      reportError('PROCESS_FAILED', 'Could not rotate page locally.');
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
    toast.show('Suggested document corners');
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
      reportError(code, 'Preview render failed locally.');
    } finally {
      if (seq === previewRequestSeq) {
        processing.value = false;
        processingProgress.value = null;
      }
    }
  }

  let exportInFlight = false;

  async function runExport(): Promise<void> {
    if (pages.value.length === 0 || exportInFlight || needsGuardrailOverride.value) return;

    clearError();
    cancelPendingWork();
    cancelExportFlag = false;
    exportInFlight = true;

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

    const isExportCancelled = (): boolean => cancelExportFlag;

    try {
      for (let i = 0; i < totalPages; i += 1) {
        if (isExportCancelled()) {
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

        if (isExportCancelled()) {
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
      const url = session.urls.create(result.blob);
      exportedUrl.value = url;
      exportedFile.value = new File([result.blob], result.filename, { type: result.mime });
      session.markClean();

      triggerBrowserDownload(url, result.filename);
      toast.show(
        `Exported ${result.filename} (${formatByteSize(result.bytes.byteLength)})`,
        'success',
      );
    } catch (error: unknown) {
      if (error instanceof ScanEngineError && error.code === 'CANCELLED') {
        toast.show('Export cancelled', 'warning');
        return;
      }
      const code = error instanceof ScanEngineError ? error.code : 'EXPORT_FAILED';
      reportError(code, 'Scan export failed locally.');
    } finally {
      exportInFlight = false;
      processing.value = false;
      processingProgress.value = null;
    }
  }

  function resetWorkbench(): void {
    cancelPendingWork();
    pages.value = [];
    activePageId.value = '';
    viewMode.value = 'corners';
    previewUrl.value = '';
    previewDimensions.value = '';
    exportedUrl.value = '';
    exportedFile.value = null;
    guardrailWarnings.value = [];
    guardrailAccepted.value = false;
    clearError();
    session.reset();
    toast.show('Session cleared');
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

  useWindowFileIntake({
    canDropFiles: () => !processing.value,
    onDropFiles: (files) => {
      void handleIncomingFiles(files);
    },
    canPaste: () => !processing.value,
    pasteMimePrefix: 'image/',
    onPasteFiles: (files) => {
      void handleIncomingFiles(files);
    },
  });

  session.onDispose(() => {
    cancelPendingWork();
  });

  return {
    tool,
    stageCameraInputId,
    stageCameraInputRef,
    shortcutsList: SCAN_SHORTCUTS,
    viewModeOptions: SCAN_VIEW_MODE_OPTIONS,
    pages,
    activePageId,
    viewMode,
    filterMode,
    pagePreset,
    exportFormat,
    pdfPageSize,
    contrast,
    jpegQuality,
    previewUrl,
    mobileInspectorOpen,
    showShortcuts,
    processing,
    processingProgress,
    statusLabel,
    exportedFile,
    guardrailWarnings,
    guardrailAccepted,
    errorMessage,
    errorCode,
    showDiagnostics,
    toast,
    activeIndex,
    activePage,
    totalInputBytes,
    stripItems,
    headerSummary,
    exportButtonLabel,
    needsGuardrailOverride,
    primaryFileMime,
    cancelPendingWork,
    clearError,
    handleIncomingFiles,
    onStageCameraInput,
    selectPage,
    movePage,
    rotatePageById,
    removePage,
    updateActiveQuad,
    autoDetectActiveCorners,
    resetActiveCorners,
    onViewModeChange,
    runExport,
    resetWorkbench,
  };
}
