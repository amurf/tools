import { computed, ref, shallowRef, watch } from 'vue';
import {
  PDF_SIZE_GUARDRAIL_RULE,
  createAbortableOp,
  createPdfPagesGuardrailRule,
  detectDeviceProfile,
  formatByteSize,
  isPdfEngineError,
  isPdfFile,
  loadHtmlImage,
  nextLocalId,
  toExactArrayBuffer,
  triggerBrowserDownload,
  type GuardrailPolicy,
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
  buildOrganizedPdf,
  buildSplitPdfZip,
  getPdfPageCount,
  movePageItem,
  renderImageThumbnail,
  renderPdfPagePreview,
  renderPdfThumbnailsSequential,
  rotatePageDegrees,
  rotateRedactionBoxClockwise,
  type ExportPdfOptions,
  type PdfPageItem,
  type PdfSourceAsset,
  type RedactionBox,
} from './pdf-engine.ts';

export type PageDisplayItem = {
  readonly id: string;
  readonly sourceId: string;
  readonly sourceName: string;
  readonly sourceKind: 'pdf' | 'jpeg' | 'png';
  readonly sourcePageIndex: number;
  rotation: 0 | 90 | 180 | 270;
  selected: boolean;
  redactions: RedactionBox[];
  thumbnailUrl: string;
};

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

function classifyKind(file: File): 'pdf' | 'png' | 'jpeg' | null {
  if (isPdfFile(file)) return 'pdf';
  const low = file.name.toLowerCase();
  if (file.type === 'image/png' || low.endsWith('.png')) return 'png';
  return file.type === 'image/jpeg' || low.endsWith('.jpg') || low.endsWith('.jpeg')
    ? 'jpeg'
    : null;
}

export function usePdfWorkbench() {
  const base = useWorkbenchBase({
    toolId: 'pdf',
    guardrailPolicy: PDF_GUARDRAIL_POLICY,
    defaultErrorCode: 'PDF_FAILED',
    intake: {
      canDropFiles: () => !base.processing.value,
      onDropFiles: (files) => void handleFilesPicked(files),
    },
  });

  const sources = new Map<string, PdfSourceAsset>();
  const totalInputBytes = ref(0);
  const pages = ref<PageDisplayItem[]>([]);
  const activeIndex = ref(0);
  const redactMode = ref(false);
  const flattenAllPages = ref(false);
  const redactPreviewImage = shallowRef<HTMLImageElement | null>(null);
  const redactPreviewUrl = ref('');
  const redactLoading = ref(false);
  const stripMetadata = ref(true);
  const showAdvanced = ref(false);
  const exportedKind = ref<'merged' | 'subset' | 'split' | null>(null);

  let lastFailed: (() => Promise<void>) | null = null;
  let redactSeq = 0;

  const activePage = computed(() => pages.value[activeIndex.value] ?? null);
  const selectedPages = computed(() => pages.value.filter((p) => p.selected));
  const totalRedactionCount = computed(() =>
    pages.value.reduce((s, p) => s + p.redactions.length, 0),
  );

  const clearExport = (): void => {
    base.clearExport();
    exportedKind.value = null;
  };
  const previewAbortOp = createAbortableOp();
  const releaseRedactPreview = (): void => {
    previewAbortOp.abort();
    if (redactPreviewUrl.value) base.session.urls.revoke(redactPreviewUrl.value);
    redactPreviewUrl.value = '';
    redactPreviewImage.value = null;
  };
  base.session.onDispose(releaseRedactPreview);

  async function loadRedactPreview(): Promise<void> {
    const seq = ++redactSeq;
    const page = activePage.value;
    const asset = page ? sources.get(page.sourceId) : undefined;
    if (!redactMode.value || !page || !asset) {
      if (!redactMode.value) releaseRedactPreview();
      redactLoading.value = false;
      return;
    }
    releaseRedactPreview();
    redactLoading.value = true;
    const signal = previewAbortOp.begin();
    const stale = (): boolean => seq !== redactSeq || !redactMode.value || signal.aborted;
    try {
      const blob = await renderPdfPagePreview(asset, page, signal);
      if (!blob || stale()) return;
      const url = base.session.urls.create(blob);
      redactPreviewUrl.value = url;
      const img = await loadHtmlImage(url);
      if (img && !stale()) redactPreviewImage.value = img;
    } catch {
      if (!signal.aborted && seq === redactSeq)
        base.errorMessage.value = 'Could not render page preview for redaction.';
    } finally {
      if (seq === redactSeq) redactLoading.value = false;
    }
  }

  function mutateRedactions(fn: (cur: RedactionBox[]) => RedactionBox[], markDirty = false): void {
    const p = activePage.value;
    if (!p) return;
    p.redactions = fn(p.redactions);
    clearExport();
    if (markDirty) base.session.markDirty();
  }

  function pushPage(
    sourceId: string,
    sourceName: string,
    sourceKind: 'pdf' | 'jpeg' | 'png',
    sourcePageIndex: number,
    thumbnailUrl = '',
  ): string {
    const id = nextLocalId('pg');
    pages.value.push({
      id,
      sourceId,
      sourceName,
      sourceKind,
      sourcePageIndex,
      rotation: 0,
      selected: false,
      redactions: [],
      thumbnailUrl,
    });
    return id;
  }

  async function handleFilesPicked(files: File[]): Promise<void> {
    if (files.length === 0) return;
    base.clearError();
    clearExport();
    const hadPages = pages.value.length > 0;
    let [addedImage, addedCount] = [false, 0];
    const pdfTasks: { bytes: Uint8Array; pageIds: Map<number, string> }[] = [];

    const signal = base.beginOp();
    lastFailed = () => handleFilesPicked(files);
    [base.processing.value, base.statusLabel.value, base.processingProgress.value] = [
      true,
      'Loading pages…',
      0,
    ];

    try {
      for (const file of files) {
        if (base.isAborted(signal)) break;
        const kind = classifyKind(file);
        if (!kind) continue;
        const bytes = new Uint8Array(await file.arrayBuffer());
        const sourceId = nextLocalId('src');
        if (kind === 'pdf') {
          const count = await getPdfPageCount(bytes);
          sources.set(sourceId, { id: sourceId, name: file.name, kind, bytes });
          totalInputBytes.value += file.size;
          const pageIds = new Map<number, string>();
          for (let idx = 0; idx < count; idx += 1) {
            pageIds.set(idx, pushPage(sourceId, file.name, 'pdf', idx));
          }
          addedCount += count;
          pdfTasks.push({ bytes, pageIds });
        } else {
          sources.set(sourceId, { id: sourceId, name: file.name, kind, bytes });
          totalInputBytes.value += file.size;
          addedImage = true;
          const thumb = await renderImageThumbnail(file);
          pushPage(sourceId, file.name, kind, 0, thumb ? base.session.urls.create(thumb) : '');
          addedCount += 1;
        }
      }

      if (addedCount === 0 && !base.isAborted(signal)) {
        base.setError('Unsupported file type. Choose PDF, JPEG, or PNG files.');
        lastFailed = null;
        return;
      }
      base.guardrails.evaluate({
        totalBytes: totalInputBytes.value,
        pageCount: pages.value.length,
      });
      if (addedCount > 0 && (hadPages || files.length > 1 || addedImage)) base.session.markDirty();

      let rendered = 0;
      const totalPdf = Math.max(
        1,
        pdfTasks.reduce((s, t) => s + t.pageIds.size, 0),
      );
      for (const task of pdfTasks) {
        if (base.isAborted(signal)) break;
        base.statusLabel.value = 'Rendering page thumbnails…';
        await renderPdfThumbnailsSequential(
          task.bytes,
          Array.from(task.pageIds.keys(), (idx) => idx + 1),
          (pageNumber, blob) => {
            const it = pages.value.find((p) => p.id === task.pageIds.get(pageNumber - 1));
            if (it) it.thumbnailUrl = base.session.urls.create(blob);
            rendered += 1;
            base.processingProgress.value = Math.round((rendered / totalPdf) * 100);
          },
          { shouldCancel: () => base.isAborted(signal), signal },
        );
      }
      lastFailed = null;
    } catch (err: unknown) {
      if (isPdfEngineError(err) && err.code === 'ENCRYPTED_PDF') {
        base.setError('This PDF is password-protected or encrypted. Unlock it before loading.');
        lastFailed = null;
      } else {
        base.setError(
          'Could not load PDF pages (if offline, download all tools in About while online).',
          'PDF_FAILED',
          true,
        );
      }
    } finally {
      if (!signal.aborted) [base.processing.value, base.processingProgress.value] = [false, null];
    }
  }

  function handleRotatePage(idx: number): void {
    const p = pages.value[idx];
    if (!p) return;
    p.rotation = rotatePageDegrees(p.rotation);
    if (p.redactions.length > 0) p.redactions = p.redactions.map(rotateRedactionBoxClockwise);
    clearExport();
    base.session.markDirty();
    if (redactMode.value && idx === activeIndex.value) void loadRedactPreview();
  }

  function handleDeletePage(idx: number): void {
    const p = pages.value[idx];
    if (!p) return;
    if (p.thumbnailUrl) base.session.urls.revoke(p.thumbnailUrl);
    pages.value.splice(idx, 1);
    activeIndex.value = Math.min(activeIndex.value, Math.max(0, pages.value.length - 1));
    clearExport();
    if (pages.value.length === 0) handleClearAll();
    else base.session.markDirty();
  }

  function handleMovePage(from: number, to: number): void {
    if (to < 0 || to >= pages.value.length || from === to) return;
    pages.value = movePageItem(pages.value, from, to);
    activeIndex.value = to;
    clearExport();
    base.session.markDirty();
  }

  async function runExport(
    status: string,
    failMsg: string,
    retry: () => Promise<void>,
    work: (opts: ExportPdfOptions) => Promise<{
      blob: Blob;
      filename: string;
      kind: 'merged' | 'subset' | 'split';
      toast: string;
    }>,
  ): Promise<void> {
    if (base.guardrails.isBlocked.value || base.processing.value) return;
    clearExport();
    base.clearError();
    const signal = base.beginOp();
    lastFailed = retry;
    [base.processing.value, base.processingProgress.value, base.statusLabel.value] = [
      true,
      0,
      status,
    ];
    try {
      const res = await work({
        stripMetadata: stripMetadata.value,
        flattenAllPages: flattenAllPages.value,
        isMobile: detectDeviceProfile().isMobile,
        signal,
        onProgress: (pct) => {
          base.processingProgress.value = pct;
        },
        shouldCancel: () => base.isAborted(signal),
      });
      if (base.isAborted(signal)) return;
      base.setExport(res.blob, res.filename, true);
      exportedKind.value = res.kind;
      lastFailed = null;
      base.session.markClean();
      base.toast.show(res.toast, 'success');
    } catch {
      if (!base.isAborted(signal)) base.setError(failMsg, 'PDF_FAILED', true);
    } finally {
      if (!signal.aborted) [base.processing.value, base.processingProgress.value] = [false, null];
    }
  }

  async function handleExportMergedPdf(subset?: readonly PageDisplayItem[]): Promise<void> {
    const target: readonly PdfPageItem[] = subset && subset.length > 0 ? subset : pages.value;
    if (target.length === 0) return;
    const isSub = Boolean(subset && subset.length > 0);
    const flat = flattenAllPages.value || target.some((p) => p.redactions.length > 0);
    await runExport(
      flat ? 'Flattening redacted pages…' : 'Building PDF locally…',
      'Could not export PDF locally.',
      () => handleExportMergedPdf(subset),
      async (opts) => {
        const blob = new Blob(
          [toExactArrayBuffer(await buildOrganizedPdf(sources, target, opts))],
          { type: 'application/pdf' },
        );
        const filename = flat
          ? 'redacted-document.pdf'
          : isSub
            ? 'extracted-pages.pdf'
            : 'organized-document.pdf';
        return {
          blob,
          filename,
          kind: isSub ? 'subset' : 'merged',
          toast: `Downloaded ${filename} (${formatByteSize(blob.size)}).`,
        };
      },
    );
  }

  async function handleExportSplitZip(): Promise<void> {
    const target: readonly PdfPageItem[] =
      selectedPages.value.length > 0 ? selectedPages.value : pages.value;
    if (target.length === 0) return;
    await runExport(
      'Splitting PDFs into ZIP…',
      'Could not split PDFs into ZIP locally.',
      () => handleExportSplitZip(),
      async (opts) => {
        const { blob, filenames } = await buildSplitPdfZip(sources, target, opts);
        return {
          blob,
          filename: 'split-pdfs.zip',
          kind: 'split',
          toast: `Downloaded split-pdfs.zip (${filenames.length} PDFs).`,
        };
      },
    );
  }

  function handleCancel(): void {
    base.requestCancel();
    [base.processing.value, base.processingProgress.value] = [false, null];
    base.toast.show('PDF operation cancelled.', 'default');
  }

  function handleClearAll(): void {
    redactSeq += 1;
    lastFailed = null;
    [redactMode.value, redactLoading.value, flattenAllPages.value] = [false, false, false];
    releaseRedactPreview();
    for (const p of pages.value) if (p.thumbnailUrl) base.session.urls.revoke(p.thumbnailUrl);
    pages.value = [];
    sources.clear();
    [totalInputBytes.value, activeIndex.value, exportedKind.value] = [0, 0, null];
    base.resetBase();
  }

  watch([redactMode, () => activePage.value?.id ?? null], () => void loadRedactPreview());
  watch([stripMetadata, flattenAllPages], clearExport);

  const stepPage = (delta: number): void => {
    activeIndex.value = Math.max(0, Math.min(pages.value.length - 1, activeIndex.value + delta));
  };

  useKeyboardShortcuts(() => [
    base.shortcutsToggleDef(() => pages.value.length > 0),
    plainKeyShortcut('toggle-redact', 'b', 'Toggle Redact mode', () => {
      if (pages.value.length > 0) redactMode.value = !redactMode.value;
    }),
    plainKeyShortcut('prev-page', 'ArrowLeft', 'Previous page', () => stepPage(-1), { keys: '←' }),
    plainKeyShortcut('next-page', 'ArrowRight', 'Next page', () => stepPage(1), { keys: '→' }),
    plainKeyShortcut('rotate-page', 'r', 'Rotate active page 90°', () =>
      handleRotatePage(activeIndex.value),
    ),
    cmdKeyShortcut('export-pdf', 's', 'Export PDF', () => {
      if (base.exportedUrl.value && exportedKind.value === 'merged' && base.exportedName.value)
        triggerBrowserDownload(base.exportedUrl.value, base.exportedName.value);
      else void handleExportMergedPdf();
    }),
    escapeKeyShortcut(() => {
      if (base.processing.value) handleCancel();
      else if (redactMode.value) redactMode.value = false;
      else if (base.showShortcuts.value) base.showShortcuts.value = false;
      else if (base.mobileInspectorOpen.value) base.mobileInspectorOpen.value = false;
    }, 'Exit Redact / cancel'),
  ]);

  return {
    ...base,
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
    showAdvanced,
    activePage,
    selectedPages,
    totalRedactionCount,
    setPdfMode: (next: string) => {
      redactMode.value = next === 'redact';
    },
    handleAddRedaction: (box: Omit<RedactionBox, 'id'>) =>
      mutateRedactions((cur) => [...cur, { id: nextLocalId('rd'), ...box }], true),
    handleUndoRedaction: () => mutateRedactions((cur) => (cur.length > 0 ? cur.slice(0, -1) : cur)),
    handleClearPageRedactions: () => mutateRedactions(() => []),
    openRedactForPage: (i: number) => {
      activeIndex.value = i;
      redactMode.value = true;
    },
    stepPage,
    handleFilesPicked,
    handleRotatePage,
    handleDeletePage,
    handleMovePage,
    togglePageSelected: (i: number) => {
      const p = pages.value[i];
      if (p) p.selected = !p.selected;
    },
    selectAllPages: (selected: boolean) => {
      for (const p of pages.value) p.selected = selected;
    },
    handleExportMergedPdf,
    handleExportSplitZip,
    handleCancel,
    handleRetryFailedAction: () => {
      base.clearError();
      if (lastFailed) void lastFailed();
    },
    handleClearAll,
  };
}
