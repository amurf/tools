<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import {
  detectDeviceProfile,
  evaluateGuardrails,
  formatByteSize,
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
    quality.value = QUALITY_PRESET_VALUES[next];
    void compressAllItems();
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
  let currentFormatLabel = 'IMAGE';

  try {
    for (let i = 0; i < total; i++) {
      if (cancelRequested) break;
      const item = items.value[i];
      if (!item) continue;

      item.status = 'processing';
      item.errorMessage = '';
      statusLabel.value = `Optimizing ${i + 1} of ${total}…`;

      const targetFormat = resolveOutputFormat(formatChoice.value, item.file.type);
      currentFormatLabel = targetFormat.toUpperCase();
      const decoded = await decodeImageToRgba(item.file, maxWidth, maxHeight, device);
      if (cancelRequested) break;

      const encoded = await codecRunner.encode({
        rgba: decoded.rgba,
        width: decoded.targetWidth,
        height: decoded.targetHeight,
        format: targetFormat,
        quality: quality.value,
        allowNativeFallback: isOffline,
      });

      if (cancelRequested) break;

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

      processingProgress.value = Math.round(((i + 1) / total) * 100);
    }
    if (!cancelRequested && items.value.some((it) => it.status === 'done')) {
      session.markDirty();
    }
  } catch (error: unknown) {
    if (error instanceof ImageCompressError) {
      if (error.code === 'CANCELLED') {
        return;
      }
      if (error.code === 'CANVAS_LIMIT_EXCEEDED') {
        fatalGuardrailMessage.value = error.message;
        return;
      }
      if (error.code === 'WASM_UNAVAILABLE') {
        if (!unavailableOfflineFormats.value.includes(currentFormatLabel)) {
          unavailableOfflineFormats.value = [
            ...unavailableOfflineFormats.value,
            currentFormatLabel,
          ];
        }
      }
      errorMessage.value = error.message;
      errorCode.value = error.code;
    } else {
      errorMessage.value = 'Unexpected error optimizing image locally.';
      errorCode.value = 'COMPRESS_FAILED';
      showDiagnostics.value = true;
    }
  } finally {
    processing.value = false;
    processingProgress.value = null;
  }
}

function handleCancel(): void {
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

    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'compressed-images.zip';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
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
      title="Drop images to optimize or convert"
      description="EXIF and GPS metadata are automatically stripped on export."
      formats="JPEG, PNG, WebP (HEIC converts natively on iOS)"
      accept="image/jpeg,image/png,image/webp"
      multiple
      enable-paste
      button-label="Choose images"
      @files="handleFilesPicked"
    />
  </section>

  <!-- STAGE 2: Active workbench -->
  <section v-else class="flex w-full flex-1 flex-col gap-4 py-2">
    <header class="flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0">
        <h1 class="text-lg font-medium tracking-tight text-ink">
          {{ tool.name }}
        </h1>
        <p v-if="activeItem" class="mt-0.5 font-mono text-xs text-ink-secondary">
          {{ activeItem.file.name }} · {{ formatByteSize(activeItem.file.size) }}
          <template v-if="activeItem.outputBytes > 0">
            → {{ formatByteSize(activeItem.outputBytes) }}
            <span
              v-if="activeSavings"
              :class="activeSavings.saved ? 'text-success font-medium' : 'text-ink-muted'"
            >
              ({{ activeSavings.label }})
            </span>
          </template>
          <template v-if="totalSavings">
            · Batch ({{ items.length }}): {{ formatByteSize(totalOriginalBytes) }} →
            {{ formatByteSize(totalOutputBytes) }} ({{ totalSavings.label }})
          </template>
        </p>
      </div>

      <div class="flex items-center gap-2">
        <SuiteButton
          variant="outline"
          compact
          class="md:hidden"
          @click="mobileInspectorOpen = true"
        >
          Controls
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

        <!-- Export bar -->
        <div class="sticky bottom-0 z-20 rounded-lg border border-border bg-surface p-3">
          <ActionExportBar
            :download-url="activeItem?.outputUrl ?? ''"
            :download-name="activeItem?.outputName ?? ''"
            :download-label="
              activeItem?.outputName ? `Download ${activeItem.outputName}` : 'Download'
            "
            :share-file="activeItem?.outputFile ?? null"
            clear-label="Clear all"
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

      <!-- Desktop Inspector / Mobile Swipe-Dismissible Bottom Sheet -->
      <InspectorPanel v-model:mobile-open="mobileInspectorOpen" title="Output settings" collapsible>
        <div class="space-y-1.5">
          <span class="block text-xs font-medium text-ink">Format</span>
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

        <div class="space-y-3">
          <div class="space-y-1.5">
            <span class="block text-xs font-medium text-ink">Quality preset</span>
            <SegmentedControl
              :model-value="activePreset"
              :options="presetOptions"
              label="Quality preset"
              @update:model-value="setPreset"
            />
          </div>

          <SuiteSlider
            v-model="quality"
            label="Quality"
            :min="20"
            :max="98"
            :step="1"
            :value-label="`${quality}%`"
            :disabled="processing"
          />
        </div>

        <div class="space-y-2 border-t border-border pt-3">
          <span class="block text-xs font-medium text-ink">Resize (aspect-locked)</span>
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
            Apply settings
          </SuiteButton>
        </div>

        <div class="border-t border-border pt-3">
          <FileDropzone
            title="Add more images"
            accept="image/jpeg,image/png,image/webp"
            multiple
            compact
            button-label="Add images"
            :disabled="processing"
            @files="handleFilesPicked"
          />
        </div>

        <p class="text-xs text-ink-muted">
          EXIF &amp; GPS metadata are stripped automatically on every export.
        </p>
      </InspectorPanel>
    </div>

    <SuiteToast :message="toastMessage" @dismiss="toastMessage = ''" />
  </section>
</template>
