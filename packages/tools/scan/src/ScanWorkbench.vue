<script setup lang="ts">
import '@tools/ui/styles/workbench.css';
import { ref, useId } from 'vue';
import {
  ActionExportBar,
  DiagnosticsBanner,
  SegmentedControl,
  StagePreviewFrame,
  ToolFeedbackRegion,
  ToolIntakeStage,
  UiButton,
  UiToast,
  WindowDropVeil,
  WorkbenchHeader,
} from '@tools/ui';
import ScanInspector from './ScanInspector.vue';
import ScanPageStrip from './ScanPageStrip.vue';
import ScanQuadCanvas from './ScanQuadCanvas.vue';
import { SCAN_SHORTCUTS, SCAN_VIEW_MODE_OPTIONS, useScanWorkbench } from './useScanWorkbench.ts';

const quadCanvasRef = ref<InstanceType<typeof ScanQuadCanvas> | null>(null);
const stageCameraInputId = useId();
const stageCameraInputRef = ref<HTMLInputElement | null>(null);
const wb = useScanWorkbench({ quadCanvasRef });

function onCameraChange(e: Event): void {
  const t = e.target;
  if (!(t instanceof HTMLInputElement) || !t.files?.length) return;
  void wb.handleIncomingFiles(Array.from(t.files));
  t.value = '';
}
</script>

<template>
  <section class="flex w-full flex-1 flex-col">
    <ToolIntakeStage
      v-if="wb.pages.value.length === 0"
      :title="wb.tool.name"
      description="Dewarp paper documents and receipts, remove shadows, and export clean multi-page PDFs."
      drop-title="Drop document or receipt photos"
      drop-description="Paste, pick from gallery, or add multiple pages for one PDF."
      formats="JPEG · PNG · WEBP"
      accept=".jpg,.jpeg,.png,.webp,image/*"
      multiple
      button-label="Choose photos"
      :processing="wb.processing.value"
      :status-label="wb.statusLabel.value"
      :progress="wb.processingProgress.value"
      @files="wb.handleIncomingFiles"
      @cancel="wb.cancelPendingWork"
    >
      <template #after-dropzone>
        <div class="mt-4 flex items-center justify-center md:hidden">
          <label :for="stageCameraInputId" class="sr-only">Scan with camera</label>
          <input
            :id="stageCameraInputId"
            ref="stageCameraInputRef"
            type="file"
            accept="image/*"
            capture="environment"
            :disabled="wb.processing.value"
            class="sr-only"
            @change="onCameraChange"
          />
          <UiButton
            variant="outline"
            :disabled="wb.processing.value"
            @click="stageCameraInputRef?.click()"
          >
            Scan with camera
          </UiButton>
        </div>
      </template>

      <template #error>
        <DiagnosticsBanner
          v-if="wb.showDiagnostics.value && wb.errorMessage.value"
          class="mt-4 w-full"
          variant="error"
          heading="Could not load photo"
          :description="wb.errorMessage.value"
          :input="{
            toolId: 'scan',
            errorCode: wb.errorCode.value || 'DECODE_FAILED',
            fileMime: wb.primaryFileMime.value,
          }"
          @dismiss="wb.clearError"
        />
      </template>
    </ToolIntakeStage>

    <div v-else class="flex flex-1 flex-col gap-3 py-1">
      <WorkbenchHeader
        :title="wb.tool.name"
        :meta="wb.headerSummary.value"
        :shortcuts="SCAN_SHORTCUTS"
        :shortcuts-open="wb.showShortcuts.value"
        @open-settings="wb.mobileInspectorOpen.value = true"
        @update:shortcuts-open="wb.showShortcuts.value = $event"
      >
        <template #actions>
          <SegmentedControl
            :model-value="wb.viewMode.value"
            :options="SCAN_VIEW_MODE_OPTIONS"
            label="Workbench view"
            compact
            @update:model-value="wb.onViewModeChange"
          />
        </template>
      </WorkbenchHeader>

      <ToolFeedbackRegion
        tool-id="scan"
        :processing="wb.processing.value"
        :status-label="wb.statusLabel.value"
        :progress="wb.processingProgress.value"
        :warnings="wb.guardrails.warnings.value"
        :override-accepted="wb.guardrails.overrideAccepted.value"
        :error-message="wb.errorMessage.value"
        :error-code="wb.errorCode.value || 'PROCESS_FAILED'"
        :show-diagnostics="wb.showDiagnostics.value && Boolean(wb.errorMessage.value)"
        :file-mime="wb.primaryFileMime.value"
        :file-size-bytes="wb.totalInputBytes.value"
        @cancel="wb.cancelPendingWork"
        @override="wb.guardrails.acceptOverride"
        @dismiss-error="wb.clearError"
      />

      <div class="flex flex-1 flex-col gap-3 md:flex-row md:items-start">
        <div class="flex min-w-0 flex-1 flex-col gap-3">
          <template v-if="wb.activePage.value && wb.viewMode.value === 'corners'">
            <ScanQuadCanvas
              ref="quadCanvasRef"
              :image-url="wb.activePage.value.sourceUrl"
              :quad="wb.activePage.value.quad"
              :page-number="wb.activeIndex.value + 1"
              :disabled="wb.processing.value"
              @update:quad="wb.updateActiveQuad"
            />
            <div class="flex flex-wrap items-center gap-1.5">
              <UiButton
                variant="outline"
                compact
                :disabled="wb.processing.value"
                @click="wb.autoDetectActiveCorners"
              >
                Auto-detect corners
              </UiButton>
              <UiButton
                variant="outline"
                compact
                :disabled="wb.processing.value"
                @click="wb.resetActiveCorners"
              >
                Reset corners
              </UiButton>
              <UiButton
                variant="outline"
                compact
                shortcut="R"
                :disabled="wb.processing.value"
                @click="wb.activePage.value && wb.rotatePageById(wb.activePage.value.id)"
              >
                Rotate 90°
              </UiButton>
            </div>
          </template>

          <StagePreviewFrame
            v-else-if="wb.activePage.value"
            :original-url="wb.activePage.value.sourceUrl"
            :processed-url="wb.previewUrl.value"
            original-label="Original"
            processed-label="Scanned"
            :alt="`Before and after scan preview for page ${wb.activeIndex.value + 1}`"
          />

          <ScanPageStrip
            :pages="wb.pages.value"
            :active-page-id="wb.activePageId.value"
            :disabled="wb.processing.value"
            @select="wb.selectPage"
            @add-files="wb.handleIncomingFiles"
            @move="wb.movePage"
            @rotate="wb.rotatePageById"
            @remove="wb.removePage"
          />

          <ActionExportBar
            :share-file="wb.exportedFile.value"
            clear-label="Reset"
            :disabled="wb.processing.value"
            @clear="wb.resetWorkbench"
          >
            <UiButton
              variant="primary"
              shortcut="⌘S"
              :disabled="wb.processing.value || wb.guardrails.isBlocked.value"
              @click="wb.runExport"
            >
              {{ wb.exportButtonLabel.value }}
            </UiButton>
          </ActionExportBar>
        </div>

        <ScanInspector :wb />
      </div>
    </div>

    <UiToast :toast="wb.toast" />
  </section>

  <WindowDropVeil :visible="wb.isWindowDragOver.value" />
</template>
