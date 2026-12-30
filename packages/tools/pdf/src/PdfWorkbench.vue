<script setup lang="ts">
import '@tools/ui/styles/workbench.css';
import { formatByteSize } from '@tools/core';
import {
  ActionExportBar,
  FileDropzone,
  InspectorDisclosure,
  InspectorPanel,
  SegmentedControl,
  ToolFeedbackRegion,
  ToolIntakeStage,
  UiButton,
  UiSwitch,
  UiToast,
  WindowDropVeil,
  WorkbenchHeader,
} from '@tools/ui';
import PdfPageGrid from './PdfPageGrid.vue';
import PdfRedactStage from './PdfRedactStage.vue';
import { usePdfWorkbench } from './usePdfWorkbench.ts';

const wb = usePdfWorkbench();
</script>

<template>
  <ToolIntakeStage
    v-if="wb.pages.value.length === 0"
    :title="wb.tool.name"
    description="Merge, reorder, rotate, split, strip metadata, and permanently redact PDFs."
    drop-title="Drop PDFs or images to organize or redact"
    formats="PDF · JPEG · PNG"
    accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
    button-label="Choose PDFs or images"
    multiple
    :processing="wb.processing.value"
    :status-label="wb.statusLabel.value"
    :progress="wb.processingProgress.value"
    :error-message="wb.errorMessage.value"
    @files="wb.handleFilesPicked"
    @cancel="wb.handleCancel"
  />

  <section v-else class="flex w-full flex-1 flex-col gap-3.5 py-1">
    <WorkbenchHeader
      v-model:shortcuts-open="wb.showShortcuts.value"
      :title="wb.tool.name"
      :shortcuts="wb.shortcutsList"
      @open-settings="wb.mobileInspectorOpen.value = true"
    >
      <template #meta>
        {{ wb.pages.value.length }} {{ wb.pages.value.length === 1 ? 'page' : 'pages' }} ·
        {{ formatByteSize(wb.totalInputBytes.value) }}
        <span v-if="wb.totalRedactionCount.value > 0" class="text-ink">
          · {{ wb.totalRedactionCount.value }} redaction
          {{ wb.totalRedactionCount.value === 1 ? 'box' : 'boxes' }}
        </span>
        <span v-if="wb.selectedPages.value.length > 0">
          · {{ wb.selectedPages.value.length }} selected
        </span>
      </template>

      <template #actions>
        <SegmentedControl
          :model-value="wb.redactMode.value ? 'redact' : 'organize'"
          :options="wb.pdfModeOptions"
          label="PDF workspace mode"
          compact
          @update:model-value="wb.setPdfMode"
        />
      </template>
    </WorkbenchHeader>

    <ToolFeedbackRegion
      tool-id="pdf"
      :processing="wb.processing.value"
      :status-label="wb.statusLabel.value"
      :progress="wb.processingProgress.value"
      :warnings="wb.guardrails.warnings.value"
      :override-accepted="wb.guardrails.overrideAccepted.value"
      :error-message="wb.errorMessage.value"
      error-code="PDF_FAILED"
      :show-diagnostics="wb.showDiagnostics.value"
      fallback-error="PDF operation failed."
      file-mime="application/pdf"
      :file-size-bytes="wb.totalInputBytes.value"
      @cancel="wb.handleCancel"
      @override="wb.guardrails.acceptOverride"
      @dismiss-error="wb.clearError"
    >
      <template #error-actions>
        <UiButton variant="outline" compact @click="wb.handleRetryFailedAction">Retry</UiButton>
      </template>
    </ToolFeedbackRegion>

    <div class="flex flex-1 flex-col gap-4 md:flex-row">
      <div class="flex min-w-0 flex-1 flex-col gap-3">
        <PdfRedactStage
          v-if="wb.redactMode.value && wb.activePage.value"
          :page="wb.activePage.value"
          :page-index="wb.activeIndex.value"
          :page-count="wb.pages.value.length"
          :preview-image="wb.redactPreviewImage.value"
          :loading="wb.redactLoading.value"
          @prev="wb.stepPage(-1)"
          @next="wb.stepPage(1)"
          @add-redaction="wb.handleAddRedaction"
          @undo-redaction="wb.handleUndoRedaction"
          @clear-redactions="wb.handleClearPageRedactions"
        />

        <PdfPageGrid
          v-else
          :pages="wb.pages.value"
          :active-index="wb.activeIndex.value"
          @select-active="wb.activeIndex.value = $event"
          @toggle-select="wb.togglePageSelected"
          @move="wb.handleMovePage"
          @redact="wb.openRedactForPage"
          @rotate="wb.handleRotatePage"
          @delete="wb.handleDeletePage"
        />

        <ActionExportBar
          :share-file="wb.exportedFile.value"
          clear-label="Reset"
          :disabled="wb.processing.value"
          @clear="wb.handleClearAll"
        >
          <UiButton
            variant="primary"
            :disabled="wb.processing.value || wb.guardrails.isBlocked.value"
            shortcut="⌘S"
            @click="wb.handleExportMergedPdf()"
          >
            {{
              wb.flattenAllPages.value || wb.totalRedactionCount.value > 0
                ? `Export Flattened PDF (${wb.pages.value.length})`
                : `Export PDF (${wb.pages.value.length})`
            }}
          </UiButton>
          <UiButton
            v-if="wb.selectedPages.value.length > 0"
            variant="outline"
            :disabled="wb.processing.value || wb.guardrails.isBlocked.value"
            @click="wb.handleExportMergedPdf(wb.selectedPages.value)"
          >
            Extract selected ({{ wb.selectedPages.value.length }})
          </UiButton>
          <UiButton
            v-if="wb.pages.value.length > 1"
            variant="outline"
            :disabled="wb.processing.value || wb.guardrails.isBlocked.value"
            @click="wb.handleExportSplitZip"
          >
            Split to ZIP
          </UiButton>
        </ActionExportBar>
      </div>

      <InspectorPanel
        v-model:mobile-open="wb.mobileInspectorOpen.value"
        title="PDF options"
        collapsible
      >
        <UiSwitch v-model="wb.stripMetadata.value" label="Strip metadata" />

        <InspectorDisclosure
          v-model="wb.showAdvanced.value"
          label="Advanced"
          summary="Flatten, select"
        >
          <UiSwitch
            v-model="wb.flattenAllPages.value"
            label="Flatten all pages"
            description="Rasterizes every page into an image-only PDF with zero selectable text."
          />

          <div class="space-y-1.5">
            <span class="block text-[11px] font-medium text-ink-secondary">Page selection</span>
            <div class="flex gap-1.5">
              <UiButton variant="outline" compact class="flex-1" @click="wb.selectAllPages(true)">
                Select all
              </UiButton>
              <UiButton variant="outline" compact class="flex-1" @click="wb.selectAllPages(false)">
                Deselect
              </UiButton>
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
            :disabled="wb.processing.value"
            @files="wb.handleFilesPicked"
          />
          <p class="mt-2.5 text-[11px] leading-relaxed text-ink-muted">
            Redacted pages are automatically rasterized on export so underlying text is destroyed.
          </p>
        </div>
      </InspectorPanel>
    </div>

    <UiToast :toast="wb.toast" />
  </section>

  <WindowDropVeil :visible="wb.isWindowDragOver.value" />
</template>
