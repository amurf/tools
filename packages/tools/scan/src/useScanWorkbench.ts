import { computed, ref, watch, type Ref } from 'vue';
import {
  BYTES_PER_MB,
  clampNumber,
  detectDeviceProfile,
  formatByteSize,
  isImageFile,
  moveArrayItem,
  nextLocalId,
  rotateClockwise90,
  type GuardrailPolicy,
  type QuarterTurnDegrees,
} from '@tools/core';
import {
  cmdKeyShortcut,
  escapeKeyShortcut,
  plainKeyShortcut,
  useKeyboardShortcuts,
  useWorkbenchBase,
  type SegmentedOption,
  type ShortcutDisplayItem,
} from '@tools/ui';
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

export interface ScanSessionPage extends ScanStripPageItem {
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
  const base = useWorkbenchBase({
    toolId: 'scan',
    guardrailPolicy: SCAN_GUARDRAIL_POLICY,
    defaultStatus: 'Processing locally…',
    toastTone: 'default',
    intake: {
      canDropFiles: () => !base.processing.value,
      onDropFiles: (f) => void handleIncomingFiles(f),
      canPaste: () => !base.processing.value,
      pasteMimePrefix: 'image/',
      onPasteFiles: (f) => void handleIncomingFiles(f),
    },
  });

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

  let previewSeq = 0;
  let previewTimer: ReturnType<typeof setTimeout> | null = null;
  let exportInFlight = false;
  const worker = base.session.manageWorker(createScanWorkerRunner());

  const activeIndex = computed(() => pages.value.findIndex((p) => p.id === activePageId.value));
  const activePage = computed(() => pages.value[activeIndex.value] ?? pages.value[0] ?? null);
  const totalInputBytes = computed(() => pages.value.reduce((acc, p) => acc + p.fileBytes, 0));
  const primaryFileMime = computed(() => activePage.value?.mime ?? 'image/jpeg');

  const headerSummary = computed(() => {
    const n = pages.value.length;
    const tail =
      previewDimensions.value && viewMode.value === 'preview'
        ? previewDimensions.value
        : formatByteSize(totalInputBytes.value);
    return `${n} ${n === 1 ? 'page' : 'pages'} · ${FILTER_LABELS[filterMode.value]} · ${tail}`;
  });

  const exportButtonLabel = computed(() => {
    const n = pages.value.length;
    if (exportFormat.value === 'pdf') return `Export PDF (${n})`;
    if (n > 1) return `Export ZIP (${n})`;
    return exportFormat.value === 'png' ? 'Export PNG' : 'Export JPEG';
  });

  const refreshGuardrails = (): void => {
    base.guardrails.evaluate({ pageCount: pages.value.length, totalBytes: totalInputBytes.value });
  };
  const reportError = (code: ScanEngineErrorCode, msg: string): void =>
    base.setError(msg, code, true);

  function setPreview(url = '', dims = ''): void {
    if (previewUrl.value) base.session.urls.revoke(previewUrl.value);
    previewUrl.value = url;
    previewDimensions.value = dims;
  }

  function startWork(label: string, progress = 0): void {
    base.processing.value = true;
    base.processingProgress.value = progress;
    base.statusLabel.value = label;
    base.clearError();
  }

  function cancelPendingWork(): void {
    if (previewTimer !== null) {
      clearTimeout(previewTimer);
      previewTimer = null;
    }
    previewSeq += 1;
    base.requestCancel();
    worker.cancel();
    base.processing.value = false;
    base.processingProgress.value = null;
  }

  function markEdited(repreview = false): void {
    base.session.markDirty();
    base.clearExport();
    if (repreview && viewMode.value === 'preview') schedulePreviewRender();
  }

  const runWorkerOnPage = (
    p: ScanSessionPage,
    isMobile: boolean,
    opts?: { readonly maxLongEdge?: number; readonly onProgress?: (pct: number) => void },
  ) =>
    worker.process(
      {
        srcRgba: p.srcRgba,
        srcWidth: p.srcWidth,
        srcHeight: p.srcHeight,
        quadNorm: p.quad,
        preset: pagePreset.value,
        filterMode: filterMode.value,
        contrast: contrast.value,
        isMobile,
        maxLongEdge: opts?.maxLongEdge,
      },
      { onProgress: opts?.onProgress },
    );

  async function handleIncomingFiles(files: File[]): Promise<void> {
    if (files.length === 0) return;
    base.clearError();
    const imgs = files.filter((f) => !f.type || isImageFile(f));
    if (imgs.length === 0) {
      reportError('DECODE_FAILED', 'Select JPEG, PNG, or WebP document photos.');
      return;
    }

    const signal = base.beginOp();
    startWork(imgs.length === 1 ? 'Loading photo locally…' : `Loading ${imgs.length} photos…`);

    const device = detectDeviceProfile();
    let added = 0;
    try {
      for (let i = 0; i < imgs.length; i += 1) {
        const file = imgs[i];
        if (base.isAborted(signal) || !file) break;
        const dec = await decodePhotoFile(file, device);
        if (base.isAborted(signal)) break;
        const enc = await encodeRgbaToCleanImage(dec.rgba, dec.width, dec.height, 'jpeg', 86);
        if (base.isAborted(signal)) break;
        const url = base.session.urls.create(enc.blob);
        const id = nextLocalId('scan-page');

        pages.value.push({
          id,
          srcRgba: dec.rgba,
          srcWidth: dec.width,
          srcHeight: dec.height,
          sourceUrl: url,
          thumbnailUrl: url,
          quad: suggestDocumentQuad(dec.rgba, dec.width, dec.height),
          rotation: 0,
          fileBytes: file.size,
          mime: file.type || 'image/jpeg',
        });
        if (!activePageId.value) activePageId.value = id;
        added += 1;
        base.processingProgress.value = Math.round(((i + 1) / imgs.length) * 100);
      }
      if (added > 0) {
        refreshGuardrails();
        markEdited(true);
      }
    } catch (err: unknown) {
      reportError(
        err instanceof ScanEngineError ? err.code : 'DECODE_FAILED',
        'Could not decode this photo locally.',
      );
    } finally {
      if (!signal.aborted) {
        base.processing.value = false;
        base.processingProgress.value = null;
      }
    }
  }

  function selectPage(id: string): void {
    if (activePageId.value === id) return;
    activePageId.value = id;
    setPreview();
    if (viewMode.value === 'preview') schedulePreviewRender();
  }

  function movePage(id: string, dir: -1 | 1): void {
    const idx = pages.value.findIndex((p) => p.id === id);
    if (idx < 0 || idx + dir < 0 || idx + dir >= pages.value.length) return;
    pages.value = moveArrayItem(pages.value, idx, idx + dir);
    markEdited();
  }

  async function rotatePageById(id: string): Promise<void> {
    const page = pages.value.find((p) => p.id === id);
    if (!page || base.processing.value) return;
    base.clearError();
    try {
      const rot = rotateRgbaClockwise90(page.srcRgba, page.srcWidth, page.srcHeight);
      const enc = await encodeRgbaToCleanImage(rot.rgba, rot.width, rot.height, 'jpeg', 86);
      const nextUrl = base.session.urls.create(enc.blob);
      const oldUrl = page.sourceUrl;
      Object.assign(page, {
        srcRgba: rot.rgba,
        srcWidth: rot.width,
        srcHeight: rot.height,
        quad: rotateQuadClockwise90(page.quad),
        rotation: rotateClockwise90(page.rotation),
        sourceUrl: nextUrl,
        thumbnailUrl: nextUrl,
      });
      base.session.urls.revoke(oldUrl);
      markEdited(page.id === activePageId.value);
    } catch {
      reportError('PROCESS_FAILED', 'Could not rotate page locally.');
    }
  }

  function removePage(id: string): void {
    const idx = pages.value.findIndex((p) => p.id === id);
    if (idx < 0) return;
    const target = pages.value[idx];
    if (target) base.session.urls.revoke(target.sourceUrl);
    const next = pages.value.filter((p) => p.id !== id);
    pages.value = next;
    base.clearExport();

    if (next.length === 0) {
      activePageId.value = '';
      setPreview();
      viewMode.value = 'corners';
      base.session.markClean();
    } else if (activePageId.value === id) {
      activePageId.value = next[Math.min(idx, next.length - 1)]?.id ?? '';
      setPreview();
      if (viewMode.value === 'preview') schedulePreviewRender();
    }
    refreshGuardrails();
  }

  function setActiveQuad(next: QuadCorners, repreview: boolean, message?: string): void {
    const page = activePage.value;
    if (!page) return;
    page.quad = next;
    markEdited(repreview);
    if (message) base.toast.show(message);
  }

  function onViewModeChange(next: string): void {
    if (next !== 'corners' && next !== 'preview') return;
    viewMode.value = next;
    if (next === 'preview') schedulePreviewRender(0);
  }

  function schedulePreviewRender(delayMs = 110): void {
    if (previewTimer !== null) clearTimeout(previewTimer);
    previewTimer = activePage.value
      ? setTimeout(() => {
          previewTimer = null;
          void renderActivePreview();
        }, delayMs)
      : null;
  }

  async function renderActivePreview(): Promise<void> {
    const page = activePage.value;
    if (!page) return;
    const seq = ++previewSeq;
    if (worker.isRunning()) worker.cancel();
    startWork('Dewarping & cleaning preview…', 15);

    try {
      const res = await runWorkerOnPage(page, detectDeviceProfile().isMobile, {
        maxLongEdge: 1200,
        onProgress: (p) => {
          if (seq === previewSeq) base.processingProgress.value = p;
        },
      });
      if (seq !== previewSeq) return;
      const enc = await encodeRgbaToCleanImage(res.rgba, res.width, res.height, 'jpeg', 88);
      if (seq !== previewSeq) return;
      setPreview(base.session.urls.create(enc.blob), `${res.width}×${res.height} px`);
    } catch (err: unknown) {
      if ((err instanceof ScanEngineError && err.code === 'CANCELLED') || seq !== previewSeq)
        return;
      reportError(
        err instanceof ScanEngineError ? err.code : 'PROCESS_FAILED',
        'Preview render failed locally.',
      );
    } finally {
      if (seq === previewSeq) {
        base.processing.value = false;
        base.processingProgress.value = null;
      }
    }
  }

  async function runExport(): Promise<void> {
    if (pages.value.length === 0 || exportInFlight || base.guardrails.isBlocked.value) return;
    cancelPendingWork();
    const signal = base.beginOp();
    exportInFlight = true;
    const total = pages.value.length;
    startWork(
      exportFormat.value === 'pdf'
        ? `Dewarping & building PDF (${total} ${total === 1 ? 'page' : 'pages'})…`
        : `Dewarping & encoding ${exportFormat.value.toUpperCase()}…`,
    );

    const isMobile = detectDeviceProfile().isMobile;
    const fmt: 'jpeg' | 'png' = exportFormat.value === 'png' ? 'png' : 'jpeg';
    const processed: ExportableScanPage[] = [];

    try {
      for (let i = 0; i < total; i += 1) {
        if (base.isAborted(signal)) throw new ScanEngineError('CANCELLED', 'Export cancelled.');
        const page = pages.value[i];
        if (!page) continue;
        base.statusLabel.value = `Scanning page ${i + 1} of ${total}…`;
        const dw = await runWorkerOnPage(page, isMobile, {
          onProgress: (p) => {
            base.processingProgress.value = Math.round((i + p / 100) * (80 / total));
          },
        });
        if (base.isAborted(signal)) throw new ScanEngineError('CANCELLED', 'Export cancelled.');
        const enc = await encodeRgbaToCleanImage(
          dw.rgba,
          dw.width,
          dw.height,
          fmt,
          jpegQuality.value,
        );
        processed.push({
          bytes: enc.bytes,
          mime: fmt === 'png' ? 'image/png' : 'image/jpeg',
          width: dw.width,
          height: dw.height,
        });
      }

      base.statusLabel.value =
        exportFormat.value === 'pdf' ? 'Assembling metadata-free PDF…' : 'Preparing download…';
      const common = {
        shouldCancel: () => base.isAborted(signal),
        onProgress: (p: number) => {
          base.processingProgress.value = Math.round(80 + p * 0.2);
        },
      };
      const result =
        exportFormat.value === 'pdf'
          ? await exportScannedPdf(processed, { ...common, pageSize: pdfPageSize.value })
          : await exportScannedImages(processed, { ...common, format: fmt });

      base.setExport(result.blob, result.filename);
      base.session.markClean();
      base.toast.show(
        `Exported ${result.filename} (${formatByteSize(result.bytes.byteLength)})`,
        'success',
      );
    } catch (err: unknown) {
      if (err instanceof ScanEngineError && err.code === 'CANCELLED') {
        base.toast.show('Export cancelled', 'warning');
        return;
      }
      reportError(
        err instanceof ScanEngineError ? err.code : 'EXPORT_FAILED',
        'Scan export failed locally.',
      );
    } finally {
      exportInFlight = false;
      base.processing.value = false;
      base.processingProgress.value = null;
    }
  }

  function resetWorkbench(): void {
    cancelPendingWork();
    pages.value = [];
    activePageId.value = '';
    viewMode.value = 'corners';
    previewUrl.value = '';
    previewDimensions.value = '';
    base.resetBase();
    base.toast.show('Session cleared');
  }

  watch([filterMode, pagePreset, contrast], () => {
    base.clearExport();
    if (pages.value.length > 0 && viewMode.value === 'preview') schedulePreviewRender();
  });
  watch([exportFormat, pdfPageSize, jpegQuality], base.clearExport);

  const stepPage = (delta: -1 | 1): void => {
    const target = pages.value[clampNumber(activeIndex.value + delta, 0, pages.value.length - 1)];
    if (target) selectPage(target.id);
  };

  useKeyboardShortcuts(() => [
    base.shortcutsToggleDef(),
    escapeKeyShortcut(() => {
      if (base.showShortcuts.value) base.showShortcuts.value = false;
      else if (base.mobileInspectorOpen.value) base.mobileInspectorOpen.value = false;
      else if (base.processing.value) cancelPendingWork();
      else {
        quadCanvasRef.value?.cancelActiveDrag();
        if (viewMode.value === 'preview') viewMode.value = 'corners';
      }
    }, 'Cancel / reset handle / close'),
    ...(pages.value.length > 0
      ? [
          plainKeyShortcut('scan-rotate', 'r', 'Rotate active page 90°', () => {
            if (activePage.value) void rotatePageById(activePage.value.id);
          }),
          cmdKeyShortcut('scan-export', 's', 'Export scan', () => void runExport()),
        ]
      : []),
    ...(pages.value.length > 0 && viewMode.value === 'corners'
      ? [
          {
            id: 'scan-preview-space',
            keys: 'Space',
            label: 'Preview / hold-to-compare',
            match: (e: KeyboardEvent) =>
              e.code === 'Space' && !e.metaKey && !e.ctrlKey && !e.altKey,
            handler: () => onViewModeChange('preview'),
          },
        ]
      : []),
    ...(pages.value.length > 1
      ? [
          plainKeyShortcut('scan-prev-page', 'ArrowLeft', 'Previous page', () => stepPage(-1)),
          plainKeyShortcut('scan-next-page', 'ArrowRight', 'Next page', () => stepPage(1)),
        ]
      : []),
  ]);

  base.session.onDispose(cancelPendingWork);

  return {
    ...base,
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
    activeIndex,
    activePage,
    totalInputBytes,
    headerSummary,
    exportButtonLabel,
    primaryFileMime,
    cancelPendingWork,
    handleIncomingFiles,
    selectPage,
    movePage,
    rotatePageById,
    removePage,
    updateActiveQuad: (q: QuadCorners) => setActiveQuad(q, false),
    autoDetectActiveCorners: () => {
      const p = activePage.value;
      if (p) {
        setActiveQuad(
          suggestDocumentQuad(p.srcRgba, p.srcWidth, p.srcHeight),
          true,
          'Suggested document corners',
        );
      }
    },
    resetActiveCorners: () => setActiveQuad(DEFAULT_SCAN_QUAD, true),
    onViewModeChange,
    runExport,
    resetWorkbench,
  };
}

export type ScanWorkbench = ReturnType<typeof useScanWorkbench>;
