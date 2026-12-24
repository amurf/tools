<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue';
import {
  detectDeviceProfile,
  evaluateGuardrails,
  formatByteSize,
  getToolById,
  toExactArrayBuffer,
  type GuardrailWarning,
} from '@suite/core';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  isPrimaryModifier,
  ProcessingGuardrailStrip,
  ShortcutsPopover,
  StagePreviewFrame,
  SuiteButton,
  SuiteToast,
  useKeyboardShortcuts,
  useToolSession,
  type ShortcutDisplayItem,
} from '@suite/ui';
import PdfCompressInspector from './PdfCompressInspector.vue';
import {
  buildCompressedBatchZip,
  compressPdfDocument,
  inspectPdfForCompression,
  renderPdfFirstPagePreview,
  type PdfCompressionInspection,
} from './pdf-compress-engine.ts';
import {
  buildCompressedPdfName,
  computeCompressionTelemetry,
  getDefaultModeSettings,
  getTargetSizeBytes,
  type CompressionMode,
  type CompressionSettings,
  type CompressionTelemetry,
  type TargetSizePreset,
} from './pdf-compress-utils.ts';
import {
  createQpdfCompactorRunner,
  PdfCompressError,
  type PdfCompressErrorCode,
} from './qpdf-adapter.ts';

interface PdfQueueItem {
  readonly id: string;
  readonly file: File;
  readonly inputBytes: Uint8Array;
  readonly inspection: PdfCompressionInspection;
  readonly outputName: string;
  originalPreviewUrl: string;
  compressedPreviewUrl: string;
  outputBytes: Uint8Array | null;
  outputUrl: string;
  outputFile: File | null;
  telemetry: CompressionTelemetry | null;
  imagesOptimized: number;
  status: 'pending' | 'processing' | 'done' | 'error';
  errorMessage: string;
}

const tool = getToolById('pdf-compress');
const session = useToolSession();
const qpdfRunner = createQpdfCompactorRunner();

const shortcutsList: readonly ShortcutDisplayItem[] = [
  { keys: '1 / 2 / 3', label: 'Lossless / Balanced / Smallest' },
  { keys: 'Space', label: 'Hold to compare original page 1' },
  { keys: '⌘/Ctrl + S', label: 'Download compressed PDF or ZIP' },
  { keys: 'Esc', label: 'Cancel / close sheet' },
  { keys: '?', label: 'Toggle shortcuts' },
];

const defaults = getDefaultModeSettings('lossless');

const items = ref<PdfQueueItem[]>([]);
const activeIndex = ref<number>(0);

const mode = ref<CompressionMode>(defaults.mode);
const dpi = ref<number>(defaults.dpi);
const jpegQuality = ref<number>(defaults.jpegQuality);
const grayscale = ref<boolean>(defaults.grayscale);
const stripMetadata = ref<boolean>(defaults.stripMetadata);
const targetPreset = ref<TargetSizePreset>(defaults.targetPreset);
const keepLargerOutput = ref<boolean>(defaults.keepLargerOutput);

const mobileInspectorOpen = ref<boolean>(false);
const showShortcuts = ref<boolean>(false);
const processing = ref<boolean>(false);
const processingProgress = ref<number | null>(null);
const statusLabel = ref<string>('Compacting PDF locally…');
const zipBuilding = ref<boolean>(false);

const guardrailWarnings = ref<readonly GuardrailWarning[]>([]);
const guardrailAccepted = ref<boolean>(false);
const errorMessage = ref<string>('');
const errorCode = ref<PdfCompressErrorCode | ''>('');
const wasmUnavailableOffline = ref<boolean>(false);
const showDiagnostics = ref<boolean>(false);
const toastMessage = ref<string>('');

const addInputRef = shallowRef<HTMLInputElement | null>(null);

let itemSeq = 0;
let activeAbort: AbortController | null = null;
let previewAbort: AbortController | null = null;
let sliderDebounceTimer: ReturnType<typeof setTimeout> | null = null;

function cleanupWorkersAndTimers(): void {
  if (sliderDebounceTimer) {
    clearTimeout(sliderDebounceTimer);
    sliderDebounceTimer = null;
  }
  activeAbort?.abort();
  activeAbort = null;
  previewAbort?.abort();
  previewAbort = null;
  qpdfRunner.cancel();
}

session.onCleanup(() => {
  cleanupWorkersAndTimers();
  qpdfRunner.dispose();
});

const currentSettings = computed<CompressionSettings>(() => ({
  mode: mode.value,
  dpi: dpi.value,
  jpegQuality: jpegQuality.value,
  grayscale: grayscale.value,
  stripMetadata: stripMetadata.value,
  targetPreset: targetPreset.value,
  keepLargerOutput: keepLargerOutput.value,
}));

const activeItem = computed<PdfQueueItem | null>(() => items.value[activeIndex.value] ?? null);
const completedItems = computed<readonly PdfQueueItem[]>(() =>
  items.value.filter((it) => it.status === 'done' && it.outputBytes !== null),
);

const totalPages = computed<number>(() =>
  items.value.reduce((sum, it) => sum + it.inspection.pageCount, 0),
);
const totalOriginalBytes = computed<number>(() =>
  items.value.reduce((sum, it) => sum + it.inputBytes.byteLength, 0),
);
const totalOutputBytes = computed<number>(() =>
  completedItems.value.reduce((sum, it) => sum + (it.telemetry?.finalBytes ?? 0), 0),
);

const totalTelemetry = computed<CompressionTelemetry | null>(() => {
  if (items.value.length === 0 || completedItems.value.length !== items.value.length) return null;
  return computeCompressionTelemetry(totalOriginalBytes.value, totalOutputBytes.value, {
    targetBytes: getTargetSizeBytes(targetPreset.value),
    keepLargerOutput: keepLargerOutput.value,
  });
});

const signedItems = computed<readonly PdfQueueItem[]>(() =>
  items.value.filter((it) => it.inspection.hasSignatures),
);

const blockedByGuardrail = computed<boolean>(
  () => guardrailWarnings.value.length > 0 && !guardrailAccepted.value,
);

const headerSummary = computed<string>(() => {
  const count = items.value.length;
  if (count === 0) return '';
  const filesPart = count === 1 ? '1 PDF' : `${count} PDFs`;
  const pagesPart = totalPages.value === 1 ? '1 page' : `${totalPages.value} pages`;
  const total = totalTelemetry.value;
  if (total) {
    return `${filesPart} · ${pagesPart} · ${formatByteSize(total.originalBytes)} → ${formatByteSize(total.finalBytes)} (${total.percentLabel})`;
  }
  return `${filesPart} · ${pagesPart} · ${formatByteSize(totalOriginalBytes.value)}`;
});

function triggerBrowserDownload(url: string, filename: string): void {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}

function revokeItemOutput(item: PdfQueueItem): void {
  if (item.outputUrl) {
    session.urls.revoke(item.outputUrl);
    item.outputUrl = '';
  }
  if (item.compressedPreviewUrl) {
    session.urls.revoke(item.compressedPreviewUrl);
    item.compressedPreviewUrl = '';
  }
  item.outputBytes = null;
  item.outputFile = null;
  item.telemetry = null;
  item.imagesOptimized = 0;
}

function revokeAllItems(): void {
  for (const item of items.value) {
    if (item.originalPreviewUrl) {
      session.urls.revoke(item.originalPreviewUrl);
    }
    revokeItemOutput(item);
  }
  items.value = [];
  activeIndex.value = 0;
}

function evaluateCurrentGuardrails(): void {
  const maxFileBytes = items.value.reduce((max, it) => Math.max(max, it.inputBytes.byteLength), 0);
  const maxPages = items.value.reduce((max, it) => Math.max(max, it.inspection.pageCount), 0);
  const check = evaluateGuardrails({
    toolId: 'pdf-compress',
    device: detectDeviceProfile(),
    totalBytes: maxFileBytes,
    pageCount: Math.max(maxPages, totalPages.value),
    fileCount: items.value.length,
  });
  guardrailWarnings.value = check.softWarnings;
  guardrailAccepted.value = !check.hasSoftWarning;
}

async function renderPreviewsForActiveItem(): Promise<void> {
  const item = activeItem.value;
  if (!item) return;

  previewAbort?.abort();
  previewAbort = new AbortController();
  const signal = previewAbort.signal;
  const isMobile = detectDeviceProfile().isMobile;

  try {
    if (!item.originalPreviewUrl) {
      const origBlob = await renderPdfFirstPagePreview(item.inputBytes, { isMobile, signal });
      if (origBlob && !signal.aborted) {
        item.originalPreviewUrl = session.urls.create(origBlob);
      }
    }
    if (item.outputBytes && !item.compressedPreviewUrl && !signal.aborted) {
      const compBlob = await renderPdfFirstPagePreview(item.outputBytes, { isMobile, signal });
      if (compBlob && !signal.aborted) {
        item.compressedPreviewUrl = session.urls.create(compBlob);
      }
    }
  } catch {
    // Preview rendering is best-effort and never blocks compression/export
  }
}

async function compressAllItems(): Promise<void> {
  if (items.value.length === 0 || blockedByGuardrail.value) return;

  if (sliderDebounceTimer) {
    clearTimeout(sliderDebounceTimer);
    sliderDebounceTimer = null;
  }

  activeAbort?.abort();
  qpdfRunner.cancel();
  const controller = new AbortController();
  activeAbort = controller;

  processing.value = true;
  processingProgress.value = 0;
  errorMessage.value = '';
  errorCode.value = '';
  wasmUnavailableOffline.value = false;

  const settings = currentSettings.value;
  const device = detectDeviceProfile();
  const total = items.value.length;

  try {
    for (let i = 0; i < total; i += 1) {
      if (controller.signal.aborted) break;
      const item = items.value[i];
      if (!item) continue;

      revokeItemOutput(item);
      item.status = 'processing';
      item.errorMessage = '';
      statusLabel.value =
        total === 1
          ? `Compressing (${settings.mode}) locally…`
          : `Compressing PDF ${i + 1} of ${total}…`;

      try {
        const result = await compressPdfDocument(item.inputBytes, settings, {
          compactPdf: (bytes, opts) => qpdfRunner.compact(bytes, opts),
          device,
          signal: controller.signal,
          onProgress: (pct) => {
            const overall = Math.round(((i + pct / 100) / total) * 100);
            processingProgress.value = Math.min(99, overall);
          },
        });

        if (controller.signal.aborted) break;

        const blob = new Blob([toExactArrayBuffer(result.outputBytes)], {
          type: 'application/pdf',
        });
        item.outputBytes = result.outputBytes;
        item.outputUrl = session.urls.create(blob);
        item.outputFile = new File([blob], item.outputName, { type: 'application/pdf' });
        item.telemetry = result.telemetry;
        item.imagesOptimized = result.imagesOptimized;
        item.status = 'done';
      } catch (error: unknown) {
        if (controller.signal.aborted) break;
        if (error instanceof PdfCompressError && error.code === 'CANCELLED') {
          item.status = 'pending';
          break;
        }
        if (error instanceof PdfCompressError && error.code === 'WASM_UNAVAILABLE') {
          item.status = 'error';
          item.errorMessage = error.message;
          wasmUnavailableOffline.value = true;
          errorCode.value = error.code;
          break;
        }

        const message =
          error instanceof Error ? error.message : 'Could not compress this PDF locally.';
        item.status = 'error';
        item.errorMessage = message;
        errorMessage.value = message;
        errorCode.value = error instanceof PdfCompressError ? error.code : 'PROCESSING_FAILED';
      }
    }
  } finally {
    if (activeAbort === controller) {
      activeAbort = null;
      processing.value = false;
      processingProgress.value = null;
    }
  }

  if (!controller.signal.aborted && activeItem.value?.status === 'done') {
    void renderPreviewsForActiveItem();
  }
}

function scheduleRecompress(): void {
  if (items.value.length === 0) return;
  if (sliderDebounceTimer) {
    clearTimeout(sliderDebounceTimer);
  }
  sliderDebounceTimer = setTimeout(() => {
    sliderDebounceTimer = null;
    void compressAllItems();
  }, 180);
}

function onModeChange(next: CompressionMode): void {
  mode.value = next;
  const preset = getDefaultModeSettings(next);
  dpi.value = preset.dpi;
  jpegQuality.value = preset.jpegQuality;
  if (next === 'lossless') {
    grayscale.value = false;
  }
  void compressAllItems();
}

function onTargetPresetChange(next: TargetSizePreset): void {
  targetPreset.value = next;
  if (next !== 'none' && mode.value === 'lossless') {
    mode.value = 'balanced';
    const balanced = getDefaultModeSettings('balanced');
    dpi.value = balanced.dpi;
    jpegQuality.value = balanced.jpegQuality;
  }
  void compressAllItems();
}

function onDpiChange(next: number): void {
  dpi.value = next;
  scheduleRecompress();
}

function onQualityChange(next: number): void {
  jpegQuality.value = next;
  scheduleRecompress();
}

function onGrayscaleChange(next: boolean): void {
  grayscale.value = next;
  void compressAllItems();
}

function onStripMetadataChange(next: boolean): void {
  stripMetadata.value = next;
  void compressAllItems();
}

function onKeepLargerChange(next: boolean): void {
  keepLargerOutput.value = next;
  void compressAllItems();
}

async function handleFilesPicked(files: File[]): Promise<void> {
  if (files.length === 0) return;

  errorMessage.value = '';
  errorCode.value = '';
  wasmUnavailableOffline.value = false;

  const added: PdfQueueItem[] = [];
  for (const file of files) {
    const raw = new Uint8Array(await file.arrayBuffer());
    try {
      const inspection = await inspectPdfForCompression(raw);
      itemSeq += 1;
      added.push({
        id: `pdf-${itemSeq}`,
        file,
        inputBytes: raw,
        inspection,
        outputName: buildCompressedPdfName(file.name),
        originalPreviewUrl: '',
        compressedPreviewUrl: '',
        outputBytes: null,
        outputUrl: '',
        outputFile: null,
        telemetry: null,
        imagesOptimized: 0,
        status: 'pending',
        errorMessage: '',
      });
    } catch (error: unknown) {
      if (error instanceof PdfCompressError) {
        errorCode.value = error.code;
        errorMessage.value = error.message;
      } else {
        errorCode.value = 'INVALID_PDF';
        errorMessage.value = 'Could not read one of the selected PDF files.';
      }
    }
  }

  if (added.length === 0) return;

  const hadItems = items.value.length > 0;
  items.value = [...items.value, ...added];
  if (!hadItems) {
    activeIndex.value = 0;
  }
  session.markDirty();
  evaluateCurrentGuardrails();

  if (!blockedByGuardrail.value) {
    await compressAllItems();
  }
}

function onAddInputChange(event: Event): void {
  const input = event.target;
  if (!(input instanceof HTMLInputElement) || !input.files) return;
  const picked = Array.from(input.files);
  input.value = '';
  void handleFilesPicked(picked);
}

function selectItem(index: number): void {
  if (index < 0 || index >= items.value.length) return;
  activeIndex.value = index;
  void renderPreviewsForActiveItem();
}

function removeItem(index: number): void {
  const target = items.value[index];
  if (!target) return;
  if (target.originalPreviewUrl) {
    session.urls.revoke(target.originalPreviewUrl);
  }
  revokeItemOutput(target);
  items.value = items.value.filter((_, i) => i !== index);
  if (items.value.length === 0) {
    resetAll();
    return;
  }
  if (activeIndex.value >= items.value.length) {
    activeIndex.value = items.value.length - 1;
  }
  evaluateCurrentGuardrails();
  void renderPreviewsForActiveItem();
}

function cancelActiveProcessing(): void {
  cleanupWorkersAndTimers();
  processing.value = false;
  processingProgress.value = null;
  toastMessage.value = 'Compression cancelled';
}

function acceptGuardrailOverride(): void {
  guardrailAccepted.value = true;
  void compressAllItems();
}

async function downloadBatchZip(): Promise<void> {
  const ready = completedItems.value;
  if (ready.length === 0 || zipBuilding.value) return;

  zipBuilding.value = true;
  try {
    const entries = ready
      .filter((it): it is PdfQueueItem & { outputBytes: Uint8Array } => it.outputBytes !== null)
      .map((it) => ({ name: it.outputName, bytes: it.outputBytes }));
    const zipBlob = await buildCompressedBatchZip(entries);
    const url = session.urls.create(zipBlob);
    triggerBrowserDownload(url, 'compressed-pdfs.zip');
    toastMessage.value = `Downloaded ${entries.length} PDFs (.zip)`;
  } catch {
    errorCode.value = 'PROCESSING_FAILED';
    errorMessage.value = 'Could not package compressed PDFs into a ZIP archive.';
  } finally {
    zipBuilding.value = false;
  }
}

function triggerPrimaryExport(): void {
  if (completedItems.value.length > 1) {
    void downloadBatchZip();
    return;
  }
  const item = activeItem.value;
  if (item?.outputUrl) {
    triggerBrowserDownload(item.outputUrl, item.outputName);
    toastMessage.value = 'Compressed PDF downloaded';
  }
}

function resetAll(): void {
  cleanupWorkersAndTimers();
  revokeAllItems();
  processing.value = false;
  processingProgress.value = null;
  guardrailWarnings.value = [];
  guardrailAccepted.value = false;
  errorMessage.value = '';
  errorCode.value = '';
  wasmUnavailableOffline.value = false;
  showDiagnostics.value = false;
  mobileInspectorOpen.value = false;
  session.markClean();
}

useKeyboardShortcuts(() => [
  {
    id: 'mode-lossless',
    keys: '1',
    label: 'Lossless mode',
    match: (event) =>
      items.value.length > 0 &&
      !processing.value &&
      event.key === '1' &&
      !isPrimaryModifier(event) &&
      !event.altKey,
    handler: () => onModeChange('lossless'),
  },
  {
    id: 'mode-balanced',
    keys: '2',
    label: 'Balanced mode',
    match: (event) =>
      items.value.length > 0 &&
      !processing.value &&
      event.key === '2' &&
      !isPrimaryModifier(event) &&
      !event.altKey,
    handler: () => onModeChange('balanced'),
  },
  {
    id: 'mode-smallest',
    keys: '3',
    label: 'Smallest mode',
    match: (event) =>
      items.value.length > 0 &&
      !processing.value &&
      event.key === '3' &&
      !isPrimaryModifier(event) &&
      !event.altKey,
    handler: () => onModeChange('smallest'),
  },
  {
    id: 'export',
    keys: '⌘/Ctrl + S',
    label: 'Download compressed PDF or ZIP',
    allowInInput: true,
    match: (event) =>
      completedItems.value.length > 0 &&
      isPrimaryModifier(event) &&
      event.key.toLowerCase() === 's',
    handler: () => triggerPrimaryExport(),
  },
  {
    id: 'escape',
    keys: 'Esc',
    label: 'Cancel / close sheet',
    allowInInput: true,
    match: (event) =>
      event.key === 'Escape' &&
      (processing.value || mobileInspectorOpen.value || showShortcuts.value),
    handler: () => {
      if (processing.value) {
        cancelActiveProcessing();
      } else {
        mobileInspectorOpen.value = false;
        showShortcuts.value = false;
      }
    },
  },
  {
    id: 'shortcuts',
    keys: '?',
    label: 'Toggle shortcuts',
    match: (event) => event.key === '?',
    handler: () => {
      showShortcuts.value = !showShortcuts.value;
    },
  },
]);

onBeforeUnmount(() => {
  cleanupWorkersAndTimers();
  qpdfRunner.dispose();
});
</script>

<template>
  <section class="flex flex-1 flex-col gap-4">
    <!-- Stage 1: Idle Intake -->
    <div
      v-if="items.length === 0"
      class="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center gap-4 py-8"
    >
      <header class="text-center">
        <h1 class="text-xl font-medium tracking-tight text-ink">
          {{ tool.name }}
        </h1>
        <p class="mt-1.5 text-sm text-ink-secondary">
          Shrink PDFs with lossless structural compaction, image downsampling, and portal size caps.
        </p>
      </header>

      <FileDropzone
        title="Drop PDF files here"
        description="Lossless structural compaction or smart image optimization — 100% in your browser."
        formats="PDF · Single or batch"
        accept=".pdf,application/pdf"
        button-label="Choose PDFs"
        multiple
        @files="handleFilesPicked"
      />

      <div
        v-if="errorMessage"
        role="alert"
        class="rounded-lg border border-danger/30 bg-surface p-3 text-xs text-danger"
      >
        {{ errorMessage }}
      </div>
    </div>

    <!-- Stage 2: Active Compression Workbench -->
    <template v-else>
      <header class="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div class="flex min-w-0 flex-wrap items-center gap-2">
          <h1 class="text-sm font-medium text-ink">
            {{ tool.name }}
          </h1>
          <span class="hidden h-3.5 w-px bg-border sm:inline-block" aria-hidden="true" />
          <p class="font-mono text-xs text-ink-secondary tabular-nums">
            {{ headerSummary }}
          </p>
        </div>

        <div class="flex items-center gap-1.5">
          <input
            ref="addInputRef"
            type="file"
            accept=".pdf,application/pdf"
            multiple
            class="sr-only"
            aria-label="Add more PDFs"
            @change="onAddInputChange"
          />
          <SuiteButton variant="ghost" compact :disabled="processing" @click="addInputRef?.click()">
            Add PDFs
          </SuiteButton>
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
        @cancel="cancelActiveProcessing"
        @override="acceptGuardrailOverride"
      />

      <!-- Digital Signature Warning -->
      <div
        v-if="signedItems.length > 0"
        role="alert"
        class="rounded-lg border border-warning/35 bg-surface px-3 py-2.5 text-xs text-warning"
      >
        <p class="font-medium">
          Digital signature detected ({{ signedItems.length }}
          {{ signedItems.length === 1 ? 'file' : 'files' }}).
        </p>
        <p class="mt-0.5 text-ink-secondary">
          Compressing, re-encoding images, or stripping metadata will invalidate cryptographic
          digital signatures in the output PDF.
        </p>
      </div>

      <!-- Offline Uncached WASM Recovery Banner -->
      <div
        v-if="wasmUnavailableOffline"
        role="alert"
        class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/35 bg-surface px-3 py-2.5 text-xs"
      >
        <div class="min-w-0 flex-1">
          <p class="font-medium text-warning">QPDF WebAssembly engine is not cached offline yet.</p>
          <p class="mt-0.5 text-ink-secondary">
            Reconnect once (or download tools for offline use in About) and click Retry.
          </p>
        </div>
        <SuiteButton variant="outline" compact @click="compressAllItems()">Retry</SuiteButton>
      </div>

      <!-- Inline Error + Scrubbed Diagnostics Trigger -->
      <div
        v-else-if="errorMessage"
        role="alert"
        class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-danger/30 bg-surface px-3 py-2.5 text-xs text-danger"
      >
        <span>{{ errorMessage }}</span>
        <SuiteButton variant="ghost" compact @click="showDiagnostics = !showDiagnostics">
          Diagnostics
        </SuiteButton>
      </div>

      <DiagnosticsBanner
        v-if="showDiagnostics"
        :input="{
          toolId: 'pdf-compress',
          errorCode: errorCode || undefined,
          message: errorMessage || undefined,
          fileMime: 'application/pdf',
          fileSizeBytes: totalOriginalBytes,
        }"
        variant="error"
        @dismiss="showDiagnostics = false"
      />

      <!-- Main Stage + Collapsible Inspector -->
      <div class="flex flex-1 flex-col gap-4 md:flex-row md:items-start">
        <div class="flex min-w-0 flex-1 flex-col gap-3">
          <!-- Queue / Per-File Savings List -->
          <ul
            aria-label="PDF compression queue"
            class="divide-y divide-border rounded-lg border border-border bg-surface"
          >
            <li
              v-for="(item, idx) in items"
              :key="item.id"
              class="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs"
              :class="idx === activeIndex ? 'bg-surface-subtle/70' : ''"
            >
              <button
                type="button"
                class="flex min-w-0 flex-1 flex-col items-start text-left cursor-pointer"
                @click="selectItem(idx)"
              >
                <span class="truncate font-medium text-ink max-w-full">
                  {{ item.file.name }}
                </span>
                <span class="mt-0.5 font-mono text-[11px] text-ink-muted tabular-nums">
                  {{ item.inspection.pageCount }}
                  {{ item.inspection.pageCount === 1 ? 'page' : 'pages' }}
                  <template v-if="item.inspection.embeddedImageCount > 0">
                    · {{ item.inspection.embeddedImageCount }}
                    {{ item.inspection.embeddedImageCount === 1 ? 'image' : 'images' }}
                  </template>
                  <template v-if="item.inspection.hasSignatures"> · Signed</template>
                </span>
              </button>

              <div class="flex items-center gap-2 font-mono tabular-nums">
                <template v-if="item.status === 'done' && item.telemetry">
                  <span class="text-ink-secondary">
                    {{ formatByteSize(item.telemetry.originalBytes) }} →
                    {{ formatByteSize(item.telemetry.finalBytes) }}
                  </span>
                  <span
                    v-if="item.telemetry.keptOriginal"
                    class="rounded border border-border px-1.5 py-0.5 text-[11px] text-ink-muted"
                  >
                    Already optimal
                  </span>
                  <span
                    v-else
                    class="rounded px-1.5 py-0.5 text-[11px] font-medium"
                    :class="item.telemetry.savedBytes > 0 ? 'text-success' : 'text-ink-secondary'"
                  >
                    {{ item.telemetry.percentLabel }}
                  </span>
                  <span
                    v-if="item.telemetry.meetsTarget === false"
                    class="text-[11px] text-warning"
                  >
                    Above target
                  </span>
                </template>
                <span v-else-if="item.status === 'processing'" class="text-ink-muted">
                  Working…
                </span>
                <span v-else-if="item.status === 'error'" class="text-danger"> Failed </span>
                <span v-else class="text-ink-muted">
                  {{ formatByteSize(item.inputBytes.byteLength) }}
                </span>

                <a
                  v-if="items.length > 1 && item.outputUrl"
                  :href="item.outputUrl"
                  :download="item.outputName"
                  class="rounded border border-border px-2 py-1 text-[11px] text-ink-secondary hover:border-border-strong hover:text-ink"
                  :aria-label="`Download ${item.outputName}`"
                >
                  Save
                </a>

                <button
                  v-if="items.length > 1"
                  type="button"
                  class="rounded px-1.5 py-1 text-[11px] text-ink-muted hover:text-ink cursor-pointer"
                  :aria-label="`Remove ${item.file.name}`"
                  @click="removeItem(idx)"
                >
                  ×
                </button>
              </div>
            </li>
          </ul>

          <!-- Page 1 Legibility Preview -->
          <StagePreviewFrame
            v-if="activeItem"
            :original-url="activeItem.originalPreviewUrl"
            :processed-url="activeItem.compressedPreviewUrl"
            original-label="Original (p. 1)"
            processed-label="Compressed (p. 1)"
            :alt="`Page 1 legibility preview for ${activeItem.file.name}`"
          >
            <p class="text-xs text-ink-muted">
              {{
                processing
                  ? 'Compressing PDF locally…'
                  : 'Page 1 legibility preview will appear here once rendered.'
              }}
            </p>
          </StagePreviewFrame>
        </div>

        <PdfCompressInspector
          :mode
          :dpi
          :jpeg-quality
          :grayscale
          :strip-metadata
          :target-preset
          :keep-larger-output
          :disabled="processing"
          :mobile-open="mobileInspectorOpen"
          :embedded-image-count="activeItem?.inspection.embeddedImageCount ?? 0"
          @update:mode="onModeChange"
          @update:dpi="onDpiChange"
          @update:jpeg-quality="onQualityChange"
          @update:grayscale="onGrayscaleChange"
          @update:strip-metadata="onStripMetadataChange"
          @update:target-preset="onTargetPresetChange"
          @update:keep-larger-output="onKeepLargerChange"
          @update:mobile-open="mobileInspectorOpen = $event"
        />
      </div>

      <!-- Pinned Export Bar (Single Primary Export + Single Ghost Reset) -->
      <ActionExportBar
        :download-url="items.length === 1 ? (activeItem?.outputUrl ?? '') : ''"
        :download-name="items.length === 1 ? (activeItem?.outputName ?? '') : ''"
        download-label="Download PDF"
        :share-file="items.length === 1 ? (activeItem?.outputFile ?? null) : null"
        clear-label="Reset"
        :disabled="processing || blockedByGuardrail"
        @downloaded="toastMessage = 'Compressed PDF downloaded'"
        @shared="toastMessage = 'Compressed PDF shared'"
        @clear="resetAll"
      >
        <SuiteButton
          v-if="items.length > 1"
          variant="primary"
          :disabled="processing || zipBuilding || completedItems.length === 0 || blockedByGuardrail"
          @click="downloadBatchZip"
        >
          {{ zipBuilding ? 'Building ZIP…' : `Download All (${completedItems.length}) (.zip)` }}
        </SuiteButton>
      </ActionExportBar>
    </template>

    <SuiteToast :message="toastMessage" @dismiss="toastMessage = ''" />
  </section>
</template>
