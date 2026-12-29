<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { formatByteSize, type DeviceProfile, type HeavyAssetDescriptor } from '@suite/core';
import {
  ActionExportBar,
  FileDropzone,
  HeavyAssetCue,
  InspectorPanel,
  ProcessingGuardrailStrip,
  StagePreviewFrame,
  SuiteButton,
  SuiteToast,
  WorkbenchHeader,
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
  toast,
  hasImage,
  hasMask,
  busy,
  exportButtonLabel,
  cancelAssetDownload,
  handleDownloadAssets,
  handleRetryAssets,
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
  <!-- STAGE 1: Centered focal dropzone + quiet Heavy Asset cue below -->
  <section
    v-if="!hasImage"
    class="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center py-8"
  >
    <header class="mb-6 text-center">
      <h1 class="text-xl font-medium tracking-tight text-ink">
        {{ tool.name }}
      </h1>
      <p class="mt-1.5 text-sm leading-relaxed text-ink-secondary">
        Cut out portraits and objects locally with instant edge feathering and transparent PNG
        export.
      </p>
    </header>

    <FileDropzone
      title="Drop an image to remove its background"
      formats="JPEG · PNG · WEBP · PASTE ⌘/Ctrl+V"
      accept="image/jpeg,image/png,image/webp"
      enable-paste
      button-label="Choose image"
      @files="handleFilesPicked"
    />

    <div v-if="assetLoadState !== 'ready'" class="mt-4 w-full">
      <HeavyAssetCue
        asset-label="Background removal model (U2-Net-P + WASM)"
        :total-bytes="heavyAssetTotalBytes"
        :state="assetLoadState"
        :progress="assetDownloadProgress"
        :error-message="assetErrorMessage"
        variant="outline"
        @download="handleDownloadAssets"
        @cancel="cancelAssetDownload"
        @retry="handleRetryAssets"
      />
    </div>

    <div
      v-if="errorMessage"
      role="alert"
      class="mt-3 w-full rounded-md border border-danger bg-surface-subtle px-3.5 py-2.5 text-xs text-danger"
    >
      {{ errorMessage }}
    </div>
  </section>

  <!-- STAGE 2: Active cutout & edge-refinement workbench -->
  <section v-else class="flex w-full flex-1 flex-col gap-3.5 py-1">
    <WorkbenchHeader
      v-model:shortcuts-open="showShortcuts"
      :title="tool.name"
      :shortcuts="shortcutsList"
      @open-settings="mobileInspectorOpen = true"
    >
      <template #meta>
        <template v-if="sourceFile && decodedImage">
          {{ sourceFile.name }} · {{ previewWidth || decodedImage.width }}×{{
            previewHeight || decodedImage.height
          }}
          <template v-if="decodedImage.wasClamped"> · scaled for mobile memory</template>
          <template v-if="previewBytes > 0"> · {{ formatByteSize(previewBytes) }}</template>
        </template>
      </template>
    </WorkbenchHeader>

    <HeavyAssetCue
      asset-label="Background removal model (U2-Net-P + WASM)"
      :total-bytes="heavyAssetTotalBytes"
      :state="assetLoadState"
      :progress="assetDownloadProgress"
      :error-message="assetErrorMessage"
      @download="handleDownloadAssets"
      @cancel="cancelAssetDownload"
      @retry="handleRetryAssets"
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

    <DiagnosticsBanner
      v-if="showDiagnostics"
      variant="error"
      :description="errorMessage || 'Local background removal failed to complete.'"
      :input="{
        toolId: 'bg',
        errorCode: errorCode || 'BG_SEGMENT_FAILED',
        message: 'Local background removal failed to complete.',
        fileMime: sourceFile?.type,
        fileSizeBytes: sourceFile?.size,
      }"
      @dismiss="
        showDiagnostics = false;
        errorMessage = '';
      "
    />

    <div
      v-else-if="errorMessage"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-danger bg-surface-subtle px-3.5 py-2.5 text-xs text-ink"
    >
      <p class="font-medium text-danger">{{ errorMessage }}</p>
      <SuiteButton variant="outline" compact @click="runSegmentationForCurrentImage">
        Retry
      </SuiteButton>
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

        <ActionExportBar
          :share-file
          clear-label="Reset"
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

    <SuiteToast
      :message="toast.message.value"
      :tone="toast.tone.value"
      :trigger="toast.trigger.value"
      @dismiss="toast.dismiss"
    />
  </section>
</template>
