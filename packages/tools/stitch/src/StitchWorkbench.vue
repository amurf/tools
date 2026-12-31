<script setup lang="ts">
import '@tools/ui/styles/workbench.css';
import { ref } from 'vue';
import {
  ActionExportBar,
  ToolFeedbackRegion,
  ToolIntakeStage,
  UiButton,
  UiToast,
  WindowDropVeil,
  WorkbenchHeader,
} from '@tools/ui';
import StitchImageStrip from './StitchImageStrip.vue';
import StitchInspector from './StitchInspector.vue';
import { useStitchWorkbench } from './useStitchWorkbench.ts';

const previewCanvasRef = ref<HTMLCanvasElement | null>(null);
const wb = useStitchWorkbench(previewCanvasRef);
</script>

<template>
  <section class="flex w-full flex-1 flex-col">
    <ToolIntakeStage
      v-if="wb.items.value.length === 0"
      :title="wb.tool.name"
      description="Stitch screenshots with seam overlap trim, build clean photo grids, or center front & back ID cards on a print-ready sheet."
      drop-title="Drop, pick, or paste (⌘/Ctrl + V) 2+ images"
      formats="PNG · JPEG · WEBP"
      accept=".jpg,.jpeg,.png,.webp,image/*"
      multiple
      button-label="Choose images"
      :error-message="wb.errorMessage.value"
      @files="wb.handleFilesPicked"
    />

    <div v-else class="flex w-full flex-1 flex-col gap-3 py-1">
      <WorkbenchHeader
        v-model:shortcuts-open="wb.showShortcuts.value"
        :title="wb.tool.name"
        :shortcuts="wb.shortcutsList"
        @open-settings="wb.mobileInspectorOpen.value = true"
      >
        <template #meta>
          {{ wb.items.value.length }} {{ wb.items.value.length === 1 ? 'image' : 'images' }} ·
          {{ wb.layoutPlan.value.width }}×{{ wb.layoutPlan.value.height }} px ·
          {{ wb.pixelBudgetLabel.value }}
          <span v-if="wb.layoutPlan.value.wasClamped" class="text-warning">
            · Scaled to fit browser size limit
          </span>
        </template>
      </WorkbenchHeader>

      <ToolFeedbackRegion
        tool-id="stitch"
        :processing="wb.processing.value"
        :status-label="wb.statusLabel.value"
        :warnings="wb.guardrails.warnings.value"
        :override-accepted="wb.guardrails.overrideAccepted.value"
        :error-message="wb.errorMessage.value"
        :error-code="wb.errorCode.value"
        :show-diagnostics="wb.showDiagnostics.value"
        fallback-error="Could not stitch the images locally."
        :file-size-bytes="wb.totalInputBytes.value"
        @cancel="wb.handleCancelProcessing"
        @override="wb.guardrails.acceptOverride"
        @dismiss-error="wb.clearError"
      />

      <div class="flex min-h-0 flex-1 flex-col gap-4 md:flex-row md:items-start">
        <div class="flex min-w-0 flex-1 flex-col gap-3">
          <div class="flex flex-1 flex-col rounded-lg border border-border bg-surface">
            <div
              class="flex items-center justify-between gap-2 border-b border-border px-3 py-2 text-xs"
            >
              <span class="font-medium text-ink">Live preview</span>
              <button
                type="button"
                class="inline-flex min-h-11 min-w-11 items-center justify-center rounded border border-border px-2.5 font-mono text-xs tabular-nums text-ink-secondary hover:bg-surface-subtle hover:text-ink cursor-pointer md:min-h-7 md:min-w-0"
                @click="wb.zoomLevel.value = wb.zoomLevel.value === 'fit' ? 'actual' : 'fit'"
              >
                {{ wb.zoomLevel.value === 'fit' ? 'Fit' : '100%' }}
              </button>
            </div>

            <div
              class="ui-checker-backdrop flex min-h-64 flex-1 items-center justify-center overflow-auto p-4"
            >
              <canvas
                ref="previewCanvasRef"
                role="img"
                :aria-label="`Stitched preview canvas (${wb.layoutPlan.value.width} by ${wb.layoutPlan.value.height} pixels)`"
                class="rounded border border-border/60 bg-transparent shadow-xs"
                :class="
                  wb.zoomLevel.value === 'fit'
                    ? 'max-h-[58dvh] max-w-full object-contain'
                    : 'max-w-none'
                "
              />
            </div>
          </div>

          <StitchImageStrip
            :items="wb.items.value"
            :mode="wb.settings.value.mode"
            :active-seam-index="wb.activeSeamIndex.value"
            :disabled="wb.processing.value"
            @move="wb.handleMoveItem"
            @rotate="wb.handleRotateItem"
            @remove="wb.handleRemoveItem"
            @select-seam="wb.activeSeamIndex.value = $event"
          />

          <ActionExportBar
            :share-file="wb.exportedFile.value"
            clear-label="Reset"
            :disabled="wb.processing.value"
            @clear="wb.handleWipe"
          >
            <UiButton
              variant="primary"
              shortcut="⌘S"
              :disabled="wb.processing.value || wb.guardrails.isBlocked.value"
              @click="wb.handleExport"
            >
              {{ wb.primaryExportLabel.value }}
            </UiButton>
            <UiButton
              variant="outline"
              shortcut="⌘C"
              :disabled="wb.processing.value || wb.guardrails.isBlocked.value"
              @click="wb.handleCopyImage"
            >
              <span :class="wb.copiedImage.value ? 'text-success' : ''">
                {{ wb.copiedImage.value ? 'Copied ✓' : 'Copy image' }}
              </span>
            </UiButton>
          </ActionExportBar>
        </div>

        <StitchInspector
          v-model:mobile-open="wb.mobileInspectorOpen.value"
          :settings="wb.settings.value"
          :image-count="wb.items.value.length"
          :active-seam-index="wb.activeSeamIndex.value"
          :active-seam="wb.activeSeam.value"
          :max-seam-overlap-px="wb.maxSeamOverlapPx.value"
          :detecting-overlap="wb.detectingOverlap.value"
          :disabled="wb.processing.value"
          @patch-settings="wb.patchSettings"
          @update-seam="wb.handleUpdateSeam"
          @auto-detect-overlap="wb.handleAutoDetectOverlap"
          @reset-seam="wb.handleResetSeam"
          @add-files="wb.handleFilesPicked"
        />
      </div>
    </div>

    <UiToast :toast="wb.toast" />
  </section>

  <WindowDropVeil :visible="wb.isWindowDragOver.value" />
</template>
