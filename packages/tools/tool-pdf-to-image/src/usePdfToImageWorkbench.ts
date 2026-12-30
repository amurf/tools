import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import {
  PDF_SIZE_GUARDRAIL_RULE,
  createPdfPagesGuardrailRule,
  detectDeviceProfile,
  evaluateGuardrails,
  formatByteSize,
  getToolById,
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
  exportPdfPagesToImages,
  inspectPdfAndRenderThumbnails,
  PdfToImageError,
  renderSinglePagePreview,
  type PdfToImageErrorCode,
} from './pdf-to-image-engine.ts';
import {
  computePageRenderDimensions,
  formatPageRange,
  parsePageRange,
  type PageRenderDimensions,
  type PdfImageFormat,
  type PdfRenderDpi,
} from './pdf-to-image-utils.ts';

export interface PageCardItem {
  readonly pageNumber: number;
  readonly widthPt: number;
  readonly heightPt: number;
  readonly rotation: QuarterTurnDegrees;
  selected: boolean;
  thumbnailUrl: string;
}

export const PDF_TO_IMAGE_SHORTCUTS: readonly ShortcutDisplayItem[] = [
  { keys: '⌘/Ctrl + A', label: 'Select all pages' },
  { keys: '⌘/Ctrl + S', label: 'Export selected pages' },
  { keys: '← / →', label: 'Previous / next page' },
  { keys: 'P', label: 'Toggle Pages / Preview' },
  { keys: 'Esc', label: 'Cancel / exit preview / clear selection' },
  { keys: '?', label: 'Toggle shortcuts' },
];

export const PDF_TO_IMAGE_VIEW_OPTIONS: readonly SegmentedOption[] = [
  { value: 'grid', label: 'Pages' },
  { value: 'preview', label: 'Preview' },
];

export const PDF_TO_IMAGE_GUARDRAIL_POLICY: GuardrailPolicy = {
  rules: [PDF_SIZE_GUARDRAIL_RULE, createPdfPagesGuardrailRule(30, 150)],
};

export function usePdfToImageWorkbench() {
  const tool = getToolById('pdf-to-image');
  const session = useToolSession();

  const pdfBytes = shallowRef<Uint8Array | null>(null);
  const sourceFileName = ref('');
  const inputBytes = ref(0);
  const pages = ref<PageCardItem[]>([]);
  const activePageNumber = ref(1);
  const viewMode = ref<'grid' | 'preview'>('grid');

  const format = ref<PdfImageFormat>('png');
  const dpi = ref<PdfRenderDpi>(150);
  const quality = ref(88);
  const transparentBackground = ref(false);

  const rangeText = ref('');
  const rangeError = ref('');

  const previewUrl = ref('');
  const previewLoading = ref(false);

  const mobileInspectorOpen = ref(false);
  const showShortcuts = ref(false);
  const processing = ref(false);
  const processingProgress = ref<number | null>(null);
  const statusLabel = ref('Working locally…');

  const exportedUrl = ref('');
  const exportedName = ref('');
  const exportedFile = shallowRef<File | null>(null);

  const guardrailWarnings = ref<readonly GuardrailWarning[]>([]);
  const guardrailAccepted = ref(false);
  const errorMessage = ref('');
  const errorCode = ref<PdfToImageErrorCode | ''>('');
  const showDiagnostics = ref(false);
  const toast = useToast('success');

  let cancelFlag = false;
  let activeAbort: AbortController | null = null;
  let previewAbort: AbortController | null = null;
  let lastFailedAction: (() => Promise<void>) | null = null;

  function isAborted(signal: AbortSignal): boolean {
    return cancelFlag || signal.aborted;
  }

  function isPreviewMode(): boolean {
    return viewMode.value === 'preview';
  }

  function beginAbortableOp(): AbortSignal {
    activeAbort?.abort();
    activeAbort = new AbortController();
    return activeAbort.signal;
  }

  function beginPreviewOp(): AbortSignal {
    previewAbort?.abort();
    previewAbort = new AbortController();
    return previewAbort.signal;
  }

  const isMobileDevice = computed<boolean>(() => detectDeviceProfile().isMobile);

  const selectedPageNumbers = computed<readonly number[]>(() =>
    pages.value.filter((p) => p.selected).map((p) => p.pageNumber),
  );

  const activePage = computed<PageCardItem | null>(
    () =>
      pages.value.find((p) => p.pageNumber === activePageNumber.value) ?? pages.value[0] ?? null,
  );

  const activeDimensions = computed<PageRenderDimensions | null>(() => {
    const page = activePage.value;
    if (!page) return null;
    return computePageRenderDimensions(
      page.widthPt,
      page.heightPt,
      page.rotation,
      dpi.value,
      isMobileDevice.value,
    );
  });

  const blockedByGuardrail = computed<boolean>(
    () => guardrailWarnings.value.length > 0 && !guardrailAccepted.value,
  );

  const exportButtonLabel = computed<string>(() => {
    const count = selectedPageNumbers.value.length;
    const formatLabel = format.value === 'jpeg' ? 'JPEG' : format.value === 'webp' ? 'WebP' : 'PNG';
    if (count <= 1) {
      return `Export ${formatLabel}`;
    }
    return `Export ZIP (${count} pages)`;
  });

  const previewMetaLabel = computed<string>(() => {
    const fmt = format.value === 'jpeg' ? 'JPEG' : format.value === 'webp' ? 'WebP' : 'PNG';
    return `${fmt} · ${dpi.value} DPI`;
  });

  function getPageDimensions(page: PageCardItem): PageRenderDimensions {
    return computePageRenderDimensions(
      page.widthPt,
      page.heightPt,
      page.rotation,
      dpi.value,
      isMobileDevice.value,
    );
  }

  function syncRangeFromSelection(): void {
    rangeText.value = formatPageRange(selectedPageNumbers.value);
    rangeError.value = '';
  }

  function clearExport(): void {
    if (exportedUrl.value) {
      session.urls.revoke(exportedUrl.value);
      exportedUrl.value = '';
    }
    exportedName.value = '';
    exportedFile.value = null;
  }

  function clearPreview(): void {
    previewAbort?.abort();
    previewAbort = null;
    if (previewUrl.value) {
      session.urls.revoke(previewUrl.value);
      previewUrl.value = '';
    }
    previewLoading.value = false;
  }

  function evaluateCurrentGuardrails(): void {
    const check = evaluateGuardrails(PDF_TO_IMAGE_GUARDRAIL_POLICY, {
      device: detectDeviceProfile(),
      totalBytes: inputBytes.value,
      pageCount: pages.value.length,
    });
    guardrailWarnings.value = check.softWarnings;
    guardrailAccepted.value = !check.hasSoftWarning;
  }

  async function loadActivePreview(): Promise<void> {
    if (viewMode.value !== 'preview' || !pdfBytes.value || !activePage.value) {
      clearPreview();
      return;
    }

    clearPreview();
    previewLoading.value = true;
    const signal = beginPreviewOp();
    const pageNum = activePage.value.pageNumber;

    try {
      const blob = await renderSinglePagePreview(pdfBytes.value, pageNum, {
        format: format.value,
        dpi: dpi.value,
        transparentBackground: transparentBackground.value,
        isMobile: isMobileDevice.value,
        signal,
      });
      if (!blob || isAborted(signal) || !isPreviewMode()) return;
      previewUrl.value = session.urls.create(blob);
    } catch (error: unknown) {
      if (!signal.aborted) {
        errorMessage.value =
          error instanceof PdfToImageError
            ? error.message
            : 'Could not render single-page preview locally.';
      }
    } finally {
      if (!signal.aborted) {
        previewLoading.value = false;
      }
    }
  }

  async function handleFilesPicked(files: File[]): Promise<void> {
    if (files.length === 0) return;
    const file = files.find(
      (entry) => entry.type === 'application/pdf' || entry.name.toLowerCase().endsWith('.pdf'),
    );
    if (!file) {
      errorCode.value = 'INVALID_PDF';
      errorMessage.value = 'Unsupported file type. Please choose a PDF (.pdf) file.';
      return;
    }

    handleWipe();
    cancelFlag = false;
    errorMessage.value = '';
    errorCode.value = '';
    showDiagnostics.value = false;

    const signal = beginAbortableOp();
    lastFailedAction = () => handleFilesPicked([file]);
    processing.value = true;
    processingProgress.value = 0;
    statusLabel.value = 'Inspecting PDF…';

    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (isAborted(signal)) return;

      pdfBytes.value = bytes;
      sourceFileName.value = file.name;
      inputBytes.value = file.size;

      let renderedThumbs = 0;
      let totalCount = 1;

      await inspectPdfAndRenderThumbnails(
        bytes,
        {
          onMeta: (metas) => {
            totalCount = Math.max(1, metas.length);
            pages.value = metas.map((meta) => ({
              ...meta,
              selected: true,
              thumbnailUrl: '',
            }));
            activePageNumber.value = 1;
            syncRangeFromSelection();
            evaluateCurrentGuardrails();
            statusLabel.value = `Rendering thumbnails (0 of ${totalCount})…`;
          },
          onThumbnail: (pageNumber, blob) => {
            const item = pages.value.find((p) => p.pageNumber === pageNumber);
            if (item) {
              item.thumbnailUrl = session.urls.create(blob);
            }
            renderedThumbs += 1;
            statusLabel.value = `Rendering thumbnails (${renderedThumbs} of ${totalCount})…`;
            processingProgress.value = Math.round((renderedThumbs / totalCount) * 100);
          },
        },
        { shouldCancel: () => cancelFlag, signal },
      );

      lastFailedAction = null;
    } catch (error: unknown) {
      if (!isAborted(signal)) {
        const classified =
          error instanceof PdfToImageError
            ? error
            : new PdfToImageError('RENDER_FAILED', 'Could not read this PDF locally.');
        if (pages.value.length === 0) {
          pdfBytes.value = null;
          sourceFileName.value = '';
          inputBytes.value = 0;
        }
        errorCode.value = classified.code;
        errorMessage.value = classified.message;
        showDiagnostics.value =
          classified.code !== 'ENCRYPTED_PDF' && classified.code !== 'INVALID_PDF';
      }
    } finally {
      processing.value = false;
      processingProgress.value = null;
    }
  }

  function togglePageSelected(pageNumber: number): void {
    const item = pages.value.find((p) => p.pageNumber === pageNumber);
    if (!item) return;
    item.selected = !item.selected;
    activePageNumber.value = pageNumber;
    clearExport();
    syncRangeFromSelection();
  }

  function selectAllPages(): void {
    for (const item of pages.value) {
      item.selected = true;
    }
    clearExport();
    syncRangeFromSelection();
  }

  function clearPageSelection(): void {
    for (const item of pages.value) {
      item.selected = false;
    }
    clearExport();
    syncRangeFromSelection();
  }

  function handleApplyRange(): void {
    const parsed = parsePageRange(rangeText.value, pages.value.length);
    if (!parsed.ok) {
      rangeError.value = parsed.error;
      return;
    }
    const picked = new Set(parsed.pages);
    for (const item of pages.value) {
      item.selected = picked.has(item.pageNumber);
    }
    if (parsed.pages.length > 0 && parsed.pages[0] !== undefined) {
      activePageNumber.value = parsed.pages[0];
    }
    clearExport();
    rangeError.value = '';
    rangeText.value = formatPageRange(parsed.pages);
  }

  function setViewMode(next: string): void {
    viewMode.value = next === 'preview' ? 'preview' : 'grid';
  }

  function openPreviewForPage(pageNumber: number): void {
    activePageNumber.value = pageNumber;
    viewMode.value = 'preview';
  }

  function switchFormatFromOfflineFallback(nextFormat: 'png' | 'jpeg'): void {
    format.value = nextFormat;
    errorMessage.value = '';
    errorCode.value = '';
    showDiagnostics.value = false;
    clearExport();
  }

  async function handleExport(): Promise<void> {
    const bytes = pdfBytes.value;
    const selected = selectedPageNumbers.value;
    if (!bytes || selected.length === 0 || blockedByGuardrail.value || processing.value) {
      return;
    }

    clearExport();
    errorMessage.value = '';
    errorCode.value = '';
    showDiagnostics.value = false;
    cancelFlag = false;

    const signal = beginAbortableOp();
    lastFailedAction = () => handleExport();
    processing.value = true;
    processingProgress.value = 0;
    statusLabel.value = `Rendering Page 1 of ${selected.length}…`;

    try {
      const result = await exportPdfPagesToImages(
        bytes,
        sourceFileName.value,
        pages.value.length,
        selected,
        {
          format: format.value,
          dpi: dpi.value,
          quality: quality.value,
          transparentBackground: transparentBackground.value,
          isMobile: isMobileDevice.value,
          signal,
          shouldCancel: () => cancelFlag,
          onProgress: (p) => {
            statusLabel.value = `Page ${p.current} of ${p.total}`;
            processingProgress.value = p.percent;
          },
        },
      );

      if (isAborted(signal)) return;

      const url = session.urls.create(result.blob);
      exportedUrl.value = url;
      exportedName.value = result.filename;
      exportedFile.value = new File([result.blob], result.filename, { type: result.mime });
      triggerBrowserDownload(url, result.filename);
      lastFailedAction = null;
      session.markClean();
      toast.show(
        result.kind === 'zip'
          ? `Downloaded ${result.filename} (${result.pageCount} images, ${formatByteSize(result.blob.size)}).`
          : `Downloaded ${result.filename} (${formatByteSize(result.blob.size)}).`,
        'success',
      );
    } catch (error: unknown) {
      if (!isAborted(signal)) {
        const classified =
          error instanceof PdfToImageError
            ? error
            : new PdfToImageError('RENDER_FAILED', 'Could not convert PDF pages locally.');
        if (classified.code === 'CANCELLED') return;
        errorCode.value = classified.code;
        errorMessage.value = classified.message;
        showDiagnostics.value = classified.code !== 'WEBP_OFFLINE_UNAVAILABLE';
      }
    } finally {
      processing.value = false;
      processingProgress.value = null;
    }
  }

  function handleCancel(): void {
    cancelFlag = true;
    activeAbort?.abort();
    activeAbort = null;
    processing.value = false;
    processingProgress.value = null;
    toast.show('PDF conversion cancelled.', 'default');
  }

  function handleRetryFailedAction(): void {
    errorMessage.value = '';
    errorCode.value = '';
    const action = lastFailedAction;
    if (action) {
      void action();
    }
  }

  function handleWipe(): void {
    cancelFlag = true;
    activeAbort?.abort();
    activeAbort = null;
    lastFailedAction = null;
    processing.value = false;
    processingProgress.value = null;
    clearPreview();
    clearExport();
    for (const page of pages.value) {
      if (page.thumbnailUrl) session.urls.revoke(page.thumbnailUrl);
    }
    pages.value = [];
    pdfBytes.value = null;
    sourceFileName.value = '';
    inputBytes.value = 0;
    activePageNumber.value = 1;
    viewMode.value = 'grid';
    rangeText.value = '';
    rangeError.value = '';
    guardrailWarnings.value = [];
    guardrailAccepted.value = false;
    errorMessage.value = '';
    errorCode.value = '';
    showDiagnostics.value = false;
    session.urls.revokeAll();
    session.markClean();
  }

  watch([format, dpi, transparentBackground], () => {
    clearExport();
    if (viewMode.value === 'preview') {
      void loadActivePreview();
    }
  });

  watch(quality, () => {
    clearExport();
  });

  watch([viewMode, activePageNumber], () => {
    if (viewMode.value === 'preview') {
      void loadActivePreview();
    } else {
      clearPreview();
    }
  });

  onBeforeUnmount(() => {
    cancelFlag = true;
    activeAbort?.abort();
    activeAbort = null;
    clearPreview();
    clearExport();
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
      id: 'select-all',
      keys: '⌘A',
      label: 'Select all pages',
      match: (e) => isPrimaryModifier(e) && e.key.toLowerCase() === 'a',
      handler: () => {
        if (pages.value.length > 0) {
          selectAllPages();
        }
      },
    },
    {
      id: 'export-images',
      keys: '⌘S',
      label: 'Export selected pages',
      allowInInput: true,
      match: (e) => isPrimaryModifier(e) && e.key.toLowerCase() === 's',
      handler: () => {
        if (exportedUrl.value && exportedName.value) {
          triggerBrowserDownload(exportedUrl.value, exportedName.value);
        } else {
          void handleExport();
        }
      },
    },
    {
      id: 'prev-page',
      keys: '←',
      label: 'Previous page',
      match: (e) => e.key === 'ArrowLeft' && !e.metaKey && !e.ctrlKey && !e.altKey,
      handler: () => {
        if (pages.value.length > 0) {
          activePageNumber.value = Math.max(1, activePageNumber.value - 1);
        }
      },
    },
    {
      id: 'next-page',
      keys: '→',
      label: 'Next page',
      match: (e) => e.key === 'ArrowRight' && !e.metaKey && !e.ctrlKey && !e.altKey,
      handler: () => {
        if (pages.value.length > 0) {
          activePageNumber.value = Math.min(pages.value.length, activePageNumber.value + 1);
        }
      },
    },
    {
      id: 'toggle-preview',
      keys: 'P',
      label: 'Toggle Pages / Preview',
      match: (e) => !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'p',
      handler: () => {
        if (pages.value.length > 0) {
          viewMode.value = viewMode.value === 'preview' ? 'grid' : 'preview';
        }
      },
    },
    {
      id: 'escape',
      keys: 'Esc',
      label: 'Cancel / exit preview / clear selection',
      allowInInput: true,
      match: (e) => e.key === 'Escape',
      handler: () => {
        if (processing.value) handleCancel();
        else if (showShortcuts.value) showShortcuts.value = false;
        else if (mobileInspectorOpen.value) mobileInspectorOpen.value = false;
        else if (viewMode.value === 'preview') viewMode.value = 'grid';
        else if (selectedPageNumbers.value.length > 0) clearPageSelection();
      },
    },
  ]);

  useWindowFileIntake({
    multiple: false,
    canDropFiles: () => !processing.value,
    onDropFiles: (files) => {
      void handleFilesPicked(files);
    },
  });

  return {
    tool,
    session,
    shortcutsList: PDF_TO_IMAGE_SHORTCUTS,
    viewModeOptions: PDF_TO_IMAGE_VIEW_OPTIONS,
    sourceFileName,
    inputBytes,
    pages,
    activePageNumber,
    viewMode,
    format,
    dpi,
    quality,
    transparentBackground,
    rangeText,
    rangeError,
    previewUrl,
    previewLoading,
    mobileInspectorOpen,
    showShortcuts,
    processing,
    processingProgress,
    statusLabel,
    exportedUrl,
    exportedName,
    exportedFile,
    guardrailWarnings,
    guardrailAccepted,
    errorMessage,
    errorCode,
    showDiagnostics,
    toast,
    selectedPageNumbers,
    activePage,
    activeDimensions,
    blockedByGuardrail,
    exportButtonLabel,
    previewMetaLabel,
    getPageDimensions,
    handleFilesPicked,
    togglePageSelected,
    selectAllPages,
    clearPageSelection,
    handleApplyRange,
    setViewMode,
    openPreviewForPage,
    switchFormatFromOfflineFallback,
    handleExport,
    handleCancel,
    handleRetryFailedAction,
    handleWipe,
  };
}
