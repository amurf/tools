<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { computed, ref, shallowRef } from 'vue';
import {
  detectDeviceProfile,
  evaluateGuardrails,
  getToolById,
  type GuardrailWarning,
} from '@suite/core';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  InspectorPanel,
  isPrimaryModifier,
  ProcessingGuardrailStrip,
  ShortcutsPopover,
  SuiteButton,
  SuiteSwitch,
  SuiteToast,
  useKeyboardShortcuts,
  useToolSession,
  type ShortcutDisplayItem,
} from '@suite/ui';
import {
  buildOrganizedPdf,
  buildSplitPdfZip,
  getPdfPageCount,
  movePageItem,
  renderImageThumbnail,
  renderPdfThumbnailsSequential,
  rotatePageDegrees,
  type PdfPageItem,
  type PdfSourceAsset,
} from './pdf-engine.ts';

interface PageDisplayItem {
  readonly id: string;
  readonly sourceId: string;
  readonly sourceName: string;
  readonly sourceKind: 'pdf' | 'jpeg' | 'png';
  readonly sourcePageIndex: number;
  rotation: 0 | 90 | 180 | 270;
  selected: boolean;
  redactions: PdfPageItem['redactions'];
  thumbnailUrl: string;
}

const tool = getToolById('pdf');
const session = useToolSession();

const shortcutsList: readonly ShortcutDisplayItem[] = [
  { keys: '← / →', label: 'Select previous / next page' },
  { keys: 'R', label: 'Rotate active page 90°' },
  { keys: '⌘/Ctrl + S', label: 'Export PDF' },
  { keys: 'Esc', label: 'Cancel / close sheet' },
  { keys: '?', label: 'Toggle shortcuts' },
];

const sources = new Map<string, PdfSourceAsset>();
const totalInputBytes = ref(0);
const pages = ref<PageDisplayItem[]>([]);
const activeIndex = ref(0);
const dragSourceIndex = ref<number | null>(null);

const stripMetadata = ref(true);
const mobileInspectorOpen = ref(false);
const showShortcuts = ref(false);

const processing = ref(false);
const processingProgress = ref<number | null>(null);
const statusLabel = ref('Working locally…');

const exportedUrl = ref('');
const exportedName = ref('');
const exportedFile = shallowRef<File | null>(null);
const exportSummary = ref('');

const guardrailWarnings = ref<readonly GuardrailWarning[]>([]);
const guardrailAccepted = ref(false);
const errorMessage = ref('');
const showDiagnostics = ref(false);
const toastMessage = ref('');

const downloadAnchorRef = shallowRef<HTMLAnchorElement | null>(null);

let cancelFlag = false;
let idSeq = 0;

const selectedPages = computed(() => pages.value.filter((p) => p.selected));
const blockedByGuardrail = computed(
  () => guardrailWarnings.value.length > 0 && !guardrailAccepted.value,
);

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function clearExport(): void {
  if (exportedUrl.value) {
    session.urls.revoke(exportedUrl.value);
    exportedUrl.value = '';
  }
  exportedName.value = '';
  exportedFile.value = null;
  exportSummary.value = '';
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

  const newPdfTasks: {
    readonly sourceId: string;
    readonly bytes: Uint8Array;
    readonly pageIds: Map<number, string>;
  }[] = [];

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
      sources.set(sourceId, { id: sourceId, name: file.name, kind, bytes });
      totalInputBytes.value += file.size;

      if (isPdf) {
        const count = await getPdfPageCount(bytes);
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
        newPdfTasks.push({ sourceId, bytes, pageIds });
      } else {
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
      }
    }

    evaluateCurrentGuardrails();
    session.markDirty();

    // Render PDF thumbnails sequentially (concurrency = 1, <= 0.5 MP, ephemeral worker)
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
        { shouldCancel: () => cancelFlag },
      );
    }
  } catch {
    errorMessage.value =
      'Could not load PDF pages (if offline, download all tools in About while online).';
    showDiagnostics.value = true;
  } finally {
    processing.value = false;
    processingProgress.value = null;
  }
}

function handleRotatePage(index: number): void {
  const page = pages.value[index];
  if (!page) return;
  page.rotation = rotatePageDegrees(page.rotation);
  clearExport();
  session.markDirty();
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
  const targetPages = subset && subset.length > 0 ? subset : pages.value;
  if (targetPages.length === 0 || blockedByGuardrail.value || processing.value) return;

  clearExport();
  errorMessage.value = '';
  showDiagnostics.value = false;
  cancelFlag = false;
  processing.value = true;
  processingProgress.value = 0;
  statusLabel.value = 'Building PDF locally…';

  try {
    const outBytes = await buildOrganizedPdf(sources, targetPages, {
      stripMetadata: stripMetadata.value,
      onProgress: (pct) => {
        processingProgress.value = pct;
      },
      shouldCancel: () => cancelFlag,
    });
    if (cancelFlag) return;

    const blob = new Blob([toExactArrayBuffer(outBytes)], { type: 'application/pdf' });
    const filename = subset && subset.length > 0 ? 'extracted-pages.pdf' : 'organized-document.pdf';
    exportedUrl.value = session.urls.create(blob);
    exportedName.value = filename;
    exportedFile.value = new File([blob], filename, { type: 'application/pdf' });
    exportSummary.value = `Ready: ${filename} (${targetPages.length} ${targetPages.length === 1 ? 'page' : 'pages'}, ${formatSize(blob.size)})${stripMetadata.value ? ' · Info & XMP stripped' : ''}.`;
    session.markClean();
    toastMessage.value = `PDF ready (${filename}).`;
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
  const targetPages = selectedPages.value.length > 0 ? selectedPages.value : pages.value;
  if (targetPages.length === 0 || blockedByGuardrail.value || processing.value) return;

  clearExport();
  errorMessage.value = '';
  showDiagnostics.value = false;
  cancelFlag = false;
  processing.value = true;
  processingProgress.value = 0;
  statusLabel.value = 'Splitting PDFs into ZIP…';

  try {
    const { blob, filenames } = await buildSplitPdfZip(sources, targetPages, {
      stripMetadata: stripMetadata.value,
      onProgress: (pct) => {
        processingProgress.value = pct;
      },
      shouldCancel: () => cancelFlag,
    });
    if (cancelFlag) return;

    const filename = 'split-pdfs.zip';
    exportedUrl.value = session.urls.create(blob);
    exportedName.value = filename;
    exportedFile.value = new File([blob], filename, { type: 'application/zip' });
    exportSummary.value = `Ready: ${filename} (${filenames.length} PDF files, ${formatSize(blob.size)}).`;
    session.markClean();
    toastMessage.value = `Split into ${filenames.length} PDFs (ZIP ready).`;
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
  processing.value = false;
  processingProgress.value = null;
  toastMessage.value = 'PDF operation cancelled.';
}

function handleClearAll(): void {
  cancelFlag = true;
  processing.value = false;
  processingProgress.value = null;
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
      if (exportedUrl.value && downloadAnchorRef.value) {
        downloadAnchorRef.value.click();
      } else {
        void handleExportMergedPdf();
      }
    },
  },
  {
    id: 'escape',
    keys: 'Esc',
    label: 'Cancel / close sheet',
    allowInInput: true,
    match: (e) => e.key === 'Escape',
    handler: () => {
      if (processing.value) handleCancel();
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
    class="mx-auto flex w-full max-w-lg flex-1 flex-col items-center justify-center py-8"
  >
    <header class="mb-6 text-center">
      <h1 class="text-xl font-medium tracking-tight text-ink">
        {{ tool.name }}
      </h1>
      <p class="mt-2 text-sm leading-relaxed text-ink-secondary">
        {{ tool.summary }}
      </p>
    </header>

    <FileDropzone
      title="Drop PDFs or images to organize"
      description="Merge multiple PDFs, append JPEG/PNG images as pages, reorder, rotate, split, and strip metadata."
      formats="PDF, JPEG, PNG"
      accept="application/pdf,image/jpeg,image/png"
      multiple
      button-label="Choose PDFs or images"
      @files="handleFilesPicked"
    />
  </section>

  <!-- STAGE 2: Visual Thumbnail Grid + Inspector -->
  <section v-else class="flex w-full flex-1 flex-col gap-4 py-2">
    <header class="flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0">
        <h1 class="text-lg font-medium tracking-tight text-ink">
          {{ tool.name }}
        </h1>
        <p class="mt-0.5 font-mono text-xs text-ink-secondary">
          {{ pages.length }} {{ pages.length === 1 ? 'page' : 'pages' }} ·
          {{ formatSize(totalInputBytes) }}
          <span v-if="selectedPages.length > 0"> · {{ selectedPages.length }} selected</span>
        </p>
      </div>

      <div class="flex items-center gap-2">
        <SuiteButton
          variant="outline"
          compact
          class="md:hidden"
          @click="mobileInspectorOpen = true"
        >
          Export &amp; Options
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
      :status-label="statusLabel"
      :progress="processingProgress"
      :warnings="guardrailWarnings"
      :override-accepted="guardrailAccepted"
      @cancel="handleCancel"
      @override="guardrailAccepted = true"
    />

    <div
      v-if="errorMessage"
      role="alert"
      class="rounded-md border border-danger bg-surface-subtle px-3.5 py-2.5 text-xs font-medium text-danger"
    >
      {{ errorMessage }}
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
      <!-- Page thumbnail grid -->
      <div class="flex min-w-0 flex-1 flex-col gap-3">
        <ul aria-label="PDF pages" class="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <li
            v-for="(page, idx) in pages"
            :key="page.id"
            draggable="true"
            class="flex flex-col rounded-lg border bg-surface p-2.5"
            :class="
              idx === activeIndex ? 'border-accent' : 'border-border hover:border-border-strong'
            "
            @click="activeIndex = idx"
            @dragstart="onDragStart(idx)"
            @dragover.prevent
            @drop.prevent="onDropOnPage(idx)"
          >
            <div class="mb-2 flex items-center justify-between gap-2 text-xs">
              <label class="inline-flex items-center gap-1.5 font-mono text-ink cursor-pointer">
                <input
                  type="checkbox"
                  :checked="page.selected"
                  :aria-label="`Select page ${idx + 1}`"
                  class="h-4 w-4 accent-accent cursor-pointer"
                  @change="togglePageSelected(idx)"
                />
                <span>Page {{ idx + 1 }}</span>
              </label>
              <span class="truncate font-mono text-[11px] text-ink-muted">
                {{ page.rotation > 0 ? `${page.rotation}°` : page.sourceKind.toUpperCase() }}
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

            <div class="mt-2 flex flex-wrap items-center justify-between gap-1">
              <div class="flex items-center gap-1">
                <button
                  type="button"
                  :disabled="idx === 0"
                  :aria-label="`Move page ${idx + 1} earlier`"
                  class="inline-flex h-8 w-8 items-center justify-center rounded border border-border text-xs text-ink-secondary hover:bg-surface-subtle hover:text-ink cursor-pointer disabled:opacity-30"
                  @click.stop="handleMovePage(idx, idx - 1)"
                >
                  ←
                </button>
                <button
                  type="button"
                  :disabled="idx === pages.length - 1"
                  :aria-label="`Move page ${idx + 1} later`"
                  class="inline-flex h-8 w-8 items-center justify-center rounded border border-border text-xs text-ink-secondary hover:bg-surface-subtle hover:text-ink cursor-pointer disabled:opacity-30"
                  @click.stop="handleMovePage(idx, idx + 1)"
                >
                  →
                </button>
              </div>
              <div class="flex items-center gap-1">
                <button
                  type="button"
                  :aria-label="`Rotate page ${idx + 1} 90 degrees`"
                  class="inline-flex h-8 items-center justify-center rounded border border-border px-2 text-xs text-ink-secondary hover:bg-surface-subtle hover:text-ink cursor-pointer"
                  @click.stop="handleRotatePage(idx)"
                >
                  ↻
                </button>
                <button
                  type="button"
                  :aria-label="`Delete page ${idx + 1}`"
                  class="inline-flex h-8 items-center justify-center rounded border border-border px-2 text-xs text-danger hover:bg-surface-subtle cursor-pointer"
                  @click.stop="handleDeletePage(idx)"
                >
                  ×
                </button>
              </div>
            </div>
          </li>
        </ul>

        <div
          v-if="exportSummary"
          role="status"
          class="rounded-md border border-success bg-surface px-3.5 py-2.5 text-xs font-medium text-success"
        >
          {{ exportSummary }}
        </div>

        <div class="sticky bottom-0 z-20 rounded-lg border border-border bg-surface p-3">
          <ActionExportBar
            :download-url="exportedUrl"
            :download-name="exportedName"
            :download-label="exportedName ? `Download ${exportedName}` : 'Download'"
            :share-file="exportedFile"
            clear-label="Clear all"
            :disabled="processing"
            @clear="handleClearAll"
          >
            <SuiteButton
              variant="primary"
              :disabled="processing || blockedByGuardrail"
              shortcut="⌘S"
              @click="handleExportMergedPdf()"
            >
              Export PDF ({{ pages.length }})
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

      <!-- Inspector -->
      <InspectorPanel v-model:mobile-open="mobileInspectorOpen" title="PDF Options" collapsible>
        <SuiteSwitch
          v-model="stripMetadata"
          label="Strip PDF Info & XMP metadata"
          description="Removes author, title, creator, producer, and XMP streams on export."
        />

        <div class="space-y-2 border-t border-border pt-3">
          <span class="block text-xs font-medium text-ink">Page selection</span>
          <div class="flex gap-2">
            <SuiteButton variant="outline" compact class="flex-1" @click="selectAllPages(true)">
              Select all
            </SuiteButton>
            <SuiteButton variant="outline" compact class="flex-1" @click="selectAllPages(false)">
              Deselect
            </SuiteButton>
          </div>
        </div>

        <div class="border-t border-border pt-3">
          <FileDropzone
            title="Append PDFs or images"
            accept="application/pdf,image/jpeg,image/png"
            multiple
            compact
            button-label="Add files"
            :disabled="processing"
            @files="handleFilesPicked"
          />
        </div>
      </InspectorPanel>
    </div>

    <SuiteToast :message="toastMessage" tone="success" @dismiss="toastMessage = ''" />
  </section>
</template>
