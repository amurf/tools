<script setup lang="ts">
import '@tools/ui/styles/workbench.css';
import { ref } from 'vue';
import {
  ActionExportBar,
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
      :workbench="wb"
      description="Shoot against a plain light wall in even light."
      drop-title="Drop a portrait photo here"
      drop-description="Frame official biometric dimensions, hit portal KB targets, and tile 300 DPI print sheets."
      formats="JPEG · PNG · WEBP · CAMERA"
      accept="image/*"
      button-label="Choose photo"
      footnote="Stays on your device · Zero uploads · Zero EXIF"
      :file-mime="wb.sourceFile.value?.type"
      :file-size-bytes="wb.sourceFile.value?.size"
      @files="wb.handleFiles"
    />

    <div v-else class="flex flex-1 flex-col gap-3 py-1">
      <WorkbenchHeader :workbench="wb" :meta="wb.headerMeta.value" :shortcuts="PASSPORT_SHORTCUTS">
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
        :workbench="wb"
        :cancellable="false"
        :file-mime="wb.sourceFile.value?.type"
        :file-size-bytes="wb.sourceFile.value?.size"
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
