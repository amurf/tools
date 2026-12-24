<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { formatByteSize, type DeviceProfile, type HeavyAssetDescriptor } from '@suite/core';
import {
  ActionExportBar,
  FileDropzone,
  HeavyAssetCue,
  InspectorPanel,
  ProcessingGuardrailStrip,
  ShortcutsPopover,
  StagePreviewFrame,
  SuiteButton,
  SuiteToast,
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
import type { BgInferenceRunner } from './bg-inference.ts';
import type { CompositedCutout } from './matte-math.ts';
import { useBgWorkbench } from './useBgWorkbench.ts';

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

const {
  tool,
  session,
  shortcutsList,
  assetLoadState,
  assetDownloadProgress,
  assetErrorMessage,
  heavyAssetTotalBytes,
  sourceFile,
  originalUrl,
  decodedImage,
  processedUrl,
  previewWidth,
  previewHeight,
  previewBytes,
  shareFile,
  trimWasEmpty,
  backdrop,
  customHex,
  format,
  threshold,
  feather,
  autoTrim,
  trimPadding,
  exportQuality,
  processing,
  statusLabel,
  progressPct,
  guardrailWarnings,
  guardrailAccepted,
  errorMessage,
  errorCode,
  showDiagnostics,
  mobileInspectorOpen,
  showShortcuts,
  toastMessage,
  toastTone,
  hasImage,
  hasMask,
  busy,
  exportButtonLabel,
  cancelAssetDownload,
  handleDownloadOrRetryAssets,
  runSegmentationForCurrentImage,
  handleFilesPicked,
  handleCancelProcessing,
  handleAcceptGuardrail,
  handleBackdropUpdate,
  handleDownloadCutout,
  handleCopyImage,
  handleWipe,
} = useBgWorkbench({
  heavyAssets,
  isOfflineFn,
  inferenceRunner,
  decodeImageFn,
  renderCutoutFn,
});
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
          message: 'Local background removal failed to complete.',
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
