<script setup lang="ts">
import '@tools/ui/styles/workbench.css';
import { formatByteSize } from '@tools/core';
import {
  ActionExportBar,
  HeavyAssetCue,
  InspectorPanel,
  StagePreviewFrame,
  ToolFeedbackRegion,
  ToolIntakeStage,
  UiButton,
  UiToast,
  WindowDropVeil,
  WorkbenchHeader,
} from '@tools/ui';
import BgInspector from './BgInspector.vue';
import { getBgHeavyAssetDescriptors } from './bg-assets.ts';
import { useBgWorkbench, type BgWorkbenchOptions } from './useBgWorkbench.ts';

const {
  heavyAssets = getBgHeavyAssetDescriptors(),
  isOfflineFn = undefined,
  inferenceRunner = null,
  decodeImageFn = undefined,
  renderCutoutFn = undefined,
} = defineProps<BgWorkbenchOptions>();

const wb = useBgWorkbench({
  heavyAssets,
  isOfflineFn,
  inferenceRunner,
  decodeImageFn,
  renderCutoutFn,
});
</script>

<template>
  <ToolIntakeStage
    v-if="!wb.source.value"
    :workbench="wb"
    description="Cut out portraits and objects locally with instant edge feathering and transparent PNG export."
    drop-title="Drop an image to remove its background"
    formats="JPEG · PNG · WEBP · PASTE ⌘/Ctrl+V"
    accept="image/jpeg,image/png,image/webp"
    button-label="Choose image"
    @files="wb.handleFilesPicked"
  >
    <template #after-dropzone>
      <div v-if="wb.heavyAssets.state.value !== 'ready'" class="mt-4 w-full">
        <HeavyAssetCue
          :controller="wb.heavyAssets"
          asset-label="Background removal model"
          variant="outline"
          @download="wb.downloadAssets()"
          @retry="wb.downloadAssets(true)"
        />
      </div>
    </template>
  </ToolIntakeStage>

  <section v-else class="flex w-full flex-1 flex-col gap-3.5 py-1">
    <WorkbenchHeader :workbench="wb" :shortcuts="wb.shortcutsList">
      <template #meta>
        {{ wb.source.value.file.name }} ·
        {{ wb.preview.value?.width ?? wb.source.value.decoded.width }}×{{
          wb.preview.value?.height ?? wb.source.value.decoded.height
        }}
        <template v-if="wb.source.value.decoded.wasClamped"> · scaled for mobile memory</template>
        <template v-if="wb.preview.value">
          · {{ formatByteSize(wb.preview.value.bytes) }}
        </template>
      </template>
    </WorkbenchHeader>

    <HeavyAssetCue
      :controller="wb.heavyAssets"
      asset-label="Background removal model"
      @download="wb.downloadAssets()"
      @retry="wb.downloadAssets(true)"
    />

    <ToolFeedbackRegion
      :workbench="wb"
      fallback-error="Local background removal failed to complete."
      :file-mime="wb.source.value.file.type"
      :file-size-bytes="wb.source.value.file.size"
      @cancel="wb.handleCancelProcessing"
      @override="wb.handleAcceptGuardrail"
    >
      <template #error-actions>
        <UiButton variant="outline" compact @click="wb.runSegmentationForCurrentImage">
          Retry
        </UiButton>
      </template>
    </ToolFeedbackRegion>

    <div
      v-if="wb.trimWasEmpty.value"
      role="status"
      class="rounded-md border border-warning bg-surface-subtle px-3.5 py-2 text-xs text-ink-secondary"
    >
      Mask is fully transparent at this threshold — lower
      <strong class="text-ink">Mask threshold</strong> to restore the subject.
    </div>

    <div class="flex flex-1 flex-col gap-4 md:flex-row">
      <div class="flex min-w-0 flex-1 flex-col gap-3">
        <StagePreviewFrame
          :original-url="wb.source.value.url"
          :processed-url="wb.preview.value?.url ?? ''"
          original-label="Original"
          processed-label="Cutout"
          :alt="`Background removal preview of ${wb.source.value.file.name}`"
          :compare-enabled="Boolean(wb.preview.value)"
        />

        <ActionExportBar
          :share-file="wb.shareFile.value"
          clear-label="Reset"
          :disabled="wb.busy.value"
          @shared="wb.session.markClean()"
          @clear="wb.handleWipe"
        >
          <UiButton
            variant="primary"
            shortcut="⌘S"
            :disabled="!wb.hasMask.value || wb.busy.value"
            @click="wb.handleDownloadCutout"
          >
            {{ wb.exportButtonLabel.value }}
          </UiButton>
          <UiButton
            variant="outline"
            shortcut="⌘C"
            :disabled="!wb.hasMask.value || wb.busy.value"
            @click="wb.handleCopyImage"
          >
            Copy PNG
          </UiButton>
        </ActionExportBar>
      </div>

      <InspectorPanel v-model:mobile-open="wb.mobileInspectorOpen.value" title="Cutout" collapsible>
        <BgInspector :wb />
      </InspectorPanel>
    </div>

    <UiToast :toast="wb.toast" />
  </section>

  <WindowDropVeil :visible="wb.isWindowDragOver.value" />
</template>
