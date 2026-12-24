<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import {
  detectDeviceProfile,
  evaluateGuardrails,
  formatByteSize,
  getToolById,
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
  StagePreviewFrame,
  SuiteButton,
  SuiteInput,
  SuiteSlider,
  SuiteToast,
  useKeyboardShortcuts,
  useToolSession,
  type SegmentedOption,
  type ShortcutDisplayItem,
} from '@suite/ui';
import { createImageCodecRunner, decodeImageToRgba, ImageCompressError } from './codec-runner.ts';
import {
  buildCompressedFilename,
  formatByteSavings,
  makeUniqueZipNames,
  QUALITY_PRESET_VALUES,
  resolveOutputFormat,
  type OutputFormatChoice,
  type QualityPreset,
} from './compress-utils.ts';

interface CompressQueueItem {
  readonly id: string;
  readonly file: File;
  readonly originalUrl: string;
  readonly naturalWidth: number;
  readonly naturalHeight: number;
  outputUrl: string;
  outputBlob: Blob | null;
  outputFile: File | null;
  outputName: string;
  outputBytes: number;
  outputWidth: number;
  outputHeight: number;
  outputMime: string;
  usedNativeFallback: boolean;
  status: 'pending' | 'processing' | 'done' | 'error';
  errorMessage: string;
}

const tool = getToolById('compress');
const session = useToolSession();
const codecRunner = createImageCodecRunner();
session.onCleanup(() => codecRunner.dispose());

const formatOptions: readonly SegmentedOption[] = [
  { value: 'keep', label: 'Keep' },
  { value: 'jpeg', label: 'JPEG' },
  { value: 'png', label: 'PNG' },
  { value: 'webp', label: 'WebP' },
];

const presetOptions: readonly SegmentedOption[] = [
  { value: 'small', label: 'Small' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'high', label: 'High' },
];

const shortcutsList: readonly ShortcutDisplayItem[] = [
  { keys: 'Space', label: 'Hold to compare original' },
  { keys: '⌘/Ctrl + S', label: 'Download active image' },
  { keys: 'Esc', label: 'Close sheet / cancel' },
  { keys: '?', label: 'Toggle shortcuts' },
];

const items = ref<CompressQueueItem[]>([]);
const activeIndex = ref(0);
const formatChoice = ref<OutputFormatChoice>('keep');
const quality = ref(QUALITY_PRESET_VALUES.balanced);
const maxWidthStr = ref('');
const maxHeightStr = ref('');

const mobileInspectorOpen = ref(false);
const showAdvanced = ref(false);
const showShortcuts = ref(false);
const processing = ref(false);
const processingProgress = ref<number | null>(null);
const statusLabel = ref('Optimizing locally…');
const errorMessage = ref('');
const errorCode = ref('');
const showDiagnostics = ref(false);
const toastMessage = ref('');

const guardrailWarnings = ref<readonly GuardrailWarning[]>([]);
const guardrailAccepted = ref(false);
const fatalGuardrailMessage = ref('');
const unavailableOfflineFormats = ref<string[]>([]);
const nativeFallbackNotice = ref(false);
const zipBuilding = ref(false);
const zipDownloadUrl = ref('');

let cancelRequested = false;
let currentRunId = 0;
let itemSeq = 0;
let qualityDebounceTimer: ReturnType<typeof setTimeout> | null = null;

const activeItem = computed(() => items.value[activeIndex.value] ?? null);
const completedItems = computed(() =>
  items.value.filter((it) => it.status === 'done' && it.outputBlob !== null),
);
const totalOriginalBytes = computed(() => items.value.reduce((sum, it) => sum + it.file.size, 0));
const totalOutputBytes = computed(() =>
  completedItems.value.reduce((sum, it) => sum + it.outputBytes, 0),
);
const totalSavings = computed(() => {
  if (items.value.length <= 1 || totalOutputBytes.value <= 0) return null;
  return formatByteSavings(totalOriginalBytes.value, totalOutputBytes.value);
});

const activePreset = computed<QualityPreset>(() => {
  if (quality.value <= 66) return 'small';
  if (quality.value <= 84) return 'balanced';
  return 'high';
});

const activeSavings = computed(() => {
  const item = activeItem.value;
  if (!item || item.outputBytes <= 0) return null;
  return formatByteSavings(item.file.size, item.outputBytes);
});

const blockedByGuardrail = computed(
  () =>
    Boolean(fatalGuardrailMessage.value) ||
    (guardrailWarnings.value.length > 0 && !guardrailAccepted.value),
);

const downloadAnchorRef = shallowRef<HTMLAnchorElement | null>(null);

function parseOptionalPositiveInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function setFormatChoice(next: string): void {
  if (next === 'keep' || next === 'jpeg' || next === 'png' || next === 'webp') {
    formatChoice.value = next;
    void compressAllItems();
  }
}

function setPreset(next: string): void {
  if (next === 'small' || next === 'balanced' || next === 'high') {
    if (qualityDebounceTimer !== null) {
      clearTimeout(qualityDebounceTimer);
      qualityDebounceTimer = null;
    }
    quality.value = QUALITY_PRESET_VALUES[next];
  }
}

function revokeZipUrl(): void {
  if (zipDownloadUrl.value) {
    session.urls.revoke(zipDownloadUrl.value);
    zipDownloadUrl.value = '';
  }
}

function revokeAllItems(): void {
  revokeZipUrl();
  for (const item of items.value) {
    session.urls.revoke(item.originalUrl);
    if (item.outputUrl) {
      session.urls.revoke(item.outputUrl);
    }
  }
  items.value = [];
  activeIndex.value = 0;
}

async function handleFilesPicked(files: File[]): Promise<void> {
  if (files.length === 0) return;

  errorMessage.value = '';
  fatalGuardrailMessage.value = '';
  unavailableOfflineFormats.value = [];

  const totalBytes =
    items.value.reduce((acc, it) => acc + it.file.size, 0) +
    files.reduce((acc, f) => acc + f.size, 0);
  const totalCount = items.value.length + files.length;
  const device = detectDeviceProfile();

  const check = evaluateGuardrails({
    toolId: 'compress',
    device,
    fileCount: totalCount,
    totalBytes,
  });
  guardrailWarnings.value = check.softWarnings;
  guardrailAccepted.value = !check.hasSoftWarning;

  for (const file of files) {
    const originalUrl = session.urls.create(file);
    const id = `img-${++itemSeq}`;
    items.value.push({
      id,
      file,
      originalUrl,
      naturalWidth: 0,
      naturalHeight: 0,
      outputUrl: '',
      outputBlob: null,
      outputFile: null,
      outputName: file.name,
      outputBytes: 0,
      outputWidth: 0,
      outputHeight: 0,
      outputMime: file.type,
      usedNativeFallback: false,
      status: 'pending',
      errorMessage: '',
    });
  }

  if (activeIndex.value >= items.value.length) {
    activeIndex.value = 0;
  }

  if (!blockedByGuardrail.value) {
    await compressAllItems();
  }
}

async function compressAllItems(): Promise<void> {
  if (items.value.length === 0 || blockedByGuardrail.value) return;

  if (qualityDebounceTimer !== null) {
    clearTimeout(qualityDebounceTimer);
    qualityDebounceTimer = null;
  }

  const runId = ++currentRunId;
  cancelRequested = false;
  codecRunner.cancel();
  revokeZipUrl();
  processing.value = true;
  processingProgress.value = 0;
  errorMessage.value = '';
  errorCode.value = '';
  showDiagnostics.value = false;
  nativeFallbackNotice.value = false;

  const maxWidth = parseOptionalPositiveInt(maxWidthStr.value);
  const maxHeight = parseOptionalPositiveInt(maxHeightStr.value);
  const device = detectDeviceProfile();
  const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
  const total = items.value.length;
  let failedCount = 0;

  try {
    for (let i = 0; i < total; i++) {
      if (cancelRequested || runId !== currentRunId) return;
      const item = items.value[i];
      if (!item) continue;

      item.status = 'processing';
      item.errorMessage = '';
      statusLabel.value = `Optimizing ${i + 1} of ${total}…`;

      const targetFormat = resolveOutputFormat(formatChoice.value, item.file.type, item.file.name);
      const currentFormatLabel = targetFormat.toUpperCase();

      try {
        const decoded = await decodeImageToRgba(item.file, maxWidth, maxHeight, device);
        if (cancelRequested || runId !== currentRunId) return;

        const encoded = await codecRunner.encode({
          rgba: decoded.rgba,
          width: decoded.targetWidth,
          height: decoded.targetHeight,
          format: targetFormat,
          quality: quality.value,
          allowNativeFallback: isOffline,
        });

        if (cancelRequested || runId !== currentRunId) return;

        if (item.outputUrl) {
          session.urls.revoke(item.outputUrl);
        }

        const outputName = buildCompressedFilename(item.file.name, targetFormat);
        item.outputUrl = session.urls.create(encoded.blob);
        item.outputBlob = encoded.blob;
        item.outputFile = new File([encoded.blob], outputName, { type: encoded.mime });
        item.outputName = outputName;
        item.outputBytes = encoded.bytes.byteLength;
        item.outputWidth = encoded.width;
        item.outputHeight = encoded.height;
        item.outputMime = encoded.mime;
        item.usedNativeFallback = encoded.usedNativeFallback;
        if (encoded.usedNativeFallback) {
          nativeFallbackNotice.value = true;
        }
        item.status = 'done';
      } catch (itemError: unknown) {
        if (runId !== currentRunId) return;
        if (itemError instanceof ImageCompressError) {
          if (itemError.code === 'CANCELLED') {
            return;
          }
          if (itemError.code === 'CANVAS_LIMIT_EXCEEDED') {
            item.status = 'error';
            item.errorMessage = itemError.message;
            fatalGuardrailMessage.value = itemError.message;
            return;
          }
          if (itemError.code === 'WASM_UNAVAILABLE') {
            if (!unavailableOfflineFormats.value.includes(currentFormatLabel)) {
              unavailableOfflineFormats.value = [
                ...unavailableOfflineFormats.value,
                currentFormatLabel,
              ];
            }
          }
          item.status = 'error';
          item.errorMessage = itemError.message;
          errorMessage.value = itemError.message;
          errorCode.value = itemError.code;
        } else {
          item.status = 'error';
          item.errorMessage = 'Could not decode or optimize this image locally.';
          errorMessage.value =
            itemError instanceof Error && itemError.message
              ? itemError.message
              : 'Unexpected error optimizing image locally.';
          errorCode.value = 'COMPRESS_FAILED';
          showDiagnostics.value = true;
        }
        failedCount += 1;
      }

      if (runId !== currentRunId) return;
      processingProgress.value = Math.round(((i + 1) / total) * 100);
    }

    if (runId !== currentRunId) return;
    if (failedCount > 0 && completedItems.value.length > 0 && total > 1) {
      errorMessage.value = `${failedCount} of ${total} images failed to optimize; the remaining ${completedItems.value.length} are ready.`;
    }
    if (!cancelRequested && items.value.some((it) => it.status === 'done')) {
      session.markDirty();
    }
  } finally {
    if (runId === currentRunId) {
      processing.value = false;
      processingProgress.value = null;
    }
  }
}

function handleCancel(): void {
  if (qualityDebounceTimer !== null) {
    clearTimeout(qualityDebounceTimer);
    qualityDebounceTimer = null;
  }
  currentRunId += 1;
  cancelRequested = true;
  codecRunner.cancel();
  processing.value = false;
  processingProgress.value = null;
  toastMessage.value = 'Compression cancelled.';
}

function handleAcceptGuardrail(): void {
  guardrailAccepted.value = true;
  void compressAllItems();
}

function handleClearAll(): void {
  if (qualityDebounceTimer !== null) {
    clearTimeout(qualityDebounceTimer);
    qualityDebounceTimer = null;
  }
  currentRunId += 1;
  cancelRequested = true;
  codecRunner.cancel();
  processing.value = false;
  processingProgress.value = null;
  revokeAllItems();
  guardrailWarnings.value = [];
  guardrailAccepted.value = false;
  fatalGuardrailMessage.value = '';
  unavailableOfflineFormats.value = [];
  nativeFallbackNotice.value = false;
  errorMessage.value = '';
  showDiagnostics.value = false;
  session.urls.revokeAll();
  session.markClean();
}

async function handleDownloadAllZip(): Promise<void> {
  const ready = completedItems.value;
  if (ready.length < 2 || zipBuilding.value) return;

  zipBuilding.value = true;
  try {
    const { downloadZip } = await import('client-zip');
    const uniqueNames = makeUniqueZipNames(ready.map((it) => it.outputName));
    const entries = ready.map((item, idx) => ({
      name: uniqueNames[idx] ?? item.outputName,
      input: item.outputBlob ?? new Blob(),
    }));
    const response = downloadZip(entries);
    const zipBlob = await response.blob();
    revokeZipUrl();
    const url = session.urls.create(zipBlob);
    zipDownloadUrl.value = url;

    triggerBrowserDownload(url, 'compressed-images.zip');
    session.markClean();
    toastMessage.value = `Downloaded ${ready.length} images as ZIP.`;
  } catch {
    errorMessage.value = 'Could not assemble ZIP archive. Retry or download images individually.';
  } finally {
    zipBuilding.value = false;
  }
}

function triggerActiveDownload(): void {
  const item = activeItem.value;
  if (!item?.outputUrl || !downloadAnchorRef.value) return;
  downloadAnchorRef.value.click();
  session.markClean();
}

watch(quality, () => {
  if (items.value.length === 0 || blockedByGuardrail.value) return;
  if (qualityDebounceTimer !== null) clearTimeout(qualityDebounceTimer);
  qualityDebounceTimer = setTimeout(() => {
    void compressAllItems();
  }, 180);
});

onBeforeUnmount(() => {
  if (qualityDebounceTimer !== null) clearTimeout(qualityDebounceTimer);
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
    id: 'save-active',
    keys: '⌘S',
    label: 'Download active image',
    allowInInput: true,
    match: (e) => isPrimaryModifier(e) && e.key.toLowerCase() === 's',
    handler: () => {
      triggerActiveDownload();
    },
  },
  {
    id: 'escape',
    keys: 'Esc',
    label: 'Close sheet / cancel',
    allowInInput: true,
    match: (e) => e.key === 'Escape',
    handler: () => {
      if (processing.value) {
        handleCancel();
      } else if (showShortcuts.value) {
        showShortcuts.value = false;
      } else if (mobileInspectorOpen.value) {
        mobileInspectorOpen.value = false;
      }
    },
  },
]);
</script>

<template>
  <!-- STAGE 1: Clean centered focal dropzone -->
  <section
    v-if="items.length === 0"
    class="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center py-8"
  >
    <header class="mb-6 text-center">
      <h1 class="text-xl font-medium tracking-tight text-ink">
        {{ tool.name }}
      </h1>
      <p class="mt-1.5 text-sm leading-relaxed text-ink-secondary">
        Batch optimize, resize, convert between JPEG, PNG, and WebP, and strip EXIF metadata.
      </p>
    </header>

    <FileDropzone
      title="Drop images to optimize or convert"
      formats="JPEG · PNG · WebP · Paste ⌘V"
      accept=".jpg,.jpeg,.png,.webp,image/*"
      multiple
      enable-paste
      button-label="Choose images"
      @files="handleFilesPicked"
    />
  </section>

  <!-- STAGE 2: Active workbench -->
  <section v-else class="flex w-full flex-1 flex-col gap-3.5 py-1">
    <header class="flex items-start justify-between gap-3 sm:items-center">
      <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
        <h1 class="shrink-0 text-sm font-medium tracking-tight text-ink">
          {{ tool.name }}
        </h1>
        <span class="hidden h-3.5 w-px shrink-0 bg-border sm:inline-block" aria-hidden="true" />
        <p
          v-if="activeItem"
          class="w-full truncate font-mono text-xs text-ink-secondary tabular-nums sm:w-auto"
        >
          {{ activeItem.file.name }} · {{ formatByteSize(activeItem.file.size) }}
          <template v-if="activeItem.outputBytes > 0">
            → {{ formatByteSize(activeItem.outputBytes) }}
            <span
              v-if="activeSavings"
              :class="activeSavings.saved ? 'font-medium text-success' : 'text-ink-muted'"
            >
              ({{ activeSavings.label }})
            </span>
          </template>
          <template v-if="totalSavings">
            · {{ items.length }} files ({{ totalSavings.label }})
          </template>
        </p>
      </div>

      <div class="flex shrink-0 items-center gap-1.5">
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
      :fatal-message="fatalGuardrailMessage"
      @cancel="handleCancel"
      @override="handleAcceptGuardrail"
    />

    <div
      v-if="nativeFallbackNotice"
      role="status"
      class="rounded-md border border-warning bg-surface-subtle px-3.5 py-2.5 text-xs text-ink-secondary"
    >
      Using native browser JPEG/PNG encoder while offline (WASM codec not yet cached). For full
      offline WASM codecs, use <strong class="font-medium text-ink">Download all tools</strong> in
      About while online.
    </div>

    <div
      v-if="errorMessage"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-danger bg-surface-subtle px-3.5 py-2.5 text-xs text-ink"
    >
      <p class="font-medium text-danger">{{ errorMessage }}</p>
      <SuiteButton variant="outline" compact @click="compressAllItems"> Retry </SuiteButton>
    </div>

    <div v-if="showDiagnostics">
      <DiagnosticsBanner
        variant="error"
        :input="{
          toolId: 'compress',
          errorCode: errorCode || 'COMPRESS_FAILED',
          message: errorMessage || 'Image compression failed.',
          fileMime: activeItem?.file.type,
          fileSizeBytes: activeItem?.file.size,
        }"
        @dismiss="showDiagnostics = false"
      />
    </div>

    <div class="flex flex-1 flex-col gap-4 md:flex-row">
      <!-- Main Stage & Compare Frame -->
      <div class="flex min-w-0 flex-1 flex-col gap-3">
        <StagePreviewFrame
          :original-url="activeItem?.originalUrl ?? ''"
          :processed-url="activeItem?.outputUrl ?? ''"
          original-label="Original"
          :processed-label="
            activeItem?.outputMime
              ? activeItem.outputMime.replace('image/', '').toUpperCase()
              : 'Optimized'
          "
          :alt="activeItem ? `Preview of ${activeItem.file.name}` : 'Image preview'"
        />

        <!-- Multi-image selector strip -->
        <div
          v-if="items.length > 1"
          class="flex gap-2 overflow-x-auto pb-1"
          role="listbox"
          aria-label="Loaded images"
        >
          <button
            v-for="(item, idx) in items"
            :key="item.id"
            type="button"
            role="option"
            :aria-selected="idx === activeIndex"
            class="shrink-0 rounded-md border px-3 py-2 text-left text-xs cursor-pointer"
            :class="
              idx === activeIndex
                ? 'border-accent bg-surface font-medium text-ink'
                : 'border-border bg-surface-subtle text-ink-secondary hover:text-ink'
            "
            @click="activeIndex = idx"
          >
            <div class="max-w-36 truncate">{{ item.file.name }}</div>
            <div class="mt-0.5 font-mono text-[11px] text-ink-muted">
              {{
                item.outputBytes > 0
                  ? `${formatByteSize(item.file.size)} → ${formatByteSize(item.outputBytes)}`
                  : formatByteSize(item.file.size)
              }}
            </div>
          </button>
        </div>

        <!-- Pinned mobile bottom bar / clean desktop action bar -->
        <div
          class="sticky bottom-0 z-20 -mx-4 border-t border-border-strong bg-surface px-4 py-3 md:static md:mx-0 md:rounded-lg md:border md:border-border md:p-2.5"
        >
          <ActionExportBar
            :download-url="activeItem?.outputUrl ?? ''"
            :download-name="activeItem?.outputName ?? ''"
            :download-label="
              activeItem?.outputName ? `Download ${activeItem.outputName}` : 'Download'
            "
            :share-file="activeItem?.outputFile ?? null"
            clear-label="Reset"
            :disabled="processing"
            @downloaded="session.markClean()"
            @shared="session.markClean()"
            @clear="handleClearAll"
          >
            <SuiteButton
              v-if="completedItems.length > 1"
              variant="outline"
              :disabled="processing || zipBuilding"
              @click="handleDownloadAllZip"
            >
              {{ zipBuilding ? 'Building ZIP…' : `Download All (${completedItems.length}) (.zip)` }}
            </SuiteButton>
          </ActionExportBar>
          <a
            v-if="activeItem?.outputUrl"
            ref="downloadAnchorRef"
            :href="activeItem.outputUrl"
            :download="activeItem.outputName"
            class="sr-only"
            tabindex="-1"
            aria-hidden="true"
          >
            Hidden shortcut download
          </a>
        </div>
      </div>

      <!-- Desktop 268px Inspector / Mobile Swipe-Dismissible Bottom Sheet -->
      <InspectorPanel v-model:mobile-open="mobileInspectorOpen" title="Output" collapsible>
        <div class="space-y-1.5 py-2.5">
          <span class="block text-[11px] font-medium text-ink-secondary">Format</span>
          <SegmentedControl
            :model-value="formatChoice"
            :options="formatOptions"
            label="Output format"
            @update:model-value="setFormatChoice"
          />
          <p v-if="unavailableOfflineFormats.length > 0" class="text-xs text-warning">
            Offline unavailable codecs: {{ unavailableOfflineFormats.join(', ') }}
          </p>
        </div>

        <div class="space-y-1.5 py-2.5">
          <span class="block text-[11px] font-medium text-ink-secondary">Quality</span>
          <SegmentedControl
            :model-value="activePreset"
            :options="presetOptions"
            label="Quality preset"
            @update:model-value="setPreset"
          />
        </div>

        <div class="py-2">
          <button
            type="button"
            :aria-expanded="showAdvanced"
            class="flex w-full items-center justify-between py-1 text-xs text-ink-secondary hover:text-ink cursor-pointer"
            @click="showAdvanced = !showAdvanced"
          >
            <span>Advanced (quality, resize)</span>
            <span class="font-mono text-[11px] text-ink-muted" aria-hidden="true">
              {{ showAdvanced ? '▾' : '▸' }}
            </span>
          </button>

          <div v-if="showAdvanced" class="mt-2.5 space-y-3">
            <SuiteSlider
              v-model="quality"
              label="Fine quality"
              :min="20"
              :max="98"
              :step="1"
              :value-label="`${quality}%`"
              :disabled="processing"
            />

            <div class="space-y-2">
              <span class="block text-[11px] font-medium text-ink-secondary">
                Max dimensions (aspect-locked)
              </span>
              <div class="grid grid-cols-2 gap-2">
                <SuiteInput
                  v-model="maxWidthStr"
                  label="Max width"
                  type="number"
                  placeholder="Original"
                  monospace
                />
                <SuiteInput
                  v-model="maxHeightStr"
                  label="Max height"
                  type="number"
                  placeholder="Original"
                  monospace
                />
              </div>
              <SuiteButton
                variant="outline"
                compact
                :disabled="processing || blockedByGuardrail"
                class="w-full"
                @click="compressAllItems"
              >
                Apply resize
              </SuiteButton>
            </div>
          </div>
        </div>

        <div class="py-2.5">
          <FileDropzone
            title="Add more images"
            accept=".jpg,.jpeg,.png,.webp,image/*"
            multiple
            compact
            button-label="Add images"
            :disabled="processing"
            @files="handleFilesPicked"
          />
          <p class="mt-2.5 text-[11px] leading-relaxed text-ink-muted">
            EXIF &amp; GPS metadata are stripped automatically on export.
          </p>
        </div>
      </InspectorPanel>
    </div>

    <SuiteToast :message="toastMessage" @dismiss="toastMessage = ''" />
  </section>
</template>
