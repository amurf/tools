import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import {
  createPdfPagesGuardrailRule,
  detectDeviceProfile,
  evaluateGuardrails,
  formatByteSize,
  getToolById,
  loadHtmlImage,
  PDF_SIZE_GUARDRAIL_RULE,
  toExactArrayBuffer,
  triggerBrowserDownload,
  type GuardrailPolicy,
  type GuardrailWarning,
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
  buildOrganizedPdf,
  buildSplitPdfZip,
  getPdfPageCount,
  movePageItem,
  renderImageThumbnail,
  renderPdfPagePreview,
  renderPdfThumbnailsSequential,
  rotatePageDegrees,
  rotateRedactionBoxClockwise,
  type PdfPageItem,
  type PdfSourceAsset,
  type RedactionBox,
} from './pdf-engine.ts';

export interface PageDisplayItem {
  readonly id: string;
  readonly sourceId: string;
  readonly sourceName: string;
  readonly sourceKind: 'pdf' | 'jpeg' | 'png';
  readonly sourcePageIndex: number;
  rotation: 0 | 90 | 180 | 270;
  selected: boolean;
  redactions: RedactionBox[];
  thumbnailUrl: string;
}

export const PDF_GUARDRAIL_POLICY: GuardrailPolicy = {
  rules: [PDF_SIZE_GUARDRAIL_RULE, createPdfPagesGuardrailRule(40, 150)],
  canvasFatal: 'mobile-ios-pixel-limit',
};

export const PDF_SHORTCUTS: readonly ShortcutDisplayItem[] = [
  { keys: 'B', label: 'Toggle Redact mode' },
  { keys: '← / →', label: 'Select previous / next page' },
  { keys: 'R', label: 'Rotate active page 90°' },
  { keys: '⌘/Ctrl + S', label: 'Export PDF' },
  { keys: 'Esc', label: 'Exit Redact / cancel' },
  { keys: '?', label: 'Toggle shortcuts' },
];

export const PDF_MODE_OPTIONS: readonly SegmentedOption[] = [
  { value: 'organize', label: 'Organize' },
  { value: 'redact', label: 'Redact' },
];

export function usePdfWorkbench() {
  const tool = getToolById('pdf');
  const session = useToolSession();
  const toast = useToast('success');

  const sources = new Map<string, PdfSourceAsset>();
  const totalInputBytes = ref(0);
  const pages = ref<PageDisplayItem[]>([]);
  const activeIndex = ref(0);

  // Redaction & flattening state
  const redactMode = ref(false);
  const flattenAllPages = ref(false);
  const redactPreviewImage = shallowRef<HTMLImageElement | null>(null);
  const redactPreviewUrl = ref('');
  const redactLoading = ref(false);

  const stripMetadata = ref(true);
  const mobileInspectorOpen = ref(false);
  const showAdvanced = ref(false);
  const showShortcuts = ref(false);

  const processing = ref(false);
  const processingProgress = ref<number | null>(null);
  const statusLabel = ref('Working locally…');

  const exportedUrl = ref('');
  const exportedName = ref('');
  const exportedFile = shallowRef<File | null>(null);
  const exportedKind = ref<'merged' | 'subset' | 'split' | null>(null);

  const guardrailWarnings = ref<readonly GuardrailWarning[]>([]);
  const guardrailAccepted = ref(false);
  const errorMessage = ref('');
  const showDiagnostics = ref(false);

  let cancelFlag = false;
  let activeAbort: AbortController | null = null;
  let lastFailedAction: (() => Promise<void>) | null = null;
  let idSeq = 0;
  let redactPreviewSeq = 0;

  function isCancelled(): boolean {
    return cancelFlag;
  }

  function isPreviewStale(signal: AbortSignal): boolean {
    return !redactMode.value || signal.aborted;
  }

  function beginAbortableOp(): AbortSignal {
    activeAbort?.abort();
    activeAbort = new AbortController();
    return activeAbort.signal;
  }

  const activePage = computed(() => pages.value[activeIndex.value] ?? null);
  const selectedPages = computed(() => pages.value.filter((p) => p.selected));
  const totalRedactionCount = computed(() =>
    pages.value.reduce((sum, p) => sum + p.redactions.length, 0),
  );
  const blockedByGuardrail = computed(
    () => guardrailWarnings.value.length > 0 && !guardrailAccepted.value,
  );

  function setPdfMode(next: string): void {
    redactMode.value = next === 'redact';
  }

  function clearExport(): void {
    if (exportedUrl.value) {
      session.urls.revoke(exportedUrl.value);
      exportedUrl.value = '';
    }
    exportedName.value = '';
    exportedFile.value = null;
    exportedKind.value = null;
  }

  function publishExportBlob(
    blob: Blob,
    filename: string,
    kind: 'merged' | 'subset' | 'split',
    mimeType: string,
    toastText: string,
  ): void {
    if (exportedUrl.value) {
      session.urls.revoke(exportedUrl.value);
    }
    const url = session.urls.create(blob);
    exportedUrl.value = url;
    exportedName.value = filename;
    exportedKind.value = kind;
    exportedFile.value = new File([blob], filename, { type: mimeType });
    triggerBrowserDownload(url, filename);
    lastFailedAction = null;
    session.markClean();
    toast.show(toastText, 'success');
  }

  function releaseRedactPreview(): void {
    if (redactPreviewUrl.value) {
      session.urls.revoke(redactPreviewUrl.value);
      redactPreviewUrl.value = '';
    }
    redactPreviewImage.value = null;
  }

  async function loadRedactPreview(): Promise<void> {
    const seq = ++redactPreviewSeq;
    if (!redactMode.value) {
      releaseRedactPreview();
      redactLoading.value = false;
      return;
    }
    const page = activePage.value;
    if (!page) {
      redactLoading.value = false;
      return;
    }
    const asset = sources.get(page.sourceId);
    if (!asset) {
      redactLoading.value = false;
      return;
    }

    releaseRedactPreview();
    redactLoading.value = true;
    const signal = beginAbortableOp();
    try {
      const blob = await renderPdfPagePreview(asset, page, signal);
      if (!blob || seq !== redactPreviewSeq || isPreviewStale(signal)) return;
      const url = session.urls.create(blob);
      redactPreviewUrl.value = url;
      const img = await loadHtmlImage(url);
      if (!img || seq !== redactPreviewSeq || isPreviewStale(signal)) return;
      redactPreviewImage.value = img;
    } catch {
      if (!signal.aborted && seq === redactPreviewSeq) {
        errorMessage.value = 'Could not render page preview for redaction.';
      }
    } finally {
      if (seq === redactPreviewSeq) {
        redactLoading.value = false;
      }
    }
  }

  function handleAddRedaction(box: Omit<RedactionBox, 'id'>): void {
    const page = activePage.value;
    if (!page) return;
    page.redactions = [
      ...page.redactions,
      {
        id: `rd-${++idSeq}`,
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
      },
    ];
    clearExport();
    session.markDirty();
  }

  function handleUndoRedaction(): void {
    const page = activePage.value;
    if (!page || page.redactions.length === 0) return;
    page.redactions = page.redactions.slice(0, -1);
    clearExport();
  }

  function handleClearPageRedactions(): void {
    const page = activePage.value;
    if (!page || page.redactions.length === 0) return;
    page.redactions = [];
    clearExport();
  }

  function openRedactForPage(index: number): void {
    activeIndex.value = index;
    redactMode.value = true;
  }

  function goToPrevPage(): void {
    activeIndex.value = Math.max(0, activeIndex.value - 1);
  }

  function goToNextPage(): void {
    activeIndex.value = Math.min(pages.value.length - 1, activeIndex.value + 1);
  }

  function evaluateCurrentGuardrails(): void {
    const check = evaluateGuardrails(PDF_GUARDRAIL_POLICY, {
      device: detectDeviceProfile(),
      totalBytes: totalInputBytes.value,
      pageCount: pages.value.length,
    });
    guardrailWarnings.value = check.softWarnings;
    if (!check.hasSoftWarning) {
      guardrailAccepted.value = true;
    }
  }

  async function handleFilesPicked(files: File[]): Promise<void> {
    if (files.length === 0) return;

    errorMessage.value = '';
    showDiagnostics.value = false;
    clearExport();
    cancelFlag = false;

    const hadPagesBefore = pages.value.length > 0;
    let addedImage = false;
    let addedPageCount = 0;
    const newPdfTasks: {
      readonly sourceId: string;
      readonly bytes: Uint8Array;
      readonly pageIds: Map<number, string>;
    }[] = [];

    const signal = beginAbortableOp();
    lastFailedAction = () => handleFilesPicked(files);
    processing.value = true;
    statusLabel.value = 'Loading pages…';
    processingProgress.value = 0;

    try {
      for (const file of files) {
        if (isCancelled()) break;
        const lower = file.name.toLowerCase();
        const isPdf = file.type === 'application/pdf' || lower.endsWith('.pdf');
        const isPng = file.type === 'image/png' || lower.endsWith('.png');
        const isJpeg =
          file.type === 'image/jpeg' || lower.endsWith('.jpg') || lower.endsWith('.jpeg');
        if (!isPdf && !isPng && !isJpeg) continue;

        const bytes = new Uint8Array(await file.arrayBuffer());
        const sourceId = `src-${++idSeq}`;
        const kind = isPdf ? 'pdf' : isPng ? 'png' : 'jpeg';

        if (isPdf) {
          const count = await getPdfPageCount(bytes);
          sources.set(sourceId, { id: sourceId, name: file.name, kind, bytes });
          totalInputBytes.value += file.size;
          const pageIds = new Map<number, string>();
          for (let idx = 0; idx < count; idx++) {
            const pageId = `pg-${++idSeq}`;
            pageIds.set(idx, pageId);
            pages.value.push({
              id: pageId,
              sourceId,
              sourceName: file.name,
              sourceKind: 'pdf',
              sourcePageIndex: idx,
              rotation: 0,
              selected: false,
              redactions: [],
              thumbnailUrl: '',
            });
          }
          addedPageCount += count;
          newPdfTasks.push({ sourceId, bytes, pageIds });
        } else {
          sources.set(sourceId, { id: sourceId, name: file.name, kind, bytes });
          totalInputBytes.value += file.size;
          addedImage = true;
          const thumbBlob = await renderImageThumbnail(file);
          const thumbUrl = thumbBlob ? session.urls.create(thumbBlob) : '';
          pages.value.push({
            id: `pg-${++idSeq}`,
            sourceId,
            sourceName: file.name,
            sourceKind: kind,
            sourcePageIndex: 0,
            rotation: 0,
            selected: false,
            redactions: [],
            thumbnailUrl: thumbUrl,
          });
          addedPageCount += 1;
        }
      }

      if (addedPageCount === 0 && !isCancelled()) {
        errorMessage.value = 'Unsupported file type. Choose PDF, JPEG, or PNG files.';
        lastFailedAction = null;
        return;
      }

      evaluateCurrentGuardrails();
      if (addedPageCount > 0 && (hadPagesBefore || files.length > 1 || addedImage)) {
        session.markDirty();
      }

      let renderedCount = 0;
      const totalPdfPages = newPdfTasks.reduce((sum, t) => sum + t.pageIds.size, 0);
      for (const task of newPdfTasks) {
        if (isCancelled()) break;
        const indices = Array.from(task.pageIds.keys());
        statusLabel.value = 'Rendering page thumbnails…';
        await renderPdfThumbnailsSequential(
          task.bytes,
          indices,
          (pageIndex, blob) => {
            const pageId = task.pageIds.get(pageIndex);
            const item = pages.value.find((p) => p.id === pageId);
            if (item) {
              item.thumbnailUrl = session.urls.create(blob);
            }
            renderedCount += 1;
            processingProgress.value = Math.round(
              (renderedCount / Math.max(1, totalPdfPages)) * 100,
            );
          },
          { shouldCancel: () => cancelFlag, signal },
        );
      }
      lastFailedAction = null;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      if (/encrypt|password/i.test(msg)) {
        errorMessage.value =
          'This PDF is password-protected or encrypted. Unlock it before loading.';
        lastFailedAction = null;
      } else {
        errorMessage.value =
          'Could not load PDF pages (if offline, download all tools in About while online).';
        showDiagnostics.value = true;
      }
    } finally {
      processing.value = false;
      processingProgress.value = null;
    }
  }

  function handleRotatePage(index: number): void {
    const page = pages.value[index];
    if (!page) return;
    page.rotation = rotatePageDegrees(page.rotation);
    if (page.redactions.length > 0) {
      page.redactions = page.redactions.map(rotateRedactionBoxClockwise);
    }
    clearExport();
    session.markDirty();
    if (redactMode.value && index === activeIndex.value) {
      void loadRedactPreview();
    }
  }

  function handleDeletePage(index: number): void {
    const page = pages.value[index];
    if (!page) return;
    if (page.thumbnailUrl) {
      session.urls.revoke(page.thumbnailUrl);
    }
    pages.value.splice(index, 1);
    if (activeIndex.value >= pages.value.length) {
      activeIndex.value = Math.max(0, pages.value.length - 1);
    }
    clearExport();
    if (pages.value.length === 0) {
      handleClearAll();
    } else {
      session.markDirty();
    }
  }

  function handleMovePage(from: number, to: number): void {
    if (to < 0 || to >= pages.value.length || from === to) return;
    pages.value = movePageItem(pages.value, from, to);
    activeIndex.value = to;
    clearExport();
    session.markDirty();
  }

  function togglePageSelected(index: number): void {
    const page = pages.value[index];
    if (!page) return;
    page.selected = !page.selected;
  }

  function selectAllPages(selected: boolean): void {
    for (const p of pages.value) {
      p.selected = selected;
    }
  }

  async function handleExportMergedPdf(subset?: readonly PageDisplayItem[]): Promise<void> {
    const targetPages: readonly PdfPageItem[] = subset && subset.length > 0 ? subset : pages.value;
    if (targetPages.length === 0 || blockedByGuardrail.value || processing.value) return;

    clearExport();
    errorMessage.value = '';
    showDiagnostics.value = false;
    cancelFlag = false;
    const signal = beginAbortableOp();
    lastFailedAction = () => handleExportMergedPdf(subset);
    processing.value = true;
    processingProgress.value = 0;
    const hasFlattening = flattenAllPages.value || targetPages.some((p) => p.redactions.length > 0);
    statusLabel.value = hasFlattening ? 'Flattening redacted pages…' : 'Building PDF locally…';

    try {
      const outBytes = await buildOrganizedPdf(sources, targetPages, {
        stripMetadata: stripMetadata.value,
        flattenAllPages: flattenAllPages.value,
        isMobile: detectDeviceProfile().isMobile,
        signal,
        onProgress: (pct) => {
          processingProgress.value = pct;
        },
        shouldCancel: () => cancelFlag,
      });
      if (isCancelled()) return;

      const blob = new Blob([toExactArrayBuffer(outBytes)], { type: 'application/pdf' });
      const filename = hasFlattening
        ? 'redacted-document.pdf'
        : subset && subset.length > 0
          ? 'extracted-pages.pdf'
          : 'organized-document.pdf';
      publishExportBlob(
        blob,
        filename,
        subset && subset.length > 0 ? 'subset' : 'merged',
        'application/pdf',
        `Downloaded ${filename} (${formatByteSize(blob.size)}).`,
      );
    } catch {
      if (!isCancelled()) {
        errorMessage.value = 'Could not export PDF locally.';
        showDiagnostics.value = true;
      }
    } finally {
      processing.value = false;
      processingProgress.value = null;
    }
  }

  async function handleExportSplitZip(): Promise<void> {
    const targetPages: readonly PdfPageItem[] =
      selectedPages.value.length > 0 ? selectedPages.value : pages.value;
    if (targetPages.length === 0 || blockedByGuardrail.value || processing.value) return;

    clearExport();
    errorMessage.value = '';
    showDiagnostics.value = false;
    cancelFlag = false;
    const signal = beginAbortableOp();
    lastFailedAction = () => handleExportSplitZip();
    processing.value = true;
    processingProgress.value = 0;
    statusLabel.value = 'Splitting PDFs into ZIP…';

    try {
      const { blob, filenames } = await buildSplitPdfZip(sources, targetPages, {
        stripMetadata: stripMetadata.value,
        flattenAllPages: flattenAllPages.value,
        isMobile: detectDeviceProfile().isMobile,
        signal,
        onProgress: (pct) => {
          processingProgress.value = pct;
        },
        shouldCancel: () => cancelFlag,
      });
      if (isCancelled()) return;

      const filename = 'split-pdfs.zip';
      publishExportBlob(
        blob,
        filename,
        'split',
        'application/zip',
        `Downloaded ${filename} (${filenames.length} PDFs).`,
      );
    } catch {
      if (!isCancelled()) {
        errorMessage.value = 'Could not split PDFs into ZIP locally.';
        showDiagnostics.value = true;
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
    toast.show('PDF operation cancelled.', 'default');
  }

  function handleRetryFailedAction(): void {
    errorMessage.value = '';
    const action = lastFailedAction;
    if (action) {
      void action();
    }
  }

  function handleClearAll(): void {
    cancelFlag = true;
    redactPreviewSeq += 1;
    activeAbort?.abort();
    activeAbort = null;
    lastFailedAction = null;
    processing.value = false;
    processingProgress.value = null;
    redactMode.value = false;
    redactLoading.value = false;
    flattenAllPages.value = false;
    releaseRedactPreview();
    clearExport();
    for (const p of pages.value) {
      if (p.thumbnailUrl) session.urls.revoke(p.thumbnailUrl);
    }
    pages.value = [];
    sources.clear();
    totalInputBytes.value = 0;
    activeIndex.value = 0;
    guardrailWarnings.value = [];
    guardrailAccepted.value = false;
    errorMessage.value = '';
    showDiagnostics.value = false;
    session.reset();
  }

  watch([redactMode, () => activePage.value?.id ?? null], () => {
    void loadRedactPreview();
  });

  watch([stripMetadata, flattenAllPages], () => {
    clearExport();
  });

  onBeforeUnmount(() => {
    cancelFlag = true;
    activeAbort?.abort();
    activeAbort = null;
    releaseRedactPreview();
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
      id: 'toggle-redact',
      keys: 'B',
      label: 'Toggle Redact mode',
      match: (e) => !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'b',
      handler: () => {
        if (pages.value.length > 0) {
          redactMode.value = !redactMode.value;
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
          activeIndex.value = Math.max(0, activeIndex.value - 1);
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
          activeIndex.value = Math.min(pages.value.length - 1, activeIndex.value + 1);
        }
      },
    },
    {
      id: 'rotate-page',
      keys: 'R',
      label: 'Rotate active page 90°',
      match: (e) => !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'r',
      handler: () => {
        handleRotatePage(activeIndex.value);
      },
    },
    {
      id: 'export-pdf',
      keys: '⌘S',
      label: 'Export PDF',
      allowInInput: true,
      match: (e) => isPrimaryModifier(e) && e.key.toLowerCase() === 's',
      handler: () => {
        if (exportedUrl.value && exportedKind.value === 'merged' && exportedName.value) {
          triggerBrowserDownload(exportedUrl.value, exportedName.value);
        } else {
          void handleExportMergedPdf();
        }
      },
    },
    {
      id: 'escape',
      keys: 'Esc',
      label: 'Exit Redact / cancel',
      allowInInput: true,
      match: (e) => e.key === 'Escape',
      handler: () => {
        if (processing.value) handleCancel();
        else if (redactMode.value) redactMode.value = false;
        else if (showShortcuts.value) showShortcuts.value = false;
        else if (mobileInspectorOpen.value) mobileInspectorOpen.value = false;
      },
    },
  ]);

  useWindowFileIntake({
    canDropFiles: () => !processing.value,
    onDropFiles: (files) => {
      void handleFilesPicked(files);
    },
  });

  return {
    tool,
    shortcutsList: PDF_SHORTCUTS,
    pdfModeOptions: PDF_MODE_OPTIONS,
    totalInputBytes,
    pages,
    activeIndex,
    redactMode,
    flattenAllPages,
    redactPreviewImage,
    redactLoading,
    stripMetadata,
    mobileInspectorOpen,
    showAdvanced,
    showShortcuts,
    processing,
    processingProgress,
    statusLabel,
    exportedFile,
    guardrailWarnings,
    guardrailAccepted,
    errorMessage,
    showDiagnostics,
    toast,
    activePage,
    selectedPages,
    totalRedactionCount,
    blockedByGuardrail,
    setPdfMode,
    handleAddRedaction,
    handleUndoRedaction,
    handleClearPageRedactions,
    openRedactForPage,
    goToPrevPage,
    goToNextPage,
    handleFilesPicked,
    handleRotatePage,
    handleDeletePage,
    handleMovePage,
    togglePageSelected,
    selectAllPages,
    handleExportMergedPdf,
    handleExportSplitZip,
    handleCancel,
    handleRetryFailedAction,
    handleClearAll,
  };
}
