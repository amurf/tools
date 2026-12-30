<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { formatByteSize } from '@suite/core';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  InspectorDisclosure,
  InspectorPanel,
  ProcessingGuardrailStrip,
  SegmentedControl,
  SuiteButton,
  SuiteSwitch,
  SuiteToast,
  WindowDropVeil,
  WorkbenchHeader,
} from '@suite/ui';
import PdfPageGrid from './PdfPageGrid.vue';
import PdfRedactStage from './PdfRedactStage.vue';
import { usePdfWorkbench } from './usePdfWorkbench.ts';

const {
  tool,
  isWindowDragOver,
  shortcutsList,
  pdfModeOptions,
  totalInputBytes,
  pages,
  activeIndex,
  redactMode,
  flattenAllPages,
  redactPreviewImage,
  redactLoading,
  stripMetadata,
  mobileInspectorOpen,
  showAdvanced,
  showShortcuts,
  processing,
  processingProgress,
  statusLabel,
  exportedFile,
  guardrailWarnings,
  guardrailAccepted,
  acceptGuardrailOverride,
  errorMessage,
  showDiagnostics,
  toast,
  activePage,
  selectedPages,
  totalRedactionCount,
  blockedByGuardrail,
  setPdfMode,
  handleAddRedaction,
  handleUndoRedaction,
  handleClearPageRedactions,
  openRedactForPage,
  goToPrevPage,
  goToNextPage,
  handleFilesPicked,
  handleRotatePage,
  handleDeletePage,
  handleMovePage,
  togglePageSelected,
  selectAllPages,
  handleExportMergedPdf,
  handleExportSplitZip,
  handleCancel,
  handleRetryFailedAction,
  handleClearAll,
} = usePdfWorkbench();
</script>

<template>
  <!-- STAGE 1: Centered dropzone -->
  <section
    v-if="pages.length === 0"
    class="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center py-8"
  >
    <header class="mb-6 text-center">
      <h1 class="text-xl font-medium tracking-tight text-ink">
        {{ tool.name }}
      </h1>
      <p class="mt-1.5 text-sm leading-relaxed text-ink-secondary">
        Merge, reorder, rotate, split, strip metadata, and permanently redact PDFs.
      </p>
    </header>

    <FileDropzone
      title="Drop PDFs or images to organize or redact"
      formats="PDF · JPEG · PNG"
      accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
      multiple
      button-label="Choose PDFs or images"
      :disabled="processing"
      @files="handleFilesPicked"
    />

    <ProcessingGuardrailStrip
      :active="processing"
      :status-label
      :progress="processingProgress"
      class="mt-4 w-full"
      @cancel="handleCancel"
    />

    <p
      v-if="errorMessage"
      role="alert"
      class="mt-3 w-full rounded-md border border-danger bg-surface-subtle px-3.5 py-2.5 text-center text-xs font-medium text-danger"
    >
      {{ errorMessage }}
    </p>
  </section>

  <!-- STAGE 2: Visual Thumbnail Grid / Interactive Redact Stage + Inspector -->
  <section v-else class="flex w-full flex-1 flex-col gap-3.5 py-1">
    <WorkbenchHeader
      v-model:shortcuts-open="showShortcuts"
      :title="tool.name"
      :shortcuts="shortcutsList"
      @open-settings="mobileInspectorOpen = true"
    >
      <template #meta>
        {{ pages.length }} {{ pages.length === 1 ? 'page' : 'pages' }} ·
        {{ formatByteSize(totalInputBytes) }}
        <span v-if="totalRedactionCount > 0" class="text-ink">
          · {{ totalRedactionCount }} redaction {{ totalRedactionCount === 1 ? 'box' : 'boxes' }}
        </span>
        <span v-if="selectedPages.length > 0"> · {{ selectedPages.length }} selected</span>
      </template>

      <template #actions>
        <SegmentedControl
          :model-value="redactMode ? 'redact' : 'organize'"
          :options="pdfModeOptions"
          label="PDF workspace mode"
          compact
          @update:model-value="setPdfMode"
        />
      </template>
    </WorkbenchHeader>

    <ProcessingGuardrailStrip
      :active="processing"
      :status-label
      :progress="processingProgress"
      :warnings="guardrailWarnings"
      :override-accepted="guardrailAccepted"
      @cancel="handleCancel"
      @override="acceptGuardrailOverride"
    />

    <DiagnosticsBanner
      v-if="showDiagnostics"
      variant="error"
      :description="errorMessage || 'PDF operation failed.'"
      :input="{
        toolId: 'pdf',
        errorCode: 'PDF_FAILED',
        message: errorMessage,
        fileMime: 'application/pdf',
        fileSizeBytes: totalInputBytes,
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
      <SuiteButton variant="outline" compact @click="handleRetryFailedAction"> Retry </SuiteButton>
    </div>

    <div class="flex flex-1 flex-col gap-4 md:flex-row">
      <!-- Main stage: Redact canvas OR Thumbnail grid -->
      <div class="flex min-w-0 flex-1 flex-col gap-3">
        <PdfRedactStage
          v-if="redactMode && activePage"
          :page="activePage"
          :page-index="activeIndex"
          :page-count="pages.length"
          :preview-image="redactPreviewImage"
          :loading="redactLoading"
          @prev="goToPrevPage"
          @next="goToNextPage"
          @add-redaction="handleAddRedaction"
          @undo-redaction="handleUndoRedaction"
          @clear-redactions="handleClearPageRedactions"
        />

        <PdfPageGrid
          v-else
          :pages
          :active-index
          @select-active="activeIndex = $event"
          @toggle-select="togglePageSelected"
          @move="handleMovePage"
          @redact="openRedactForPage"
          @rotate="handleRotatePage"
          @delete="handleDeletePage"
        />

        <!-- Pinned mobile bottom bar / clean desktop action bar -->
        <ActionExportBar
          :share-file="exportedFile"
          clear-label="Reset"
          :disabled="processing"
          @clear="handleClearAll"
        >
          <SuiteButton
            variant="primary"
            :disabled="processing || blockedByGuardrail"
            shortcut="⌘S"
            @click="handleExportMergedPdf()"
          >
            {{
              flattenAllPages || totalRedactionCount > 0
                ? `Export Flattened PDF (${pages.length})`
                : `Export PDF (${pages.length})`
            }}
          </SuiteButton>
          <SuiteButton
            v-if="selectedPages.length > 0"
            variant="outline"
            :disabled="processing || blockedByGuardrail"
            @click="handleExportMergedPdf(selectedPages)"
          >
            Extract selected ({{ selectedPages.length }})
          </SuiteButton>
          <SuiteButton
            v-if="pages.length > 1"
            variant="outline"
            :disabled="processing || blockedByGuardrail"
            @click="handleExportSplitZip"
          >
            Split to ZIP
          </SuiteButton>
        </ActionExportBar>
      </div>

      <!-- Desktop 268px Inspector / Mobile Bottom Sheet -->
      <InspectorPanel v-model:mobile-open="mobileInspectorOpen" title="PDF options" collapsible>
        <SuiteSwitch v-model="stripMetadata" label="Strip metadata" />

        <InspectorDisclosure v-model="showAdvanced" label="Advanced" summary="Flatten, select">
          <SuiteSwitch
            v-model="flattenAllPages"
            label="Flatten all pages"
            description="Rasterizes every page into an image-only PDF with zero selectable text."
          />

          <div class="space-y-1.5">
            <span class="block text-[11px] font-medium text-ink-secondary">Page selection</span>
            <div class="flex gap-1.5">
              <SuiteButton variant="outline" compact class="flex-1" @click="selectAllPages(true)">
                Select all
              </SuiteButton>
              <SuiteButton variant="outline" compact class="flex-1" @click="selectAllPages(false)">
                Deselect
              </SuiteButton>
            </div>
          </div>
        </InspectorDisclosure>

        <div class="border-t border-border pt-3">
          <FileDropzone
            title="Append PDFs or images"
            accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
            multiple
            compact
            button-label="Add files"
            :disabled="processing"
            @files="handleFilesPicked"
          />
          <p class="mt-2.5 text-[11px] leading-relaxed text-ink-muted">
            Redacted pages are automatically rasterized on export so underlying text is destroyed.
          </p>
        </div>
      </InspectorPanel>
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
