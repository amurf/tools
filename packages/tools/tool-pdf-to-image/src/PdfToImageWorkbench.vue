<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import {
  detectDeviceProfile,
  evaluateGuardrails,
  formatByteSize,
  getToolById,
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
import PdfToImageInspector from './PdfToImageInspector.vue';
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

interface PageCardItem {
  readonly pageNumber: number;
  readonly widthPt: number;
  readonly heightPt: number;
  readonly rotation: QuarterTurnDegrees;
  selected: boolean;
  thumbnailUrl: string;
}

const tool = getToolById('pdf-to-image');
const session = useToolSession();

const shortcutsList: readonly ShortcutDisplayItem[] = [
  { keys: '⌘/Ctrl + A', label: 'Select all pages' },
  { keys: '⌘/Ctrl + S', label: 'Export selected pages' },
  { keys: '← / →', label: 'Previous / next page' },
  { keys: 'P', label: 'Toggle Pages / Preview' },
  { keys: 'Esc', label: 'Cancel / exit preview / clear selection' },
  { keys: '?', label: 'Toggle shortcuts' },
];

const viewModeOptions: readonly SegmentedOption[] = [
  { value: 'grid', label: 'Pages' },
  { value: 'preview', label: 'Preview' },
];

const pdfBytes = shallowRef<Uint8Array | null>(null);
const sourceFileName = ref('');
const inputBytes = ref(0);
const pages = ref<PageCardItem[]>([]);
const activePageNumber = ref(1);
const viewMode = ref<'grid' | 'preview'>('grid');

// Output settings
const format = ref<PdfImageFormat>('png');
const dpi = ref<PdfRenderDpi>(150);
const quality = ref(88);
const transparentBackground = ref(false);

// Range input state
const rangeText = ref('');
const rangeError = ref('');

// Preview state
const previewUrl = ref('');
const previewLoading = ref(false);

// UI & processing state
const mobileInspectorOpen = ref(false);
const showShortcuts = ref(false);
const processing = ref(false);
const processingProgress = ref<number | null>(null);
const statusLabel = ref('Working locally…');

const exportedUrl = ref('');
const exportedName = ref('');
const exportedFile = shallowRef<File | null>(null);
const downloadAnchorRef = shallowRef<HTMLAnchorElement | null>(null);

const guardrailWarnings = ref<readonly GuardrailWarning[]>([]);
const guardrailAccepted = ref(false);
const errorMessage = ref('');
const errorCode = ref<PdfToImageErrorCode | ''>('');
const showDiagnostics = ref(false);
const toastMessage = ref('');

let cancelFlag = false;
let activeAbort: AbortController | null = null;
let previewAbort: AbortController | null = null;
let lastFailedAction: (() => Promise<void>) | null = null;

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

function triggerBrowserDownload(url: string, filename: string): void {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}

const isMobileDevice = computed<boolean>(() => detectDeviceProfile().isMobile);

const selectedPageNumbers = computed<readonly number[]>(() =>
  pages.value.filter((p) => p.selected).map((p) => p.pageNumber),
);

const activePage = computed<PageCardItem | null>(
  () => pages.value.find((p) => p.pageNumber === activePageNumber.value) ?? pages.value[0] ?? null,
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
  const dims = activeDimensions.value;
  return dims ? `${fmt} · ${dims.width}×${dims.height}` : `${fmt} · ${dpi.value} DPI`;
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
  const check = evaluateGuardrails({
    toolId: 'pdf-to-image',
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
    if (!blob || signal.aborted || viewMode.value !== 'preview') return;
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
  const file = files.find(
    (entry) => entry.type === 'application/pdf' || entry.name.toLowerCase().endsWith('.pdf'),
  );
  if (!file) return;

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
    if (cancelFlag || signal.aborted) return;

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
    if (!cancelFlag && !signal.aborted) {
      const classified =
        error instanceof PdfToImageError
          ? error
          : new PdfToImageError('RENDER_FAILED', 'Could not read this PDF locally.');
      // Reset partial state if no pages loaded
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

    if (cancelFlag || signal.aborted) return;

    const url = session.urls.create(result.blob);
    exportedUrl.value = url;
    exportedName.value = result.filename;
    exportedFile.value = new File([result.blob], result.filename, { type: result.mime });
    triggerBrowserDownload(url, result.filename);
    lastFailedAction = null;
    session.markClean();
    toastMessage.value =
      result.kind === 'zip'
        ? `Downloaded ${result.filename} (${result.pageCount} images, ${formatByteSize(result.blob.size)}).`
        : `Downloaded ${result.filename} (${formatByteSize(result.blob.size)}).`;
  } catch (error: unknown) {
    if (!cancelFlag && !signal.aborted) {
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
  toastMessage.value = 'PDF conversion cancelled.';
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

watch([format, dpi, quality, transparentBackground], () => {
  clearExport();
  if (viewMode.value === 'preview') {
    void loadActivePreview();
  }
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
      if (exportedUrl.value && downloadAnchorRef.value) {
        downloadAnchorRef.value.click();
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
</script>

<template>
  <!-- STAGE 1: Centered PDF Intake -->
  <section
    v-if="pages.length === 0"
    class="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center py-8"
  >
    <header class="mb-6 text-center">
      <h1 class="text-xl font-medium tracking-tight text-ink">
        {{ tool.name }}
      </h1>
      <p class="mt-1.5 text-sm leading-relaxed text-ink-secondary">
        Render PDF pages to high-DPI PNG, JPEG, or WebP images locally.
      </p>
    </header>

    <FileDropzone
      title="Drop a PDF to convert to images"
      formats="PDF"
      accept="application/pdf"
      button-label="Choose PDF"
      :disabled="processing"
      @files="handleFilesPicked"
    />

    <div
      v-if="errorMessage"
      role="alert"
      class="mt-4 w-full rounded-md border border-danger bg-surface-subtle px-3.5 py-2.5 text-xs text-ink"
    >
      <p class="font-medium text-danger">{{ errorMessage }}</p>
    </div>
  </section>

  <!-- STAGE 2: Page Selection Grid / Single-Page Preview + Output Inspector -->
  <section v-else class="flex w-full flex-1 flex-col gap-3.5 py-1">
    <header class="flex items-start justify-between gap-3 sm:items-center">
      <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
        <h1 class="shrink-0 text-sm font-medium tracking-tight text-ink">
          {{ tool.name }}
        </h1>
        <span class="hidden h-3.5 w-px shrink-0 bg-border sm:inline-block" aria-hidden="true" />
        <p class="w-full truncate font-mono text-xs text-ink-secondary tabular-nums sm:w-auto">
          {{ pages.length }} {{ pages.length === 1 ? 'page' : 'pages' }} ·
          {{ formatByteSize(inputBytes) }} · {{ selectedPageNumbers.length }} selected
        </p>
      </div>

      <div class="flex shrink-0 items-center gap-1.5">
        <SegmentedControl
          :model-value="viewMode"
          :options="viewModeOptions"
          label="PDF view mode"
          compact
          @update:model-value="setViewMode"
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
      <div class="flex flex-wrap items-center gap-1.5">
        <template v-if="errorCode === 'WEBP_OFFLINE_UNAVAILABLE'">
          <SuiteButton variant="outline" compact @click="switchFormatFromOfflineFallback('png')">
            Switch to PNG
          </SuiteButton>
          <SuiteButton variant="outline" compact @click="switchFormatFromOfflineFallback('jpeg')">
            Switch to JPEG
          </SuiteButton>
        </template>
        <SuiteButton v-else variant="outline" compact @click="handleRetryFailedAction">
          Retry
        </SuiteButton>
      </div>
    </div>

    <div v-if="showDiagnostics">
      <DiagnosticsBanner
        variant="error"
        :input="{
          toolId: 'pdf-to-image',
          errorCode: errorCode || 'PDF_TO_IMAGE_FAILED',
          message: errorMessage,
          fileMime: 'application/pdf',
          fileSizeBytes: inputBytes,
        }"
        @dismiss="showDiagnostics = false"
      />
    </div>

    <div class="flex flex-1 flex-col gap-4 md:flex-row">
      <!-- Main Stage: Thumbnail Grid OR Single-Page Zoomable Preview -->
      <div class="flex min-w-0 flex-1 flex-col gap-3">
        <!-- SINGLE-PAGE ZOOMABLE PREVIEW -->
        <div v-if="viewMode === 'preview' && activePage" class="flex flex-1 flex-col gap-2.5">
          <div
            class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-xs"
          >
            <div class="flex items-center gap-2 font-mono tabular-nums">
              <span class="font-medium text-ink">
                Page {{ activePage.pageNumber }} of {{ pages.length }}
              </span>
              <span v-if="activeDimensions" class="text-ink-muted">
                {{ activeDimensions.width }} × {{ activeDimensions.height }} px
              </span>
            </div>
            <div class="flex flex-wrap items-center gap-1.5">
              <SuiteButton
                variant="outline"
                compact
                :disabled="activePageNumber <= 1"
                @click="activePageNumber = Math.max(1, activePageNumber - 1)"
              >
                Prev
              </SuiteButton>
              <SuiteButton
                variant="outline"
                compact
                :disabled="activePageNumber >= pages.length"
                @click="activePageNumber = Math.min(pages.length, activePageNumber + 1)"
              >
                Next
              </SuiteButton>
              <SuiteButton
                :variant="activePage.selected ? 'primary' : 'outline'"
                compact
                @click="togglePageSelected(activePage.pageNumber)"
              >
                {{ activePage.selected ? 'Selected' : 'Select page' }}
              </SuiteButton>
            </div>
          </div>

          <StagePreviewFrame
            :original-label="`Page ${activePage.pageNumber}`"
            :processed-label="previewMetaLabel"
            :processed-url="previewUrl"
            :alt="`Preview of page ${activePage.pageNumber}`"
            :compare-enabled="false"
          >
            <p class="font-mono text-xs text-ink-secondary">
              {{ previewLoading ? 'Rendering page preview…' : 'No preview available' }}
            </p>
          </StagePreviewFrame>
        </div>

        <!-- LAZY THUMBNAIL GRID -->
        <ul
          v-else
          aria-label="PDF pages"
          class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"
        >
          <li
            v-for="page in pages"
            :key="page.pageNumber"
            class="group flex flex-col rounded-lg border bg-surface p-2 transition-colors"
            :class="
              page.selected
                ? 'border-accent'
                : 'border-border hover:border-border-strong opacity-80'
            "
          >
            <div class="mb-1.5 flex items-center justify-between gap-1 text-xs">
              <label
                class="suite-touch-target inline-flex items-center gap-1.5 font-mono text-ink tabular-nums cursor-pointer md:min-h-7"
              >
                <input
                  type="checkbox"
                  :checked="page.selected"
                  :aria-label="`Select page ${page.pageNumber}`"
                  class="h-4 w-4 accent-accent cursor-pointer"
                  @change="togglePageSelected(page.pageNumber)"
                />
                <span>{{ page.pageNumber }}</span>
              </label>
              <span class="truncate font-mono text-[11px] text-ink-muted tabular-nums">
                {{ getPageDimensions(page).width }}×{{ getPageDimensions(page).height }}
              </span>
            </div>

            <button
              type="button"
              :aria-pressed="page.selected"
              :aria-label="`Toggle selection for page ${page.pageNumber}`"
              class="suite-checker-backdrop flex aspect-[3/4] w-full items-center justify-center overflow-hidden rounded border border-border p-1 cursor-pointer"
              @click="togglePageSelected(page.pageNumber)"
            >
              <img
                v-if="page.thumbnailUrl"
                :src="page.thumbnailUrl"
                :alt="`Thumbnail of page ${page.pageNumber}`"
                class="max-h-full max-w-full object-contain"
              />
              <span v-else class="font-mono text-xs text-ink-muted">Rendering…</span>
            </button>

            <div
              class="mt-2 flex items-center justify-end transition-opacity"
              :class="
                page.pageNumber === activePageNumber
                  ? 'opacity-100'
                  : 'opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100'
              "
            >
              <button
                type="button"
                :aria-label="`Preview page ${page.pageNumber}`"
                class="inline-flex min-h-11 items-center justify-center rounded border border-border px-2.5 text-xs text-ink-secondary hover:bg-surface-subtle hover:text-ink cursor-pointer md:min-h-7"
                @click="openPreviewForPage(page.pageNumber)"
              >
                Preview
              </button>
            </div>
          </li>
        </ul>

        <!-- Pinned mobile bottom bar / crisp desktop action bar -->
        <div
          class="sticky bottom-0 z-20 -mx-4 border-t border-border-strong bg-surface px-4 py-3 md:static md:mx-0 md:rounded-lg md:border md:border-border md:p-2.5"
        >
          <ActionExportBar
            :share-file="exportedFile"
            clear-label="Wipe"
            :disabled="processing"
            @clear="handleWipe"
          >
            <SuiteButton
              variant="primary"
              :disabled="processing || blockedByGuardrail || selectedPageNumbers.length === 0"
              shortcut="⌘S"
              @click="handleExport"
            >
              {{ exportButtonLabel }}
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
            Hidden image download
          </a>
        </div>
      </div>

      <!-- Desktop 268px Inspector / Mobile Bottom Sheet -->
      <PdfToImageInspector
        v-model:mobile-open="mobileInspectorOpen"
        v-model:format="format"
        v-model:dpi="dpi"
        v-model:quality="quality"
        v-model:transparent-background="transparentBackground"
        v-model:range-text="rangeText"
        :range-error
        :active-page-number
        :active-dimensions
        :selected-count="selectedPageNumbers.length"
        :total-pages="pages.length"
        :disabled="processing"
        @apply-range="handleApplyRange"
        @select-all="selectAllPages"
        @clear-selection="clearPageSelection"
        @replace-file="handleFilesPicked"
      />
    </div>

    <SuiteToast :message="toastMessage" tone="success" @dismiss="toastMessage = ''" />
  </section>
</template>
