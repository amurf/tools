import { computed, ref, shallowRef, watch } from 'vue';
import {
  PDF_SIZE_GUARDRAIL_RULE,
  createAbortableOp,
  createPdfPagesGuardrailRule,
  detectDeviceProfile,
  formatByteSize,
  isPdfFile,
  triggerBrowserDownload,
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
  exportPdfPagesToImages,
  inspectPdfAndRenderThumbnails,
  PdfToImageError,
  renderSinglePagePreview,
} from './pdf-to-image-engine.ts';
import {
  computePageRenderDimensions,
  formatPageRange,
  parsePageRange,
  type PageRenderDimensions,
  type PdfImageFormat,
  type PdfRenderDpi,
} from './pdf-to-image-utils.ts';

export type PageCardItem = {
  readonly pageNumber: number;
  readonly widthPt: number;
  readonly heightPt: number;
  readonly rotation: QuarterTurnDegrees;
  selected: boolean;
  thumbnailUrl: string;
};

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
const FMT_LABEL: Readonly<Record<PdfImageFormat, string>> = {
  png: 'PNG',
  jpeg: 'JPEG',
  webp: 'WebP',
};

export function usePdfToImageWorkbench() {
  const base = useWorkbenchBase({
    toolId: 'pdf-to-image',
    guardrailPolicy: PDF_TO_IMAGE_GUARDRAIL_POLICY,
    intake: {
      multiple: false,
      canDropFiles: () => !base.processing.value,
      onDropFiles: (files) => void handleFilesPicked(files),
    },
  });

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

  const previewOp = createAbortableOp();
  let lastFailed: (() => Promise<void>) | null = null;

  const isMobile = computed(() => detectDeviceProfile().isMobile);
  const selectedPageNumbers = computed(() =>
    pages.value.filter((p) => p.selected).map((p) => p.pageNumber),
  );
  const activePage = computed(
    () =>
      pages.value.find((p) => p.pageNumber === activePageNumber.value) ?? pages.value[0] ?? null,
  );
  const getPageDimensions = (p: PageCardItem): PageRenderDimensions =>
    computePageRenderDimensions(p.widthPt, p.heightPt, p.rotation, dpi.value, isMobile.value);
  const activeDimensions = computed(() =>
    activePage.value ? getPageDimensions(activePage.value) : null,
  );
  const exportButtonLabel = computed(() =>
    selectedPageNumbers.value.length <= 1
      ? `Export ${FMT_LABEL[format.value]}`
      : `Export ZIP (${selectedPageNumbers.value.length} pages)`,
  );
  const previewMetaLabel = computed(() => `${FMT_LABEL[format.value]} · ${dpi.value} DPI`);

  const syncRange = (): void => {
    rangeText.value = formatPageRange(selectedPageNumbers.value);
    rangeError.value = '';
  };

  function clearPreview(): void {
    previewOp.abort();
    if (previewUrl.value) base.session.urls.revoke(previewUrl.value);
    previewUrl.value = '';
    previewLoading.value = false;
  }
  base.session.onDispose(clearPreview);

  async function loadActivePreview(): Promise<void> {
    if (viewMode.value !== 'preview' || !pdfBytes.value || !activePage.value) {
      clearPreview();
      return;
    }
    clearPreview();
    previewLoading.value = true;
    const signal = previewOp.begin();
    const alive = (): boolean => viewMode.value === 'preview' && !base.isAborted(signal);
    try {
      const blob = await renderSinglePagePreview(pdfBytes.value, activePage.value.pageNumber, {
        format: format.value,
        dpi: dpi.value,
        transparentBackground: transparentBackground.value,
        isMobile: isMobile.value,
        signal,
      });
      if (blob && alive()) previewUrl.value = base.session.urls.create(blob);
    } catch (err: unknown) {
      if (!signal.aborted)
        base.errorMessage.value =
          err instanceof PdfToImageError
            ? err.message
            : 'Could not render single-page preview locally.';
    } finally {
      if (!signal.aborted) previewLoading.value = false;
    }
  }

  async function handleFilesPicked(files: File[]): Promise<void> {
    if (files.length === 0) return;
    const file = files.find(isPdfFile);
    if (!file) {
      base.setError('Unsupported file type. Please choose a PDF (.pdf) file.', 'INVALID_PDF');
      return;
    }

    handleWipe();
    const signal = base.beginOp();
    lastFailed = () => handleFilesPicked([file]);
    base.processing.value = true;
    base.processingProgress.value = 0;
    base.statusLabel.value = 'Inspecting PDF…';
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (base.isAborted(signal)) return;
      [pdfBytes.value, sourceFileName.value, inputBytes.value] = [bytes, file.name, file.size];
      let [thumbs, total] = [0, 1];
      await inspectPdfAndRenderThumbnails(
        bytes,
        {
          onMeta: (metas) => {
            total = Math.max(1, metas.length);
            pages.value = metas.map((m) => ({ ...m, selected: true, thumbnailUrl: '' }));
            activePageNumber.value = 1;
            syncRange();
            base.guardrails.evaluate({
              totalBytes: inputBytes.value,
              pageCount: pages.value.length,
            });
            base.statusLabel.value = `Rendering thumbnails (0 of ${total})…`;
          },
          onThumbnail: (pageNumber, blob) => {
            const it = pages.value.find((p) => p.pageNumber === pageNumber);
            if (it) it.thumbnailUrl = base.session.urls.create(blob);
            thumbs += 1;
            base.statusLabel.value = `Rendering thumbnails (${thumbs} of ${total})…`;
            base.processingProgress.value = Math.round((thumbs / total) * 100);
          },
        },
        { shouldCancel: () => base.isAborted(signal), signal },
      );
      lastFailed = null;
    } catch (err: unknown) {
      if (!base.isAborted(signal)) {
        const e =
          err instanceof PdfToImageError
            ? err
            : new PdfToImageError('RENDER_FAILED', 'Could not read this PDF locally.');
        if (pages.value.length === 0)
          [pdfBytes.value, sourceFileName.value, inputBytes.value] = [null, '', 0];
        base.setError(e.message, e.code, e.code !== 'ENCRYPTED_PDF' && e.code !== 'INVALID_PDF');
      }
    } finally {
      if (!signal.aborted) [base.processing.value, base.processingProgress.value] = [false, null];
    }
  }

  function setSelection(pred: (p: PageCardItem) => boolean): void {
    for (const p of pages.value) p.selected = pred(p);
    base.clearExport();
    syncRange();
  }

  function togglePageSelected(pageNumber: number): void {
    const it = pages.value.find((p) => p.pageNumber === pageNumber);
    if (!it) return;
    it.selected = !it.selected;
    activePageNumber.value = pageNumber;
    base.clearExport();
    syncRange();
  }

  function handleApplyRange(): void {
    const parsed = parsePageRange(rangeText.value, pages.value.length);
    if (!parsed.ok) {
      rangeError.value = parsed.error;
      return;
    }
    const picked = new Set(parsed.pages);
    for (const p of pages.value) p.selected = picked.has(p.pageNumber);
    if (parsed.pages[0] !== undefined) activePageNumber.value = parsed.pages[0];
    base.clearExport();
    rangeError.value = '';
    rangeText.value = formatPageRange(parsed.pages);
  }

  async function handleExport(): Promise<void> {
    const [bytes, selected] = [pdfBytes.value, selectedPageNumbers.value];
    if (!bytes || selected.length === 0 || base.guardrails.isBlocked.value || base.processing.value)
      return;
    base.clearExport();
    base.clearError();
    const signal = base.beginOp();
    lastFailed = () => handleExport();
    base.processing.value = true;
    base.processingProgress.value = 0;
    base.statusLabel.value = `Rendering Page 1 of ${selected.length}…`;
    try {
      const res = await exportPdfPagesToImages(
        bytes,
        sourceFileName.value,
        pages.value.length,
        selected,
        {
          format: format.value,
          dpi: dpi.value,
          quality: quality.value,
          transparentBackground: transparentBackground.value,
          isMobile: isMobile.value,
          signal,
          shouldCancel: () => base.isAborted(signal),
          onProgress: (p) => {
            base.statusLabel.value = `Page ${p.current} of ${p.total}`;
            base.processingProgress.value = p.percent;
          },
        },
      );
      if (base.isAborted(signal)) return;
      base.setExport(res.blob, res.filename, true);
      lastFailed = null;
      base.session.markClean();
      base.toast.show(
        res.kind === 'zip'
          ? `Downloaded ${res.filename} (${res.pageCount} images, ${formatByteSize(res.blob.size)}).`
          : `Downloaded ${res.filename} (${formatByteSize(res.blob.size)}).`,
        'success',
      );
    } catch (err: unknown) {
      if (!base.isAborted(signal)) {
        const e =
          err instanceof PdfToImageError
            ? err
            : new PdfToImageError('RENDER_FAILED', 'Could not convert PDF pages locally.');
        if (e.code !== 'CANCELLED')
          base.setError(e.message, e.code, e.code !== 'WEBP_OFFLINE_UNAVAILABLE');
      }
    } finally {
      if (!signal.aborted) [base.processing.value, base.processingProgress.value] = [false, null];
    }
  }

  function handleCancel(): void {
    base.requestCancel();
    [base.processing.value, base.processingProgress.value] = [false, null];
    base.toast.show('PDF conversion cancelled.', 'default');
  }

  function handleWipe(): void {
    lastFailed = null;
    clearPreview();
    for (const p of pages.value) if (p.thumbnailUrl) base.session.urls.revoke(p.thumbnailUrl);
    pages.value = [];
    pdfBytes.value = null;
    sourceFileName.value = '';
    inputBytes.value = 0;
    activePageNumber.value = 1;
    viewMode.value = 'grid';
    rangeText.value = '';
    rangeError.value = '';
    base.resetBase();
  }

  watch([format, dpi, transparentBackground], () => {
    base.clearExport();
    if (viewMode.value === 'preview') void loadActivePreview();
  });
  watch(quality, base.clearExport);
  watch([viewMode, activePageNumber], () => {
    if (viewMode.value === 'preview') void loadActivePreview();
    else clearPreview();
  });

  const stepPage = (delta: number): void => {
    if (pages.value.length === 0) return;
    activePageNumber.value = Math.max(
      1,
      Math.min(pages.value.length, activePageNumber.value + delta),
    );
  };

  useKeyboardShortcuts(() => [
    base.shortcutsToggleDef(),
    cmdKeyShortcut('select-all', 'a', 'Select all pages', () => {
      if (pages.value.length > 0) setSelection(() => true);
    }),
    cmdKeyShortcut('export-images', 's', 'Export selected pages', () => {
      if (base.exportedUrl.value && base.exportedName.value)
        triggerBrowserDownload(base.exportedUrl.value, base.exportedName.value);
      else void handleExport();
    }),
    plainKeyShortcut('prev-page', 'ArrowLeft', 'Previous page', () => stepPage(-1), { keys: '←' }),
    plainKeyShortcut('next-page', 'ArrowRight', 'Next page', () => stepPage(1), { keys: '→' }),
    plainKeyShortcut('toggle-preview', 'p', 'Toggle Pages / Preview', () => {
      if (pages.value.length > 0)
        viewMode.value = viewMode.value === 'preview' ? 'grid' : 'preview';
    }),
    escapeKeyShortcut(() => {
      if (base.processing.value) handleCancel();
      else if (base.showShortcuts.value) base.showShortcuts.value = false;
      else if (base.mobileInspectorOpen.value) base.mobileInspectorOpen.value = false;
      else if (viewMode.value === 'preview') viewMode.value = 'grid';
      else if (selectedPageNumbers.value.length > 0) setSelection(() => false);
    }, 'Cancel / exit preview / clear selection'),
  ]);

  return {
    ...base,
    shortcutsList: PDF_TO_IMAGE_SHORTCUTS,
    viewModeOptions: PDF_TO_IMAGE_VIEW_OPTIONS,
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
    selectedPageNumbers,
    activePage,
    activeDimensions,
    exportButtonLabel,
    previewMetaLabel,
    getPageDimensions,
    handleFilesPicked,
    togglePageSelected,
    selectAllPages: () => setSelection(() => true),
    clearPageSelection: () => setSelection(() => false),
    handleApplyRange,
    setViewMode: (next: string) => {
      viewMode.value = next === 'preview' ? 'preview' : 'grid';
    },
    openPreviewForPage: (n: number) => {
      activePageNumber.value = n;
      viewMode.value = 'preview';
    },
    switchFormatFromOfflineFallback: (next: 'png' | 'jpeg') => {
      format.value = next;
      base.clearError();
      base.clearExport();
    },
    handleExport,
    handleCancel,
    stepPage,
    handleRetryFailedAction: () => {
      base.clearError();
      if (lastFailed) void lastFailed();
    },
    handleWipe,
  };
}
