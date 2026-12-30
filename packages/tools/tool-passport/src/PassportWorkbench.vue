<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { ref } from 'vue';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  InspectorPanel,
  ProcessingGuardrailStrip,
  SegmentedControl,
  SuiteButton,
  SuiteToast,
  WindowDropVeil,
  WorkbenchHeader,
} from '@suite/ui';
import PassportInspectorControls from './PassportInspectorControls.vue';
import PassportStageCanvas from './PassportStageCanvas.vue';
import { usePassportWorkbench } from './usePassportWorkbench.ts';

const stageRef = ref<InstanceType<typeof PassportStageCanvas> | null>(null);

const {
  tool,
  isWindowDragOver,
  modeOptions,
  shortcutsList,
  sourceFile,
  workingSource,
  scaledForMobile,
  mode,
  presetId,
  customSpec,
  framing,
  lighting,
  showOverlay,
  comparingOriginal,
  portalTargetKb,
  sheetId,
  sheetFormat,
  showCropMarks,
  includeGap,
  exporting,
  lastExportFile,
  mobileInspectorOpen,
  showShortcuts,
  guardrailWarnings,
  guardrailAccepted,
  acceptGuardrailOverride,
  errorMessage,
  showDiagnostics,
  toast,
  activePreset,
  activeDims,
  sheetLayout,
  dpiStatus,
  blockedByGuardrail,
  headerMeta,
  exportButtonLabel,
  handleFiles,
  handlePresetChange,
  handleModeChange,
  handleRotate90,
  handleResetFraming,
  handleResetLighting,
  handleExport,
  handleWipe,
} = usePassportWorkbench({ stageRef });
</script>

<template>
  <section class="flex w-full flex-1 flex-col">
    <!-- Stage 1: Idle centered intake -->
    <div
      v-if="!workingSource"
      class="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-8"
    >
      <header class="mb-6 text-center">
        <h1 class="text-xl font-medium tracking-tight text-ink">
          {{ tool.name }}
        </h1>
        <p class="mt-1.5 text-sm leading-relaxed text-ink-secondary">
          Shoot against a plain light wall in even light.
        </p>
      </header>

      <FileDropzone
        title="Drop a portrait photo here"
        description="Frame official biometric dimensions, hit portal KB targets, and tile 300 DPI print sheets."
        formats="JPEG · PNG · WEBP · CAMERA"
        accept="image/*"
        button-label="Choose photo"
        footnote="Stays on your device · Zero uploads · Zero EXIF"
        @files="handleFiles"
      />

      <DiagnosticsBanner
        v-if="showDiagnostics && errorMessage"
        class="mt-4"
        variant="error"
        :input="{
          toolId: 'passport',
          errorCode: 'PASSPORT_LOAD_FAILED',
          message: errorMessage,
          fileMime: sourceFile?.type,
          fileSizeBytes: sourceFile?.size,
        }"
        @dismiss="showDiagnostics = false"
      />
    </div>

    <!-- Stage 2: Active Biometric Framing & Print-Sheet Workbench -->
    <div v-else class="flex flex-1 flex-col gap-3">
      <WorkbenchHeader
        :title="tool.name"
        :meta="headerMeta"
        :shortcuts="shortcutsList"
        :shortcuts-open="showShortcuts"
        @open-settings="mobileInspectorOpen = true"
        @update:shortcuts-open="showShortcuts = $event"
      >
        <template #actions>
          <SegmentedControl
            :model-value="mode"
            :options="modeOptions"
            label="Workspace view"
            compact
            @update:model-value="handleModeChange"
          />
        </template>
      </WorkbenchHeader>

      <ProcessingGuardrailStrip
        :active="exporting"
        status-label="Rendering 300 DPI passport output locally…"
        :cancellable="false"
        :warnings="guardrailWarnings"
        :override-accepted="guardrailAccepted"
        @override="acceptGuardrailOverride"
      />

      <DiagnosticsBanner
        v-if="showDiagnostics && errorMessage"
        variant="error"
        :input="{
          toolId: 'passport',
          errorCode: 'PASSPORT_EXPORT_FAILED',
          message: errorMessage,
          fileMime: sourceFile?.type,
          fileSizeBytes: sourceFile?.size,
        }"
        @dismiss="showDiagnostics = false"
      />

      <!-- Stage + Collapsible Desktop Inspector / Mobile Sheet -->
      <div class="flex flex-1 flex-col gap-3 md:flex-row md:items-start">
        <div class="flex min-w-0 flex-1 flex-col gap-3">
          <PassportStageCanvas
            ref="stageRef"
            :source="workingSource"
            :dims="activeDims"
            :biometrics="activePreset.biometrics"
            :framing
            :lighting
            :mode
            :sheet-layout
            :show-overlay
            :show-crop-marks
            :comparing-original
            :effective-dpi="dpiStatus.effectiveDpi"
            :is-low-resolution="dpiStatus.isLowResolution"
            :scaled-for-mobile
            @update:framing="(next) => (framing = next)"
            @update:comparing-original="(val) => (comparingOriginal = val)"
          />

          <ActionExportBar
            :share-file="lastExportFile"
            clear-label="Reset"
            :disabled="exporting"
            @clear="handleWipe"
          >
            <SuiteButton
              variant="primary"
              shortcut="⌘S"
              :disabled="
                exporting || blockedByGuardrail || (mode === 'sheet' && sheetLayout.count === 0)
              "
              @click="handleExport"
            >
              {{ exportButtonLabel }}
            </SuiteButton>
          </ActionExportBar>
        </div>

        <InspectorPanel
          title="Passport settings"
          collapsible
          :mobile-open="mobileInspectorOpen"
          @update:mobile-open="(open) => (mobileInspectorOpen = open)"
        >
          <PassportInspectorControls
            :preset-id
            :custom-spec
            :framing
            :lighting
            :mode
            :portal-target-kb
            :sheet-id
            :sheet-format
            :show-overlay
            :show-crop-marks
            :include-gap
            :sheet-tile-count="sheetLayout.count"
            :disabled="exporting"
            @update:preset-id="handlePresetChange"
            @update:custom-spec="(spec) => (customSpec = spec)"
            @update:framing="(next) => (framing = next)"
            @update:lighting="(next) => (lighting = next)"
            @update:portal-target-kb="(kb) => (portalTargetKb = kb)"
            @update:sheet-id="(id) => (sheetId = id)"
            @update:sheet-format="(fmt) => (sheetFormat = fmt)"
            @update:show-overlay="(val) => (showOverlay = val)"
            @update:show-crop-marks="(val) => (showCropMarks = val)"
            @update:include-gap="(val) => (includeGap = val)"
            @rotate90="handleRotate90"
            @reset-framing="handleResetFraming"
            @reset-lighting="handleResetLighting"
          />
        </InspectorPanel>
      </div>
    </div>

    <SuiteToast
      :message="toast.message.value"
      :tone="toast.tone.value"
      :trigger="toast.trigger.value"
      @dismiss="toast.dismiss"
    />
  </section>

  <WindowDropVeil :visible="isWindowDragOver" />
</template>
