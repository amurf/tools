<script setup lang="ts">
import '@tools/ui/styles/workbench.css';
import { ref } from 'vue';
import {
  ActionExportBar,
  DiagnosticsBanner,
  InspectorPanel,
  SegmentedControl,
  ToolFeedbackRegion,
  ToolIntakeStage,
  UiButton,
  UiToast,
  WindowDropVeil,
  WorkbenchHeader,
} from '@tools/ui';
import PassportInspectorControls from './PassportInspectorControls.vue';
import PassportStageCanvas from './PassportStageCanvas.vue';
import {
  PASSPORT_MODE_OPTIONS,
  PASSPORT_SHORTCUTS,
  usePassportWorkbench,
} from './usePassportWorkbench.ts';

const stageRef = ref<InstanceType<typeof PassportStageCanvas> | null>(null);
const wb = usePassportWorkbench({ stageRef });
</script>

<template>
  <section class="flex w-full flex-1 flex-col">
    <ToolIntakeStage
      v-if="!wb.workingSource.value"
      :title="wb.tool.name"
      description="Shoot against a plain light wall in even light."
      drop-title="Drop a portrait photo here"
      drop-description="Frame official biometric dimensions, hit portal KB targets, and tile 300 DPI print sheets."
      formats="JPEG · PNG · WEBP · CAMERA"
      accept="image/*"
      button-label="Choose photo"
      footnote="Stays on your device · Zero uploads · Zero EXIF"
      @files="wb.handleFiles"
    >
      <template #error>
        <DiagnosticsBanner
          v-if="wb.showDiagnostics.value && wb.errorMessage.value"
          class="mt-4 w-full"
          variant="error"
          :description="wb.errorMessage.value"
          :input="{
            toolId: 'passport',
            errorCode: 'PASSPORT_LOAD_FAILED',
            fileMime: wb.sourceFile.value?.type,
            fileSizeBytes: wb.sourceFile.value?.size,
          }"
          @dismiss="wb.clearError"
        />
      </template>
    </ToolIntakeStage>

    <div v-else class="flex flex-1 flex-col gap-3 py-1">
      <WorkbenchHeader
        :title="wb.tool.name"
        :meta="wb.headerMeta.value"
        :shortcuts="PASSPORT_SHORTCUTS"
        :shortcuts-open="wb.showShortcuts.value"
        @open-settings="wb.mobileInspectorOpen.value = true"
        @update:shortcuts-open="wb.showShortcuts.value = $event"
      >
        <template #actions>
          <SegmentedControl
            :model-value="wb.mode.value"
            :options="PASSPORT_MODE_OPTIONS"
            label="Workspace view"
            compact
            @update:model-value="(v) => (wb.mode.value = v === 'sheet' ? 'sheet' : 'single')"
          />
        </template>
      </WorkbenchHeader>

      <ToolFeedbackRegion
        tool-id="passport"
        :processing="wb.processing.value"
        status-label="Rendering 300 DPI passport output locally…"
        :cancellable="false"
        :warnings="wb.guardrails.warnings.value"
        :override-accepted="wb.guardrails.overrideAccepted.value"
        :error-message="wb.errorMessage.value"
        error-code="PASSPORT_EXPORT_FAILED"
        :show-diagnostics="wb.showDiagnostics.value && Boolean(wb.errorMessage.value)"
        :file-mime="wb.sourceFile.value?.type"
        :file-size-bytes="wb.sourceFile.value?.size"
        @override="wb.guardrails.acceptOverride"
        @dismiss-error="wb.clearError"
      />

      <div class="flex flex-1 flex-col gap-3 md:flex-row md:items-start">
        <div class="flex min-w-0 flex-1 flex-col gap-3">
          <PassportStageCanvas ref="stageRef" :wb />

          <ActionExportBar
            :share-file="wb.exportedFile.value"
            clear-label="Reset"
            :disabled="wb.processing.value"
            @clear="wb.handleWipe"
          >
            <UiButton
              variant="primary"
              shortcut="⌘S"
              :disabled="
                wb.processing.value ||
                wb.guardrails.isBlocked.value ||
                (wb.mode.value === 'sheet' && wb.sheetLayout.value.count === 0)
              "
              @click="wb.handleExport"
            >
              {{ wb.exportButtonLabel.value }}
            </UiButton>
          </ActionExportBar>
        </div>

        <InspectorPanel
          title="Passport settings"
          collapsible
          :mobile-open="wb.mobileInspectorOpen.value"
          @update:mobile-open="wb.mobileInspectorOpen.value = $event"
        >
          <PassportInspectorControls :wb />
        </InspectorPanel>
      </div>
    </div>

    <UiToast :toast="wb.toast" />
  </section>

  <WindowDropVeil :visible="wb.isWindowDragOver.value" />
</template>
