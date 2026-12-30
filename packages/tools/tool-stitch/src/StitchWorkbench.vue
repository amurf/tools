<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { ref } from 'vue';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  ProcessingGuardrailStrip,
  SuiteButton,
  SuiteToast,
  WindowDropVeil,
  WorkbenchHeader,
} from '@suite/ui';
import StitchImageStrip from './StitchImageStrip.vue';
import StitchInspector from './StitchInspector.vue';
import { useStitchWorkbench } from './useStitchWorkbench.ts';

const previewCanvasRef = ref<HTMLCanvasElement | null>(null);

const {
  tool,
  isWindowDragOver,
  shortcutsList,
  items,
  activeSeamIndex,
  mode,
  gridColumns,
  idSheetPaper,
  idSheetSizing,
  gapPx,
  marginPx,
  background,
  exportFormat,
  jpegQuality,
  pdfPageSize,
  zoomLevel,
  mobileInspectorOpen,
  showShortcuts,
  processing,
  processingLabel,
  detectingOverlap,
  guardrailWarnings,
  guardrailAccepted,
  acceptGuardrailOverride,
  errorMessage,
  errorCode,
  showDiagnostics,
  toast,
  copiedImage,
  lastExportedFile,
  totalInputBytes,
  layoutPlan,
  pixelBudgetLabel,
  activeSeam,
  maxSeamOverlapPx,
  blockedByGuardrail,
  primaryExportLabel,
  handleFilesPicked,
  handleMoveItem,
  handleRotateItem,
  handleRemoveItem,
  handleModeChange,
  handleIdPaperChange,
  handleExportFormatChange,
  handleUpdateSeam,
  handleResetSeam,
  handleAutoDetectOverlap,
  handleCancelProcessing,
  handleExport,
  handleCopyImage,
  handleWipe,
} = useStitchWorkbench(previewCanvasRef);
</script>

<template>
  <section class="flex w-full flex-1 flex-col">
    <!-- STAGE 1: Centered focal dropzone + multi-image paste -->
    <div
      v-if="items.length === 0"
      class="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-8"
    >
      <header class="mb-6 text-center">
        <h1 class="text-xl font-medium tracking-tight text-ink">
          {{ tool.name }}
        </h1>
        <p class="mt-1.5 text-sm leading-relaxed text-ink-secondary">
          Stitch screenshots with seam overlap trim, build clean photo grids, or center front &amp;
          back ID cards on a print-ready sheet.
        </p>
      </header>

      <FileDropzone
        title="Drop, pick, or paste (⌘/Ctrl + V) 2+ images"
        formats="PNG · JPEG · WEBP"
        accept=".jpg,.jpeg,.png,.webp,image/*"
        multiple
        button-label="Choose images"
        @files="handleFilesPicked"
      />

      <p v-if="errorMessage" role="alert" class="mt-3 text-center text-xs text-danger">
        {{ errorMessage }}
      </p>
    </div>

    <!-- STAGE 2: Active stitch & layout workbench -->
    <div v-else class="flex w-full flex-1 flex-col gap-3">
      <WorkbenchHeader
        :title="tool.name"
        :shortcuts="shortcutsList"
        :shortcuts-open="showShortcuts"
        @open-settings="mobileInspectorOpen = true"
        @update:shortcuts-open="showShortcuts = $event"
      >
        <template #meta>
          {{ items.length }} {{ items.length === 1 ? 'image' : 'images' }} ·
          {{ layoutPlan.width }}×{{ layoutPlan.height }} px · {{ pixelBudgetLabel }}
          <span v-if="layoutPlan.wasClamped" class="text-warning">
            · Scaled to fit browser size limit
          </span>
        </template>
      </WorkbenchHeader>

      <ProcessingGuardrailStrip
        :active="processing"
        :status-label="processingLabel"
        :warnings="guardrailWarnings"
        :override-accepted="guardrailAccepted"
        @cancel="handleCancelProcessing"
        @override="acceptGuardrailOverride"
      />

      <DiagnosticsBanner
        v-if="showDiagnostics"
        :input="{
          toolId: 'stitch',
          errorCode,
          message: errorMessage,
          fileSizeBytes: totalInputBytes,
        }"
        variant="error"
        @dismiss="showDiagnostics = false"
      />

      <div class="flex min-h-0 flex-1 flex-col gap-4 md:flex-row md:items-start">
        <!-- Main Stage: Preview Canvas + Reorder Strip + Framed Action Bar -->
        <div class="flex min-w-0 flex-1 flex-col gap-3">
          <div class="flex flex-1 flex-col rounded-lg border border-border bg-surface">
            <div
              class="flex items-center justify-between gap-2 border-b border-border px-3 py-2 text-xs"
            >
              <span class="font-medium text-ink"> Live preview </span>
              <button
                type="button"
                class="inline-flex min-h-11 min-w-11 items-center justify-center rounded border border-border px-2.5 font-mono text-xs tabular-nums text-ink-secondary hover:bg-surface-subtle hover:text-ink cursor-pointer md:min-h-7 md:min-w-0"
                @click="zoomLevel = zoomLevel === 'fit' ? 'actual' : 'fit'"
              >
                {{ zoomLevel === 'fit' ? 'Fit' : '100%' }}
              </button>
            </div>

            <div
              class="suite-checker-backdrop flex min-h-64 flex-1 items-center justify-center overflow-auto p-4"
            >
              <canvas
                ref="previewCanvasRef"
                role="img"
                :aria-label="`Stitched preview canvas (${layoutPlan.width} by ${layoutPlan.height} pixels)`"
                class="rounded border border-border/60 bg-transparent shadow-xs"
                :class="
                  zoomLevel === 'fit' ? 'max-h-[58dvh] max-w-full object-contain' : 'max-w-none'
                "
              />
            </div>
          </div>

          <StitchImageStrip
            :items
            :mode
            :active-seam-index
            :disabled="processing"
            @move="handleMoveItem"
            @rotate="handleRotateItem"
            @remove="handleRemoveItem"
            @select-seam="activeSeamIndex = $event"
          />

          <ActionExportBar
            :share-file="lastExportedFile"
            clear-label="Reset"
            :disabled="processing"
            @clear="handleWipe"
          >
            <SuiteButton
              variant="primary"
              shortcut="⌘S"
              :disabled="processing || blockedByGuardrail"
              @click="handleExport"
            >
              {{ primaryExportLabel }}
            </SuiteButton>
            <SuiteButton
              variant="outline"
              shortcut="⌘C"
              :disabled="processing || blockedByGuardrail"
              @click="handleCopyImage"
            >
              <span :class="copiedImage ? 'text-success' : ''">
                {{ copiedImage ? 'Copied ✓' : 'Copy image' }}
              </span>
            </SuiteButton>
          </ActionExportBar>
        </div>

        <!-- Collapsible Inspector / Mobile Bottom Sheet -->
        <StitchInspector
          :mobile-open="mobileInspectorOpen"
          :mode
          :grid-columns
          :id-sheet-paper
          :id-sheet-sizing
          :gap-px
          :margin-px
          :background
          :export-format
          :jpeg-quality
          :pdf-page-size
          :image-count="items.length"
          :active-seam-index
          :active-seam
          :max-seam-overlap-px
          :detecting-overlap
          :disabled="processing"
          @update:mobile-open="mobileInspectorOpen = $event"
          @update:mode="handleModeChange"
          @update:grid-columns="gridColumns = $event"
          @update:id-sheet-paper="handleIdPaperChange"
          @update:id-sheet-sizing="idSheetSizing = $event"
          @update:gap-px="gapPx = $event"
          @update:margin-px="marginPx = $event"
          @update:background="background = $event"
          @update:export-format="handleExportFormatChange"
          @update:jpeg-quality="jpegQuality = $event"
          @update:pdf-page-size="pdfPageSize = $event"
          @update-seam="handleUpdateSeam"
          @auto-detect-overlap="handleAutoDetectOverlap"
          @reset-seam="handleResetSeam"
          @add-files="handleFilesPicked"
        />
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
