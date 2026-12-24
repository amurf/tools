<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import {
  detectDeviceProfile,
  ensureHeavyAssetsCached,
  evaluateGuardrails,
  formatByteSize,
  getHeavyAssetsTotalBytes,
  getToolById,
  HeavyAssetLoadError,
  isHeavyAssetSetCached,
  type DeviceProfile,
  type GuardrailWarning,
  type HeavyAssetDescriptor,
  type HeavyAssetLoadState,
} from '@suite/core';
import {
  ActionExportBar,
  FileDropzone,
  HeavyAssetCue,
  InspectorPanel,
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
import DiagnosticsBanner from '@suite/ui/diagnostics';
import BgInspector from './BgInspector.vue';
import { getBgHeavyAssetDescriptors } from './bg-assets.ts';
import {
  decodeImageForBg,
  renderCutoutToBlob,
  type DecodedBgImage,
  type ExportedCutoutBlob,
  type RenderCutoutOptions,
} from './bg-export.ts';
import {
  BgInferenceError,
  createBgInferenceRunner,
  type BgInferenceRunner,
} from './bg-inference.ts';
import {
  buildCutoutFilename,
  compositeCutoutRgba,
  computeAutoTrimBounds,
  parseHexColor,
  PRESET_BACKDROP_COLORS,
  refineAlphaMatte,
  upscaleMaskBilinear,
  type BackdropConfig,
  type BgBackdropPreset,
  type BgOutputFormat,
  type CompositedCutout,
} from './matte-math.ts';

const {
  heavyAssets = getBgHeavyAssetDescriptors(),
  isOfflineFn = () => typeof navigator !== 'undefined' && !navigator.onLine,
  inferenceRunner = null,
  decodeImageFn = decodeImageForBg,
  renderCutoutFn = renderCutoutToBlob,
} = defineProps<{
  heavyAssets?: readonly HeavyAssetDescriptor[];
  isOfflineFn?: () => boolean;
  inferenceRunner?: BgInferenceRunner | null;
  decodeImageFn?: (source: Blob, device: DeviceProfile) => Promise<DecodedBgImage>;
  renderCutoutFn?: (
    cutout: CompositedCutout,
    options: RenderCutoutOptions,
  ) => Promise<ExportedCutoutBlob>;
}>();

const tool = getToolById('bg');
const device = detectDeviceProfile();
const session = useToolSession();
const runner = inferenceRunner ?? createBgInferenceRunner();

const shortcutsList: readonly ShortcutDisplayItem[] = [
  { keys: 'Space', label: 'Hold to compare original' },
  { keys: 'T', label: 'Transparent backdrop' },
  { keys: 'W', label: 'White backdrop' },
  { keys: '⌘/Ctrl + C', label: 'Copy cutout PNG' },
  { keys: '⌘/Ctrl + S', label: 'Download cutout' },
  { keys: 'Esc', label: 'Cancel / close sheet' },
  { keys: '?', label: 'Toggle shortcuts' },
];

// Heavy Asset download state
const assetLoadState = ref<HeavyAssetLoadState>('idle');
const assetDownloadProgress = ref<number | null>(null);
const assetErrorMessage = ref('');
const heavyAssetTotalBytes = computed(() => getHeavyAssetsTotalBytes(heavyAssets));
let assetAbortCtrl: AbortController | null = null;

// Source & segmentation state
const sourceFile = shallowRef<File | null>(null);
const originalUrl = ref('');
const decodedImage = shallowRef<DecodedBgImage | null>(null);
const upscaledMask = shallowRef<Uint8ClampedArray | null>(null);

// Preview & export state
const processedUrl = ref('');
const previewWidth = ref(0);
const previewHeight = ref(0);
const previewBytes = ref(0);
const previewBlob = shallowRef<Blob | null>(null);
const shareFile = shallowRef<File | null>(null);
const trimWasEmpty = ref(false);

// Refinement controls (recomputed instantaneously without re-running ML inference)
const backdrop = ref<BgBackdropPreset>('transparent');
const customHex = ref('#3b82f6');
const format = ref<BgOutputFormat>('png');
const threshold = ref(50);
const feather = ref(2);
const autoTrim = ref(false);
const trimPadding = ref(8);
const exportQuality = ref(92);

// Processing, guardrails, and UI feedback
const processing = ref(false);
const exporting = ref(false);
const statusLabel = ref('Removing background locally…');
const progressPct = ref<number | null>(null);
const guardrailWarnings = ref<readonly GuardrailWarning[]>([]);
const guardrailAccepted = ref(false);
const errorMessage = ref('');
const errorCode = ref('');
const showDiagnostics = ref(false);
const mobileInspectorOpen = ref(false);
const showShortcuts = ref(false);
const toastMessage = ref('');
const toastTone = ref<'default' | 'success' | 'warning' | 'danger'>('default');

let previewSeq = 0;
let previewDebounceTimer: ReturnType<typeof setTimeout> | null = null;

const hasImage = computed(() => sourceFile.value !== null && decodedImage.value !== null);
const hasMask = computed(() => upscaledMask.value !== null);
const busy = computed(
  () => processing.value || exporting.value || assetLoadState.value === 'downloading',
);
const blockedByGuardrail = computed(
  () => guardrailWarnings.value.length > 0 && !guardrailAccepted.value,
);

const resolvedBackdrop = computed<BackdropConfig>(() => {
  if (backdrop.value === 'transparent') {
    return { kind: 'transparent' };
  }
  if (backdrop.value === 'custom') {
    const parsed = parseHexColor(customHex.value);
    return { kind: 'solid', color: parsed ?? PRESET_BACKDROP_COLORS.white };
  }
  return { kind: 'solid', color: PRESET_BACKDROP_COLORS[backdrop.value] };
});

const exportButtonLabel = computed(() => {
  if (exporting.value) return 'Exporting…';
  return `Download ${format.value.toUpperCase()}`;
});

function showToast(
  message: string,
  tone: 'default' | 'success' | 'warning' | 'danger' = 'default',
): void {
  toastTone.value = tone;
  toastMessage.value = message;
}

async function checkInitialAssetCache(): Promise<void> {
  try {
    const cached = await isHeavyAssetSetCached(heavyAssets);
    if (cached) {
      assetLoadState.value = 'ready';
    } else {
      assetLoadState.value = isOfflineFn() ? 'offline-uncached' : 'idle';
    }
  } catch {
    assetLoadState.value = isOfflineFn() ? 'offline-uncached' : 'idle';
  }
}

async function downloadHeavyAssets(): Promise<boolean> {
  if (assetLoadState.value === 'ready') return true;

  assetAbortCtrl?.abort();
  const ctrl = new AbortController();
  assetAbortCtrl = ctrl;
  assetLoadState.value = 'downloading';
  assetDownloadProgress.value = 0;
  assetErrorMessage.value = '';

  try {
    await ensureHeavyAssetsCached(heavyAssets, {
      isOffline: isOfflineFn,
      signal: ctrl.signal,
      onProgress: (p) => {
        assetDownloadProgress.value = Math.round(p.ratio * 100);
      },
    });
    assetLoadState.value = 'ready';
    assetDownloadProgress.value = 100;
    return true;
  } catch (error: unknown) {
    if (error instanceof HeavyAssetLoadError) {
      if (error.code === 'ABORTED') {
        assetLoadState.value = isOfflineFn() ? 'offline-uncached' : 'idle';
      } else if (error.code === 'OFFLINE_UNCACHED') {
        assetLoadState.value = 'offline-uncached';
      } else {
        assetLoadState.value = 'error';
        assetErrorMessage.value = error.message;
      }
    } else {
      assetLoadState.value = 'error';
      assetErrorMessage.value = 'Could not download background removal model. Connect and retry.';
    }
    return false;
  } finally {
    if (assetAbortCtrl === ctrl) {
      assetAbortCtrl = null;
    }
  }
}

function cancelAssetDownload(): void {
  assetAbortCtrl?.abort();
}

async function handleDownloadOrRetryAssets(): Promise<void> {
  const ready = await downloadHeavyAssets();
  if (ready && hasImage.value && !hasMask.value && !blockedByGuardrail.value) {
    await runSegmentationForCurrentImage();
  }
}

function computeCurrentCutout(): CompositedCutout | null {
  const img = decodedImage.value;
  const mask = upscaledMask.value;
  if (!img || !mask) return null;

  const refined = refineAlphaMatte(mask, img.width, img.height, {
    threshold: threshold.value,
    feather: feather.value,
  });

  let trim = null;
  if (autoTrim.value) {
    trim = computeAutoTrimBounds(refined, img.width, img.height, {
      alphaCutoff: 16,
      paddingPx: trimPadding.value,
    });
    trimWasEmpty.value = trim.isEmpty;
  } else {
    trimWasEmpty.value = false;
  }

  return compositeCutoutRgba(img.rgba, refined, img.width, img.height, {
    backdrop: resolvedBackdrop.value,
    trim,
  });
}

async function recomputePreview(): Promise<void> {
  const cutout = computeCurrentCutout();
  if (!cutout) return;

  const mySeq = ++previewSeq;
  try {
    const rendered = await renderCutoutFn(cutout, {
      format: 'png',
      quality: 92,
    });
    if (mySeq !== previewSeq) return;

    if (processedUrl.value) {
      session.urls.revoke(processedUrl.value);
    }
    processedUrl.value = session.urls.create(rendered.blob);
    previewWidth.value = rendered.width;
    previewHeight.value = rendered.height;
    previewBytes.value = rendered.bytes.byteLength;
    previewBlob.value = rendered.blob;

    const outputName = buildCutoutFilename(sourceFile.value?.name ?? 'image', 'png');
    shareFile.value = new File([rendered.blob], outputName, { type: rendered.mime });
  } catch (error: unknown) {
    if (mySeq !== previewSeq) return;
    errorMessage.value =
      error instanceof Error ? error.message : 'Failed to render cutout preview.';
    errorCode.value = 'PREVIEW_RENDER_FAILED';
  }
}

async function runSegmentationForCurrentImage(): Promise<void> {
  const img = decodedImage.value;
  if (!img || blockedByGuardrail.value) return;

  if (assetLoadState.value !== 'ready') {
    const ready = await downloadHeavyAssets();
    if (!ready) return;
  }

  processing.value = true;
  progressPct.value = 10;
  statusLabel.value = 'Removing background locally…';
  errorMessage.value = '';
  errorCode.value = '';
  showDiagnostics.value = false;

  try {
    const maskResult = await runner.segment({
      rgba: img.rgba,
      width: img.width,
      height: img.height,
      onProgress: (p) => {
        progressPct.value = Math.max(10, Math.min(98, Math.round(p * 100)));
      },
    });

    upscaledMask.value = upscaleMaskBilinear(
      maskResult.mask,
      maskResult.width,
      maskResult.height,
      img.width,
      img.height,
    );
    await recomputePreview();
    session.markDirty();
  } catch (error: unknown) {
    if (error instanceof BgInferenceError) {
      if (error.code === 'CANCELLED') {
        showToast('Background removal cancelled.');
        return;
      }
      if (error.code === 'OFFLINE_UNCACHED') {
        assetLoadState.value = 'offline-uncached';
        return;
      }
      errorMessage.value = error.message;
      errorCode.value = error.code;
      showDiagnostics.value = true;
    } else {
      errorMessage.value = 'Unexpected error removing background locally.';
      errorCode.value = 'BG_SEGMENT_FAILED';
      showDiagnostics.value = true;
    }
  } finally {
    processing.value = false;
    progressPct.value = null;
  }
}

async function handleFilesPicked(files: File[]): Promise<void> {
  const file = files[0];
  if (!file) return;

  runner.cancel();
  errorMessage.value = '';
  errorCode.value = '';
  showDiagnostics.value = false;
  trimWasEmpty.value = false;
  upscaledMask.value = null;

  if (originalUrl.value) {
    session.urls.revoke(originalUrl.value);
    originalUrl.value = '';
  }
  if (processedUrl.value) {
    session.urls.revoke(processedUrl.value);
    processedUrl.value = '';
  }
  previewBlob.value = null;
  shareFile.value = null;

  try {
    const decoded = await decodeImageFn(file, device);
    sourceFile.value = file;
    decodedImage.value = decoded;
    originalUrl.value = session.urls.create(file);

    const check = evaluateGuardrails({
      toolId: 'bg',
      device,
      totalBytes: file.size,
      imageWidth: decoded.naturalWidth,
      imageHeight: decoded.naturalHeight,
    });
    guardrailWarnings.value = check.softWarnings;
    guardrailAccepted.value = !check.hasSoftWarning;

    if (!blockedByGuardrail.value) {
      await runSegmentationForCurrentImage();
    }
  } catch (error: unknown) {
    errorMessage.value =
      error instanceof Error ? error.message : 'Could not decode image. Use PNG, JPEG, or WebP.';
    errorCode.value = 'DECODE_FAILED';
  }
}

function handleCancelProcessing(): void {
  runner.cancel();
  assetAbortCtrl?.abort();
  processing.value = false;
  progressPct.value = null;
}

function handleAcceptGuardrail(): void {
  guardrailAccepted.value = true;
  void runSegmentationForCurrentImage();
}

function handleBackdropUpdate(next: BgBackdropPreset): void {
  backdrop.value = next;
  if (next === 'transparent' && format.value === 'jpeg') {
    format.value = 'png';
  }
}

async function handleDownloadCutout(): Promise<void> {
  if (!hasMask.value || exporting.value) return;
  const cutout = computeCurrentCutout();
  if (!cutout) return;

  exporting.value = true;
  errorMessage.value = '';
  try {
    const targetFormat: BgOutputFormat =
      backdrop.value === 'transparent' && format.value === 'jpeg' ? 'png' : format.value;
    const exported = await renderCutoutFn(cutout, {
      format: targetFormat,
      quality: exportQuality.value,
    });
    const fileName = buildCutoutFilename(sourceFile.value?.name ?? 'image', targetFormat);
    const url = session.urls.create(exported.blob);

    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);

    setTimeout(() => session.urls.revoke(url), 1000);
    shareFile.value = new File([exported.blob], fileName, { type: exported.mime });
    session.markClean();
    showToast(`Downloaded ${fileName} (${formatByteSize(exported.bytes.byteLength)}).`, 'success');
  } catch (error: unknown) {
    errorMessage.value = error instanceof Error ? error.message : 'Could not export cutout image.';
    errorCode.value = 'EXPORT_FAILED';
    showDiagnostics.value = true;
  } finally {
    exporting.value = false;
  }
}

async function handleCopyImage(): Promise<void> {
  if (!hasMask.value) return;
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard ||
    typeof navigator.clipboard.write !== 'function' ||
    typeof ClipboardItem === 'undefined'
  ) {
    showToast('Image clipboard copy is not supported in this browser.', 'warning');
    return;
  }

  try {
    let pngBlob = previewBlob.value;
    if (!pngBlob) {
      const cutout = computeCurrentCutout();
      if (!cutout) return;
      const rendered = await renderCutoutFn(cutout, { format: 'png', quality: 92 });
      pngBlob = rendered.blob;
    }
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
    showToast('Cutout copied to clipboard.', 'success');
  } catch {
    showToast('Could not copy image to clipboard.', 'danger');
  }
}

function handleWipe(): void {
  if (previewDebounceTimer !== null) {
    clearTimeout(previewDebounceTimer);
    previewDebounceTimer = null;
  }
  previewSeq++;
  runner.cancel();
  assetAbortCtrl?.abort();
  processing.value = false;
  exporting.value = false;
  progressPct.value = null;

  sourceFile.value = null;
  decodedImage.value = null;
  upscaledMask.value = null;
  originalUrl.value = '';
  processedUrl.value = '';
  previewWidth.value = 0;
  previewHeight.value = 0;
  previewBytes.value = 0;
  previewBlob.value = null;
  shareFile.value = null;
  trimWasEmpty.value = false;
  guardrailWarnings.value = [];
  guardrailAccepted.value = false;
  errorMessage.value = '';
  errorCode.value = '';
  showDiagnostics.value = false;
  mobileInspectorOpen.value = false;

  session.urls.revokeAll();
  session.markClean();
}

watch([backdrop, customHex, threshold, feather, autoTrim, trimPadding], () => {
  if (!hasMask.value) return;
  if (previewDebounceTimer !== null) clearTimeout(previewDebounceTimer);
  previewDebounceTimer = setTimeout(() => {
    void recomputePreview();
  }, 30);
});

session.onCleanup(() => {
  if (previewDebounceTimer !== null) {
    clearTimeout(previewDebounceTimer);
    previewDebounceTimer = null;
  }
  assetAbortCtrl?.abort();
  runner.dispose();
});

onMounted(() => {
  void checkInitialAssetCache();
});

onBeforeUnmount(() => {
  if (previewDebounceTimer !== null) {
    clearTimeout(previewDebounceTimer);
  }
  assetAbortCtrl?.abort();
});

useKeyboardShortcuts(() => [
  {
    id: 'backdrop-transparent',
    keys: 'T',
    label: 'Transparent backdrop',
    match: (e) => e.key.toLowerCase() === 't' && !e.metaKey && !e.ctrlKey && !e.altKey,
    handler: () => {
      if (hasMask.value) handleBackdropUpdate('transparent');
    },
  },
  {
    id: 'backdrop-white',
    keys: 'W',
    label: 'White backdrop',
    match: (e) => e.key.toLowerCase() === 'w' && !e.metaKey && !e.ctrlKey && !e.altKey,
    handler: () => {
      if (hasMask.value) handleBackdropUpdate('white');
    },
  },
  {
    id: 'copy-cutout',
    keys: '⌘C',
    label: 'Copy cutout PNG',
    match: (e) => isPrimaryModifier(e) && e.key.toLowerCase() === 'c',
    handler: () => {
      if (hasMask.value && !busy.value) void handleCopyImage();
    },
  },
  {
    id: 'download-cutout',
    keys: '⌘S',
    label: 'Download cutout',
    allowInInput: true,
    match: (e) => isPrimaryModifier(e) && e.key.toLowerCase() === 's',
    handler: () => {
      if (hasMask.value && !busy.value) void handleDownloadCutout();
    },
  },
  {
    id: 'escape',
    keys: 'Esc',
    label: 'Cancel / close sheet',
    allowInInput: true,
    match: (e) => e.key === 'Escape',
    handler: () => {
      if (processing.value || assetLoadState.value === 'downloading') {
        handleCancelProcessing();
      } else if (showShortcuts.value) {
        showShortcuts.value = false;
      } else if (mobileInspectorOpen.value) {
        mobileInspectorOpen.value = false;
      }
    },
  },
  {
    id: 'toggle-shortcuts',
    keys: '?',
    label: 'Toggle shortcuts',
    match: (e) => e.key === '?' && !e.metaKey && !e.ctrlKey && !e.altKey,
    handler: () => {
      if (hasImage.value) showShortcuts.value = !showShortcuts.value;
    },
  },
]);
</script>

<template>
  <!-- STAGE 1: Centered focal dropzone + transparent Heavy Asset cue -->
  <section
    v-if="!hasImage"
    class="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-4 py-8"
  >
    <header class="text-center">
      <h1 class="text-xl font-medium tracking-tight text-ink">
        {{ tool.name }}
      </h1>
      <p class="mt-1.5 text-sm leading-relaxed text-ink-secondary">
        Cut out portraits and objects locally with instant edge feathering and transparent PNG
        export.
      </p>
    </header>

    <div class="w-full">
      <HeavyAssetCue
        asset-label="Background removal model (U2-Net-P + WASM)"
        :total-bytes="heavyAssetTotalBytes"
        :state="assetLoadState"
        :progress="assetDownloadProgress"
        :error-message="assetErrorMessage"
        @download="handleDownloadOrRetryAssets"
        @cancel="cancelAssetDownload"
        @retry="handleDownloadOrRetryAssets"
      />
    </div>

    <FileDropzone
      title="Drop an image to remove its background"
      formats="JPEG · PNG · WebP · Paste ⌘V"
      accept="image/jpeg,image/png,image/webp"
      enable-paste
      button-label="Choose image"
      @files="handleFilesPicked"
    />

    <div
      v-if="errorMessage"
      role="alert"
      class="w-full rounded-md border border-danger bg-surface-subtle px-3.5 py-2.5 text-xs text-danger"
    >
      {{ errorMessage }}
    </div>
  </section>

  <!-- STAGE 2: Active cutout & edge-refinement workbench -->
  <section v-else class="flex w-full flex-1 flex-col gap-3.5 py-1">
    <header class="flex items-start justify-between gap-3 sm:items-center">
      <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
        <h1 class="shrink-0 text-sm font-medium tracking-tight text-ink">
          {{ tool.name }}
        </h1>
        <span class="hidden h-3.5 w-px shrink-0 bg-border sm:inline-block" aria-hidden="true" />
        <p
          v-if="sourceFile && decodedImage"
          class="w-full truncate font-mono text-xs text-ink-secondary tabular-nums sm:w-auto"
        >
          {{ sourceFile.name }} · {{ previewWidth || decodedImage.width }}×{{
            previewHeight || decodedImage.height
          }}
          <template v-if="decodedImage.wasClamped"> · scaled for mobile memory</template>
          <template v-if="previewBytes > 0"> · {{ formatByteSize(previewBytes) }}</template>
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

    <HeavyAssetCue
      asset-label="Background removal model (U2-Net-P + WASM)"
      :total-bytes="heavyAssetTotalBytes"
      :state="assetLoadState"
      :progress="assetDownloadProgress"
      :error-message="assetErrorMessage"
      @download="handleDownloadOrRetryAssets"
      @cancel="cancelAssetDownload"
      @retry="handleDownloadOrRetryAssets"
    />

    <ProcessingGuardrailStrip
      :active="processing"
      :status-label
      :progress="progressPct"
      :warnings="guardrailWarnings"
      :override-accepted="guardrailAccepted"
      @cancel="handleCancelProcessing"
      @override="handleAcceptGuardrail"
    />

    <div
      v-if="trimWasEmpty"
      role="status"
      class="rounded-md border border-warning bg-surface-subtle px-3.5 py-2 text-xs text-ink-secondary"
    >
      Mask is fully transparent at this threshold — lower
      <strong class="text-ink">Mask threshold</strong> to restore the subject.
    </div>

    <div
      v-if="errorMessage"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-danger bg-surface-subtle px-3.5 py-2.5 text-xs text-ink"
    >
      <p class="font-medium text-danger">{{ errorMessage }}</p>
      <SuiteButton variant="outline" compact @click="runSegmentationForCurrentImage">
        Retry
      </SuiteButton>
    </div>

    <div v-if="showDiagnostics">
      <DiagnosticsBanner
        variant="error"
        :input="{
          toolId: 'bg',
          errorCode: errorCode || 'BG_SEGMENT_FAILED',
          message: errorMessage || 'Background removal failed.',
          fileMime: sourceFile?.type,
          fileSizeBytes: sourceFile?.size,
        }"
        @dismiss="showDiagnostics = false"
      />
    </div>

    <div class="flex flex-1 flex-col gap-4 md:flex-row">
      <div class="flex min-w-0 flex-1 flex-col gap-3">
        <StagePreviewFrame
          :original-url
          :processed-url
          original-label="Original"
          processed-label="Cutout"
          :alt="sourceFile ? `Background removal preview of ${sourceFile.name}` : 'Cutout preview'"
          :compare-enabled="Boolean(processedUrl)"
        />

        <!-- Pinned mobile bottom bar / crisp desktop action bar -->
        <div
          class="sticky bottom-0 z-20 -mx-4 border-t border-border-strong bg-surface px-4 py-3 md:static md:mx-0 md:rounded-lg md:border md:border-border md:p-2.5"
        >
          <ActionExportBar
            :share-file
            clear-label="Wipe"
            :disabled="busy"
            @shared="session.markClean()"
            @clear="handleWipe"
          >
            <SuiteButton
              variant="primary"
              shortcut="⌘S"
              :disabled="!hasMask || busy"
              @click="handleDownloadCutout"
            >
              {{ exportButtonLabel }}
            </SuiteButton>
            <SuiteButton
              variant="outline"
              shortcut="⌘C"
              :disabled="!hasMask || busy"
              @click="handleCopyImage"
            >
              Copy PNG
            </SuiteButton>
          </ActionExportBar>
        </div>
      </div>

      <InspectorPanel v-model:mobile-open="mobileInspectorOpen" title="Cutout" collapsible>
        <BgInspector
          :backdrop
          :custom-hex
          :format
          :threshold
          :feather
          :auto-trim
          :trim-padding
          :export-quality
          :disabled="busy"
          @update:backdrop="handleBackdropUpdate"
          @update:custom-hex="customHex = $event"
          @update:format="format = $event"
          @update:threshold="threshold = $event"
          @update:feather="feather = $event"
          @update:auto-trim="autoTrim = $event"
          @update:trim-padding="trimPadding = $event"
          @update:export-quality="exportQuality = $event"
          @replace-file="handleFilesPicked"
        />
      </InspectorPanel>
    </div>

    <SuiteToast :message="toastMessage" :tone="toastTone" @dismiss="toastMessage = ''" />
  </section>
</template>
