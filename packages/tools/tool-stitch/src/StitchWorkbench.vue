<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { ref } from 'vue';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  ProcessingGuardrailStrip,
  ShortcutsPopover,
  SuiteButton,
  SuiteToast,
} from '@suite/ui';
import StitchImageStrip from './StitchImageStrip.vue';
import StitchInspector from './StitchInspector.vue';
import { useStitchWorkbench } from './useStitchWorkbench.ts';

const previewCanvasRef = ref<HTMLCanvasElement | null>(null);

const {
  tool,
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
  errorMessage,
  errorCode,
  showDiagnostics,
  toastMessage,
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
  <!-- STAGE 1: Centered focal dropzone + multi-image paste -->
  <section
    v-if="items.length === 0"
    class="mx-auto flex w-full max-w-lg flex-1 flex-col items-center justify-center py-8"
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
      title="Drop, pick, or paste (⌘/Ctrl+V) 2+ images"
      formats="PNG · JPEG · WebP"
      accept="image/png,image/jpeg,image/webp"
      multiple
      enable-paste
      button-label="Choose images"
      @files="handleFilesPicked"
    />

    <p v-if="errorMessage" role="alert" class="mt-3 text-xs text-danger">
      {{ errorMessage }}
    </p>
  </section>

  <!-- STAGE 2: Active stitch & layout workbench -->
  <section v-else class="flex w-full flex-1 flex-col gap-3.5 py-1">
    <header class="flex items-start justify-between gap-3 sm:items-center">
      <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
        <h1 class="shrink-0 text-sm font-medium tracking-tight text-ink">
          {{ tool.name }}
        </h1>
        <span class="hidden h-3.5 w-px shrink-0 bg-border sm:inline-block" aria-hidden="true" />
        <p class="w-full truncate font-mono text-xs text-ink-secondary tabular-nums sm:w-auto">
          {{ items.length }} {{ items.length === 1 ? 'image' : 'images' }} ·
          {{ layoutPlan.width }}×{{ layoutPlan.height }} px · {{ pixelBudgetLabel }}
          <span v-if="layoutPlan.wasClamped" class="text-warning">
            · Scaled to fit browser canvas limit
          </span>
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

    <ProcessingGuardrailStrip
      :active="processing"
      :status-label="processingLabel"
      :warnings="guardrailWarnings"
      :override-accepted="guardrailAccepted"
      @cancel="handleCancelProcessing"
      @override="guardrailAccepted = true"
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
      <!-- Main Stage: Preview Canvas + Reorder Strip -->
      <div class="flex min-w-0 flex-1 flex-col gap-3">
        <div class="flex flex-1 flex-col rounded-lg border border-border bg-surface">
          <div
            class="flex items-center justify-between gap-2 border-b border-border px-3 py-2 text-xs"
          >
            <span class="font-medium text-ink"> Live preview </span>
            <button
              type="button"
              class="rounded border border-border px-2 py-1 font-mono text-xs text-ink-secondary hover:bg-surface-subtle hover:text-ink cursor-pointer"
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

    <!-- Pinned Bottom Action / Export Bar -->
    <div
      class="sticky bottom-0 -mx-4 border-t border-border bg-surface/95 px-4 py-2.5 backdrop-blur-xs md:static md:mx-0 md:rounded-lg md:border md:bg-surface md:px-3.5"
    >
      <ActionExportBar
        :share-file="lastExportedFile"
        clear-label="Wipe"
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

    <SuiteToast :message="toastMessage" tone="success" @dismiss="toastMessage = ''" />
  </section>
</template>
