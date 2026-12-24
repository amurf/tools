<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { ref, shallowRef } from 'vue';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  InspectorPanel,
  ProcessingGuardrailStrip,
  SegmentedControl,
  ShortcutsPopover,
  SuiteButton,
  SuiteToast,
} from '@suite/ui';
import PassportInspectorControls from './PassportInspectorControls.vue';
import PassportStageCanvas from './PassportStageCanvas.vue';
import { usePassportWorkbench } from './usePassportWorkbench.ts';

const stageRef = ref<InstanceType<typeof PassportStageCanvas> | null>(null);
const downloadAnchorRef = shallowRef<HTMLAnchorElement | null>(null);

const {
  tool,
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
  lastExportUrl,
  lastExportName,
  lastExportFile,
  mobileInspectorOpen,
  showShortcuts,
  guardrailWarnings,
  guardrailAccepted,
  errorMessage,
  showDiagnostics,
  toastMessage,
  toastTone,
  activePreset,
  activeSheet,
  activeDims,
  sheetLayout,
  dpiStatus,
  blockedByGuardrail,
  exportButtonLabel,
  handleFiles,
  handlePresetChange,
  handleModeChange,
  handleRotate90,
  handleResetFraming,
  handleResetLighting,
  handleExport,
  handleWipe,
} = usePassportWorkbench({ stageRef, downloadAnchorRef });
</script>

<template>
  <!-- Stage 1: Idle centered intake -->
  <section
    v-if="!workingSource"
    class="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center py-6"
  >
    <header class="mb-6 text-center">
      <h1 class="text-xl font-medium tracking-tight text-ink">
        {{ tool.name }}
      </h1>
      <p class="mt-2 text-sm leading-relaxed text-ink-secondary">
        Shoot against a plain light wall in even light — stays on your device.
      </p>
    </header>

    <FileDropzone
      title="Drop a portrait photo here"
      description="Frame official biometric dimensions, hit portal KB targets, and tile 300 DPI print sheets."
      formats="JPEG · PNG · WebP · Camera"
      accept="image/*"
      enable-paste
      button-label="Choose photo"
      @files="handleFiles"
    />

    <p class="mt-4 text-center text-xs text-ink-muted">
      Stays on your device · Zero uploads · Zero EXIF
    </p>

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

    <SuiteToast :message="toastMessage" :tone="toastTone" @dismiss="toastMessage = ''" />
  </section>

  <!-- Stage 2: Active Biometric Framing & Print-Sheet Workbench -->
  <section v-else class="flex flex-1 flex-col gap-3">
    <!-- Slim single-row workbench header -->
    <header class="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
      <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
        <h1 class="text-sm font-medium text-ink">
          {{ tool.name }}
        </h1>
        <span class="hidden text-border-strong sm:inline" aria-hidden="true">|</span>
        <p class="font-mono text-xs tabular-nums text-ink-secondary">
          {{ activePreset.shortLabel }} · {{ activeDims.widthPx }}×{{ activeDims.heightPx }} px ·
          300 DPI{{ mode === 'sheet' ? ` · ${sheetLayout.count}× on ${activeSheet.label}` : '' }}
        </p>
      </div>

      <div class="flex items-center gap-2">
        <SegmentedControl
          :model-value="mode"
          :options="modeOptions"
          label="Workspace view"
          compact
          @update:model-value="handleModeChange"
        />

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

    <ProcessingGuardrailStrip
      :active="exporting"
      status-label="Rendering 300 DPI passport output locally…"
      :cancellable="false"
      :warnings="guardrailWarnings"
      :override-accepted="guardrailAccepted"
      @override="guardrailAccepted = true"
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

      <InspectorPanel
        title="Passport settings"
        collapsible
        :mobile-open="mobileInspectorOpen"
        @update:mobile-open="(open) => (mobileInspectorOpen = open)"
      >
        <PassportInspectorControls
          :preset-id
          :custom-spec
          :dims="activeDims"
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

    <!-- Pinned Action / Export Bar -->
    <div
      class="sticky bottom-0 -mx-4 border-t border-border bg-surface/95 px-4 py-3 backdrop-blur-sm md:static md:mx-0 md:rounded-lg md:border md:bg-surface md:px-3.5 md:py-2.5"
    >
      <ActionExportBar
        :download-url="lastExportUrl"
        :download-name="lastExportName"
        :download-label="lastExportName ? `Download ${lastExportName}` : 'Download'"
        :share-file="lastExportFile"
        clear-label="Wipe"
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

    <a ref="downloadAnchorRef" class="hidden" aria-hidden="true" tabindex="-1">Download</a>
    <SuiteToast :message="toastMessage" :tone="toastTone" @dismiss="toastMessage = ''" />
  </section>
</template>
