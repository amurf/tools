<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import {
  detectDeviceProfile,
  evaluateGuardrails,
  formatByteSize,
  getToolById,
  loadHtmlImage,
  toExactArrayBuffer,
  triggerBrowserDownload,
  type GuardrailWarning,
} from '@suite/core';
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

interface PageDisplayItem {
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

const tool = getToolById('pdf');
const session = useToolSession();

const shortcutsList: readonly ShortcutDisplayItem[] = [
  { keys: 'B', label: 'Toggle Redact mode' },
  { keys: '← / →', label: 'Select previous / next page' },
  { keys: 'R', label: 'Rotate active page 90°' },
  { keys: '⌘/Ctrl + S', label: 'Export PDF' },
  { keys: 'Esc', label: 'Exit Redact / cancel' },
  { keys: '?', label: 'Toggle shortcuts' },
];

const sources = new Map<string, PdfSourceAsset>();
const totalInputBytes = ref(0);
const pages = ref<PageDisplayItem[]>([]);
const activeIndex = ref(0);
const dragSourceIndex = ref<number | null>(null);

// Redaction & flattening state
const redactMode = ref(false);
const flattenAllPages = ref(false);
const redactCanvasRef = ref<HTMLCanvasElement | null>(null);
const redactPreviewImage = shallowRef<HTMLImageElement | null>(null);
const redactPreviewUrl = ref('');
const redactLoading = ref(false);
const draftBox = ref<RedactionBox | null>(null);
let redactDragStart: { readonly x: number; readonly y: number } | null = null;

const stripMetadata = ref(true);
const mobileInspectorOpen = ref(false);
const showAdvanced = ref(false);
const showShortcuts = ref(false);

const pdfModeOptions: readonly SegmentedOption[] = [
  { value: 'organize', label: 'Organize' },
  { value: 'redact', label: 'Redact' },
];

function setPdfMode(next: string): void {
  redactMode.value = next === 'redact';
}

const processing = ref(false);
const processingProgress = ref<number | null>(null);
const statusLabel = ref('Working locally…');

const exportedUrl = ref('');
const exportedName = ref('');
const exportedFile = shallowRef<File | null>(null);
const exportSummary = ref('');
const exportedKind = ref<'merged' | 'subset' | 'split' | null>(null);

const guardrailWarnings = ref<readonly GuardrailWarning[]>([]);
const guardrailAccepted = ref(false);
const errorMessage = ref('');
const showDiagnostics = ref(false);
const toastMessage = ref('');

const downloadAnchorRef = shallowRef<HTMLAnchorElement | null>(null);

let cancelFlag = false;
let activeAbort: AbortController | null = null;
let lastFailedAction: (() => Promise<void>) | null = null;
let idSeq = 0;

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

function clearExport(): void {
  if (exportedUrl.value) {
    session.urls.revoke(exportedUrl.value);
    exportedUrl.value = '';
  }
  exportedName.value = '';
  exportedFile.value = null;
  exportSummary.value = '';
  exportedKind.value = null;
}

function releaseRedactCanvas(): void {
  if (redactPreviewUrl.value) {
    session.urls.revoke(redactPreviewUrl.value);
    redactPreviewUrl.value = '';
  }
  redactPreviewImage.value = null;
  const canvas = redactCanvasRef.value;
  if (canvas) {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function drawRedactCanvas(): void {
  const canvas = redactCanvasRef.value;
  const img = redactPreviewImage.value;
  const page = activePage.value;
  if (!canvas || !img || !page) return;
  if (img.naturalWidth <= 0 || img.naturalHeight <= 0) return;

  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  // Draw committed solid black redaction boxes
  ctx.fillStyle = '#000000';
  for (const box of page.redactions) {
    ctx.fillRect(
      box.x * canvas.width,
      box.y * canvas.height,
      box.width * canvas.width,
      box.height * canvas.height,
    );
  }

  // Draw live drag box preview
  const live = draftBox.value;
  if (live) {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.85)';
    ctx.fillRect(
      live.x * canvas.width,
      live.y * canvas.height,
      live.width * canvas.width,
      live.height * canvas.height,
    );
    ctx.strokeStyle = '#fafafa';
    ctx.lineWidth = 2;
    ctx.strokeRect(
      live.x * canvas.width,
      live.y * canvas.height,
      live.width * canvas.width,
      live.height * canvas.height,
    );
  }
}

async function loadRedactPreview(): Promise<void> {
  if (!redactMode.value) {
    releaseRedactCanvas();
    return;
  }
  const page = activePage.value;
  if (!page) return;
  const asset = sources.get(page.sourceId);
  if (!asset) return;

  releaseRedactCanvas();
  redactLoading.value = true;
  const signal = beginAbortableOp();
  try {
    const blob = await renderPdfPagePreview(asset, page, signal);
    if (!blob || !redactMode.value) return;
    const url = session.urls.create(blob);
    redactPreviewUrl.value = url;
    const img = await loadHtmlImage(url);
    if (!img || !redactMode.value) return;
    redactPreviewImage.value = img;
    await nextTick();
    drawRedactCanvas();
  } catch {
    errorMessage.value = 'Could not render page preview for redaction.';
  } finally {
    redactLoading.value = false;
  }
}

function getNormalizedCanvasPoint(event: PointerEvent): { x: number; y: number } | null {
  const canvas = redactCanvasRef.value;
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return {
    x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
    y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
  };
}

function onRedactPointerDown(event: PointerEvent): void {
  const pt = getNormalizedCanvasPoint(event);
  if (!pt) return;
  redactDragStart = pt;
  draftBox.value = { id: 'draft', x: pt.x, y: pt.y, width: 0, height: 0 };
  redactCanvasRef.value?.setPointerCapture(event.pointerId);
}

function onRedactPointerMove(event: PointerEvent): void {
  if (!redactDragStart) return;
  const pt = getNormalizedCanvasPoint(event);
  if (!pt) return;
  draftBox.value = {
    id: 'draft',
    x: Math.min(redactDragStart.x, pt.x),
    y: Math.min(redactDragStart.y, pt.y),
    width: Math.abs(pt.x - redactDragStart.x),
    height: Math.abs(pt.y - redactDragStart.y),
  };
  drawRedactCanvas();
}

function onRedactPointerUp(event: PointerEvent): void {
  if (!redactDragStart) return;
  const pt = getNormalizedCanvasPoint(event);
  const start = redactDragStart;
  redactDragStart = null;
  draftBox.value = null;

  const page = activePage.value;
  if (pt && page) {
    const width = Math.abs(pt.x - start.x);
    const height = Math.abs(pt.y - start.y);
    if (width >= 0.01 && height >= 0.01) {
      page.redactions = [
        ...page.redactions,
        {
          id: `rd-${++idSeq}`,
          x: Math.min(start.x, pt.x),
          y: Math.min(start.y, pt.y),
          width,
          height,
        },
      ];
      clearExport();
      session.markDirty();
    }
  }
  drawRedactCanvas();
}

function handleUndoRedaction(): void {
  const page = activePage.value;
  if (!page || page.redactions.length === 0) return;
  page.redactions = page.redactions.slice(0, -1);
  clearExport();
  drawRedactCanvas();
}

function handleClearPageRedactions(): void {
  const page = activePage.value;
  if (!page || page.redactions.length === 0) return;
  page.redactions = [];
  clearExport();
  drawRedactCanvas();
}

function openRedactForPage(index: number): void {
  activeIndex.value = index;
  redactMode.value = true;
}

function evaluateCurrentGuardrails(): void {
  const check = evaluateGuardrails({
    toolId: 'pdf',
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
      if (cancelFlag) break;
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

    if (addedPageCount === 0 && !cancelFlag) {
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
      if (cancelFlag) break;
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
          processingProgress.value = Math.round((renderedCount / Math.max(1, totalPdfPages)) * 100);
        },
        { shouldCancel: () => cancelFlag, signal },
      );
    }
    lastFailedAction = null;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (/encrypt|password/i.test(msg)) {
      errorMessage.value = msg;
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

function onDragStart(index: number): void {
  dragSourceIndex.value = index;
}

function onDropOnPage(targetIndex: number): void {
  if (dragSourceIndex.value !== null && dragSourceIndex.value !== targetIndex) {
    handleMovePage(dragSourceIndex.value, targetIndex);
  }
  dragSourceIndex.value = null;
}

function rotationClass(rotation: 0 | 90 | 180 | 270): string {
  if (rotation === 90) return 'rotate-90';
  if (rotation === 180) return 'rotate-180';
  if (rotation === 270) return '-rotate-90';
  return '';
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
  statusLabel.value = hasFlattening
    ? 'Rasterizing & flattening redacted pages…'
    : 'Building PDF locally…';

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
    if (cancelFlag) return;

    const blob = new Blob([toExactArrayBuffer(outBytes)], { type: 'application/pdf' });
    const filename = hasFlattening
      ? 'redacted-document.pdf'
      : subset && subset.length > 0
        ? 'extracted-pages.pdf'
        : 'organized-document.pdf';
    const url = session.urls.create(blob);
    exportedUrl.value = url;
    exportedName.value = filename;
    exportedKind.value = subset && subset.length > 0 ? 'subset' : 'merged';
    exportedFile.value = new File([blob], filename, { type: 'application/pdf' });
    exportSummary.value = `Ready: ${filename} (${targetPages.length} ${targetPages.length === 1 ? 'page' : 'pages'}, ${formatByteSize(blob.size)})${hasFlattening ? ' · Flattened & text destroyed' : ''}${stripMetadata.value ? ' · Info & XMP stripped' : ''}.`;
    triggerBrowserDownload(url, filename);
    lastFailedAction = null;
    session.markClean();
    toastMessage.value = `Downloaded ${filename} (${formatByteSize(blob.size)}).`;
  } catch {
    if (!cancelFlag) {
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
    if (cancelFlag) return;

    const filename = 'split-pdfs.zip';
    const url = session.urls.create(blob);
    exportedUrl.value = url;
    exportedName.value = filename;
    exportedKind.value = 'split';
    exportedFile.value = new File([blob], filename, { type: 'application/zip' });
    exportSummary.value = `Ready: ${filename} (${filenames.length} PDF files, ${formatByteSize(blob.size)}).`;
    triggerBrowserDownload(url, filename);
    lastFailedAction = null;
    session.markClean();
    toastMessage.value = `Downloaded ${filename} (${filenames.length} PDFs).`;
  } catch {
    if (!cancelFlag) {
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
  toastMessage.value = 'PDF operation cancelled.';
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
  activeAbort?.abort();
  activeAbort = null;
  lastFailedAction = null;
  processing.value = false;
  processingProgress.value = null;
  redactMode.value = false;
  flattenAllPages.value = false;
  releaseRedactCanvas();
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
  session.urls.revokeAll();
  session.markClean();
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
  releaseRedactCanvas();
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
      if (exportedUrl.value && exportedKind.value === 'merged' && downloadAnchorRef.value) {
        downloadAnchorRef.value.click();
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
</script>

<template>
  <!-- STAGE 1: Centered dropzone -->
  <section
    v-if="pages.length === 0"
    class="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center py-8"
  >
    <header class="mb-6 text-center">
      <h1 class="text-xl font-medium tracking-tight text-ink">
        {{ tool.name }}
      </h1>
      <p class="mt-1.5 text-sm leading-relaxed text-ink-secondary">
        Merge, reorder, rotate, split, strip metadata, and permanently rasterize-redact PDFs.
      </p>
    </header>

    <FileDropzone
      title="Drop PDFs or images to organize or redact"
      formats="PDF · JPEG · PNG"
      accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
      multiple
      button-label="Choose PDFs or images"
      @files="handleFilesPicked"
    />

    <p
      v-if="errorMessage"
      role="alert"
      class="mt-3 w-full rounded-md border border-danger bg-surface-subtle px-3.5 py-2.5 text-center text-xs font-medium text-danger"
    >
      {{ errorMessage }}
    </p>
  </section>

  <!-- STAGE 2: Visual Thumbnail Grid / Interactive Redact Stage + Inspector -->
  <section v-else class="flex w-full flex-1 flex-col gap-3.5 py-1">
    <header class="flex items-start justify-between gap-3 sm:items-center">
      <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
        <h1 class="shrink-0 text-sm font-medium tracking-tight text-ink">
          {{ tool.name }}
        </h1>
        <span class="hidden h-3.5 w-px shrink-0 bg-border sm:inline-block" aria-hidden="true" />
        <p class="w-full truncate font-mono text-xs text-ink-secondary tabular-nums sm:w-auto">
          {{ pages.length }} {{ pages.length === 1 ? 'page' : 'pages' }} ·
          {{ formatByteSize(totalInputBytes) }}
          <span v-if="totalRedactionCount > 0" class="text-ink">
            · {{ totalRedactionCount }} redaction {{ totalRedactionCount === 1 ? 'box' : 'boxes' }}
          </span>
          <span v-if="selectedPages.length > 0"> · {{ selectedPages.length }} selected</span>
        </p>
      </div>

      <div class="flex shrink-0 items-center gap-1.5">
        <SegmentedControl
          :model-value="redactMode ? 'redact' : 'organize'"
          :options="pdfModeOptions"
          label="PDF workspace mode"
          compact
          @update:model-value="setPdfMode"
        />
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
      @cancel="handleCancel"
      @override="guardrailAccepted = true"
    />

    <div
      v-if="errorMessage"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-danger bg-surface-subtle px-3.5 py-2.5 text-xs text-ink"
    >
      <p class="font-medium text-danger">{{ errorMessage }}</p>
      <SuiteButton variant="outline" compact @click="handleRetryFailedAction"> Retry </SuiteButton>
    </div>

    <div v-if="showDiagnostics">
      <DiagnosticsBanner
        variant="error"
        :input="{
          toolId: 'pdf',
          errorCode: 'PDF_FAILED',
          message: errorMessage,
          fileMime: 'application/pdf',
          fileSizeBytes: totalInputBytes,
        }"
        @dismiss="showDiagnostics = false"
      />
    </div>

    <div class="flex flex-1 flex-col gap-4 md:flex-row">
      <!-- Main stage: Redact canvas OR Thumbnail grid -->
      <div class="flex min-w-0 flex-1 flex-col gap-3">
        <!-- REDACT MODE STAGE -->
        <div
          v-if="redactMode && activePage"
          class="flex flex-1 flex-col rounded-lg border border-border-strong bg-surface"
        >
          <div
            class="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2 text-xs"
          >
            <div class="flex items-center gap-2">
              <span class="font-medium text-ink">
                Redacting Page {{ activeIndex + 1 }} of {{ pages.length }}
              </span>
              <span class="font-mono text-ink-muted">
                ({{ activePage.redactions.length }}
                {{ activePage.redactions.length === 1 ? 'box' : 'boxes' }})
              </span>
            </div>
            <div class="flex flex-wrap items-center gap-1.5">
              <SuiteButton
                variant="outline"
                compact
                :disabled="activeIndex === 0"
                @click="activeIndex = Math.max(0, activeIndex - 1)"
              >
                Prev
              </SuiteButton>
              <SuiteButton
                variant="outline"
                compact
                :disabled="activeIndex >= pages.length - 1"
                @click="activeIndex = Math.min(pages.length - 1, activeIndex + 1)"
              >
                Next
              </SuiteButton>
              <SuiteButton
                variant="outline"
                compact
                :disabled="activePage.redactions.length === 0"
                @click="handleUndoRedaction"
              >
                Undo box
              </SuiteButton>
              <SuiteButton
                variant="ghost"
                compact
                :disabled="activePage.redactions.length === 0"
                @click="handleClearPageRedactions"
              >
                Clear boxes
              </SuiteButton>
            </div>
          </div>

          <div
            class="suite-checker-backdrop flex min-h-80 flex-1 items-center justify-center overflow-auto p-4"
          >
            <p v-if="redactLoading" class="font-mono text-xs text-ink-secondary">
              Rendering page for redaction…
            </p>
            <canvas
              v-else
              ref="redactCanvasRef"
              role="img"
              :aria-label="`Redaction canvas for page ${activeIndex + 1}`"
              class="max-h-[60dvh] max-w-full cursor-crosshair touch-none rounded border border-border bg-white"
              @pointerdown="onRedactPointerDown"
              @pointermove="onRedactPointerMove"
              @pointerup="onRedactPointerUp"
              @pointercancel="onRedactPointerUp"
            />
          </div>

          <p class="border-t border-border px-3 py-2 text-xs text-ink-secondary">
            Drag to draw solid black redaction boxes. On export, redacted pages are rasterized and
            flattened so underlying text is permanently destroyed.
          </p>
        </div>

        <!-- PAGE THUMBNAIL GRID -->
        <ul
          v-else
          aria-label="PDF pages"
          class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"
        >
          <li
            v-for="(page, idx) in pages"
            :key="page.id"
            draggable="true"
            class="group flex flex-col rounded-lg border bg-surface p-2 transition-colors"
            :class="
              idx === activeIndex ? 'border-accent' : 'border-border hover:border-border-strong'
            "
            @click="activeIndex = idx"
            @dragstart="onDragStart(idx)"
            @dragover.prevent
            @drop.prevent="onDropOnPage(idx)"
          >
            <div class="mb-1.5 flex items-center justify-between gap-2 text-xs">
              <label
                class="inline-flex items-center gap-1.5 font-mono text-ink tabular-nums cursor-pointer"
              >
                <input
                  type="checkbox"
                  :checked="page.selected"
                  :aria-label="`Select page ${idx + 1}`"
                  class="h-3.5 w-3.5 accent-accent cursor-pointer"
                  @change="togglePageSelected(idx)"
                />
                <span>{{ idx + 1 }}</span>
              </label>
              <span class="truncate font-mono text-[11px] text-ink-muted">
                <template v-if="page.redactions.length > 0">
                  {{ page.redactions.length }} redacted
                </template>
                <template v-else-if="page.rotation > 0">{{ page.rotation }}°</template>
              </span>
            </div>

            <div
              class="suite-checker-backdrop flex aspect-[3/4] items-center justify-center overflow-hidden rounded border border-border p-1"
            >
              <img
                v-if="page.thumbnailUrl"
                :src="page.thumbnailUrl"
                :alt="`Page ${idx + 1} from ${page.sourceName}`"
                class="max-h-full max-w-full object-contain transition-transform"
                :class="rotationClass(page.rotation)"
              />
              <span v-else class="font-mono text-xs text-ink-muted">Rendering…</span>
            </div>

            <!-- Quiet hover/focus/active-revealed card action row -->
            <div
              class="mt-2 flex flex-wrap items-center justify-between gap-1 transition-opacity"
              :class="
                idx === activeIndex
                  ? 'opacity-100'
                  : 'opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100'
              "
            >
              <div class="flex items-center gap-1">
                <button
                  type="button"
                  :disabled="idx === 0"
                  :aria-label="`Move page ${idx + 1} earlier`"
                  class="inline-flex min-h-11 min-w-9 items-center justify-center rounded border border-border text-xs text-ink-secondary hover:bg-surface-subtle hover:text-ink cursor-pointer disabled:opacity-30 md:min-h-7 md:min-w-7"
                  @click.stop="handleMovePage(idx, idx - 1)"
                >
                  ←
                </button>
                <button
                  type="button"
                  :disabled="idx === pages.length - 1"
                  :aria-label="`Move page ${idx + 1} later`"
                  class="inline-flex min-h-11 min-w-9 items-center justify-center rounded border border-border text-xs text-ink-secondary hover:bg-surface-subtle hover:text-ink cursor-pointer disabled:opacity-30 md:min-h-7 md:min-w-7"
                  @click.stop="handleMovePage(idx, idx + 1)"
                >
                  →
                </button>
              </div>
              <div class="flex items-center gap-1">
                <button
                  type="button"
                  :aria-label="`Redact page ${idx + 1}`"
                  class="inline-flex min-h-11 items-center justify-center rounded border border-border px-2 text-xs text-ink-secondary hover:bg-surface-subtle hover:text-ink cursor-pointer md:min-h-7"
                  @click.stop="openRedactForPage(idx)"
                >
                  Redact
                </button>
                <button
                  type="button"
                  :aria-label="`Rotate page ${idx + 1} 90 degrees`"
                  class="inline-flex min-h-11 min-w-9 items-center justify-center rounded border border-border px-1.5 text-xs text-ink-secondary hover:bg-surface-subtle hover:text-ink cursor-pointer md:min-h-7 md:min-w-7"
                  @click.stop="handleRotatePage(idx)"
                >
                  ↻
                </button>
                <button
                  type="button"
                  :aria-label="`Delete page ${idx + 1}`"
                  class="inline-flex min-h-11 min-w-9 items-center justify-center rounded border border-border px-1.5 text-xs text-danger hover:bg-surface-subtle cursor-pointer md:min-h-7 md:min-w-7"
                  @click.stop="handleDeletePage(idx)"
                >
                  ×
                </button>
              </div>
            </div>
          </li>
        </ul>

        <!-- Pinned mobile bottom bar / clean desktop action bar -->
        <div
          class="sticky bottom-0 z-20 -mx-4 border-t border-border-strong bg-surface px-4 py-3 md:static md:mx-0 md:rounded-lg md:border md:border-border md:p-2.5"
        >
          <ActionExportBar
            :download-url="exportedUrl"
            :download-name="exportedName"
            download-label="Download last export"
            :share-file="exportedFile"
            clear-label="Reset"
            :disabled="processing"
            @clear="handleClearAll"
          >
            <SuiteButton
              variant="primary"
              :disabled="processing || blockedByGuardrail"
              shortcut="⌘S"
              @click="handleExportMergedPdf()"
            >
              {{
                flattenAllPages || totalRedactionCount > 0
                  ? `Export Flattened PDF (${pages.length})`
                  : `Export PDF (${pages.length})`
              }}
            </SuiteButton>
            <SuiteButton
              v-if="selectedPages.length > 0"
              variant="outline"
              :disabled="processing || blockedByGuardrail"
              @click="handleExportMergedPdf(selectedPages)"
            >
              Extract selected ({{ selectedPages.length }})
            </SuiteButton>
            <SuiteButton
              v-if="pages.length > 1"
              variant="outline"
              :disabled="processing || blockedByGuardrail"
              @click="handleExportSplitZip"
            >
              Split to ZIP
            </SuiteButton>
          </ActionExportBar>
          <a
            v-if="exportedUrl"
            ref="downloadAnchorRef"
            :href="exportedUrl"
            :download="exportedName"
            class="sr-only"
            tabindex="-1"
            aria-hidden="true"
          >
            Hidden PDF download
          </a>
        </div>
      </div>

      <!-- Desktop 268px Inspector / Mobile Bottom Sheet -->
      <InspectorPanel v-model:mobile-open="mobileInspectorOpen" title="PDF Options" collapsible>
        <SuiteSwitch v-model="stripMetadata" label="Strip metadata" />

        <div class="py-2">
          <button
            type="button"
            :aria-expanded="showAdvanced"
            class="flex w-full items-center justify-between py-1 text-xs text-ink-secondary hover:text-ink cursor-pointer"
            @click="showAdvanced = !showAdvanced"
          >
            <span>Advanced (flatten, select)</span>
            <span class="font-mono text-[11px] text-ink-muted" aria-hidden="true">
              {{ showAdvanced ? '▾' : '▸' }}
            </span>
          </button>

          <div v-if="showAdvanced" class="mt-2 space-y-2">
            <SuiteSwitch
              v-model="flattenAllPages"
              label="Flatten all pages"
              description="Rasterizes every page into an image-only PDF with zero selectable text."
            />

            <div class="space-y-1.5 pt-1">
              <span class="block text-[11px] font-medium text-ink-secondary">Page selection</span>
              <div class="flex gap-1.5">
                <SuiteButton variant="outline" compact class="flex-1" @click="selectAllPages(true)">
                  Select all
                </SuiteButton>
                <SuiteButton
                  variant="outline"
                  compact
                  class="flex-1"
                  @click="selectAllPages(false)"
                >
                  Deselect
                </SuiteButton>
              </div>
            </div>
          </div>
        </div>

        <div class="py-2.5">
          <FileDropzone
            title="Append PDFs or images"
            accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
            multiple
            compact
            button-label="Add files"
            :disabled="processing"
            @files="handleFilesPicked"
          />
          <p class="mt-2.5 text-[11px] leading-relaxed text-ink-muted">
            Redacted pages are automatically rasterized on export so underlying text is destroyed.
          </p>
        </div>
      </InspectorPanel>
    </div>

    <SuiteToast :message="toastMessage" tone="success" @dismiss="toastMessage = ''" />
  </section>
</template>
