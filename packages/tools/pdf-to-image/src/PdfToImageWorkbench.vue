<script setup lang="ts">
import '@tools/ui/styles/workbench.css';
import { formatByteSize } from '@tools/core';
import {
  ActionExportBar,
  SegmentedControl,
  StagePreviewFrame,
  ToolFeedbackRegion,
  ToolIntakeStage,
  UiButton,
  UiToast,
  WindowDropVeil,
  WorkbenchHeader,
} from '@tools/ui';
import PdfToImageInspector from './PdfToImageInspector.vue';
import { usePdfToImageWorkbench } from './usePdfToImageWorkbench.ts';

const wb = usePdfToImageWorkbench();
</script>

<template>
  <ToolIntakeStage
    v-if="wb.pages.value.length === 0"
    :title="wb.tool.name"
    description="Render PDF pages to high-DPI PNG, JPEG, or WebP images locally."
    drop-title="Drop a PDF to convert to images"
    formats="PDF"
    accept=".pdf,application/pdf"
    button-label="Choose PDF"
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
        {{ formatByteSize(wb.inputBytes.value) }} ·
        {{ wb.selectedPageNumbers.value.length }} selected
      </template>

      <template #actions>
        <SegmentedControl
          :model-value="wb.viewMode.value"
          :options="wb.viewModeOptions"
          label="PDF view mode"
          compact
          @update:model-value="wb.setViewMode"
        />
      </template>
    </WorkbenchHeader>

    <ToolFeedbackRegion
      tool-id="pdf-to-image"
      :processing="wb.processing.value"
      :status-label="wb.statusLabel.value"
      :progress="wb.processingProgress.value"
      :warnings="wb.guardrails.warnings.value"
      :override-accepted="wb.guardrails.overrideAccepted.value"
      :error-message="wb.errorMessage.value"
      :error-code="wb.errorCode.value || 'PDF_TO_IMAGE_FAILED'"
      :show-diagnostics="wb.showDiagnostics.value"
      fallback-error="PDF to Image conversion failed."
      file-mime="application/pdf"
      :file-size-bytes="wb.inputBytes.value"
      @cancel="wb.handleCancel"
      @override="wb.guardrails.acceptOverride"
      @dismiss-error="wb.clearError"
    >
      <template #error-actions>
        <template v-if="wb.errorCode.value === 'WEBP_OFFLINE_UNAVAILABLE'">
          <UiButton variant="outline" compact @click="wb.switchFormatFromOfflineFallback('png')">
            Switch to PNG
          </UiButton>
          <UiButton variant="outline" compact @click="wb.switchFormatFromOfflineFallback('jpeg')">
            Switch to JPEG
          </UiButton>
        </template>
        <UiButton v-else variant="outline" compact @click="wb.handleRetryFailedAction">
          Retry
        </UiButton>
      </template>
    </ToolFeedbackRegion>

    <div class="flex flex-1 flex-col gap-4 md:flex-row">
      <div class="flex min-w-0 flex-1 flex-col gap-3">
        <div
          v-if="wb.viewMode.value === 'preview' && wb.activePage.value"
          class="flex flex-1 flex-col gap-2.5"
        >
          <div
            class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-xs"
          >
            <div class="flex items-center gap-2 font-mono tabular-nums">
              <span class="font-medium text-ink">
                Page {{ wb.activePage.value.pageNumber }} of {{ wb.pages.value.length }}
              </span>
              <span v-if="wb.activeDimensions.value" class="text-ink-muted">
                {{ wb.activeDimensions.value.width }} × {{ wb.activeDimensions.value.height }} px
              </span>
            </div>
            <div class="flex flex-wrap items-center gap-1.5">
              <UiButton
                variant="outline"
                compact
                :disabled="wb.activePageNumber.value <= 1"
                @click="wb.stepPage(-1)"
              >
                Prev
              </UiButton>
              <UiButton
                variant="outline"
                compact
                :disabled="wb.activePageNumber.value >= wb.pages.value.length"
                @click="wb.stepPage(1)"
              >
                Next
              </UiButton>
              <UiButton
                :variant="wb.activePage.value.selected ? 'primary' : 'outline'"
                compact
                @click="wb.togglePageSelected(wb.activePage.value.pageNumber)"
              >
                {{ wb.activePage.value.selected ? 'Selected' : 'Select page' }}
              </UiButton>
            </div>
          </div>

          <StagePreviewFrame
            :original-label="`Page ${wb.activePage.value.pageNumber}`"
            :processed-label="wb.previewMetaLabel.value"
            :processed-url="wb.previewUrl.value"
            :alt="`Preview of page ${wb.activePage.value.pageNumber}`"
            :compare-enabled="false"
          >
            <p class="font-mono text-xs text-ink-secondary">
              {{ wb.previewLoading.value ? 'Rendering page preview…' : 'No preview available' }}
            </p>
          </StagePreviewFrame>
        </div>

        <ul
          v-else
          aria-label="PDF pages"
          class="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
        >
          <li
            v-for="page in wb.pages.value"
            :key="page.pageNumber"
            class="group flex flex-col rounded-lg border bg-surface p-2 transition-colors"
            :class="
              page.selected
                ? 'border-accent'
                : 'border-border hover:border-border-strong opacity-80'
            "
          >
            <div class="mb-1.5 flex items-center justify-between gap-1 text-xs">
              <label
                class="ui-touch-target inline-flex items-center gap-1.5 font-mono text-ink tabular-nums cursor-pointer md:min-h-7 md:min-w-0"
              >
                <input
                  type="checkbox"
                  :checked="page.selected"
                  :aria-label="`Select page ${page.pageNumber}`"
                  class="h-4 w-4 accent-accent cursor-pointer"
                  @change="wb.togglePageSelected(page.pageNumber)"
                />
                <span>{{ page.pageNumber }}</span>
              </label>
              <span class="truncate font-mono text-[11px] text-ink-muted tabular-nums">
                {{ wb.getPageDimensions(page).width }}×{{ wb.getPageDimensions(page).height }}
              </span>
            </div>

            <button
              type="button"
              :aria-pressed="page.selected"
              :aria-label="`Toggle selection for page ${page.pageNumber}`"
              class="ui-checker-backdrop flex aspect-[3/4] w-full items-center justify-center overflow-hidden rounded border border-border p-1 cursor-pointer"
              @click="wb.togglePageSelected(page.pageNumber)"
            >
              <img
                v-if="page.thumbnailUrl"
                :src="page.thumbnailUrl"
                :alt="`Thumbnail of page ${page.pageNumber}`"
                class="max-h-full max-w-full object-contain"
              />
              <span v-else class="font-mono text-xs text-ink-muted">Rendering…</span>
            </button>

            <div
              class="mt-2 flex items-center justify-end transition-opacity"
              :class="
                page.pageNumber === wb.activePageNumber.value
                  ? 'opacity-100'
                  : 'opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100'
              "
            >
              <button
                type="button"
                :aria-label="`Preview page ${page.pageNumber}`"
                class="inline-flex min-h-11 items-center justify-center rounded border border-border px-2.5 text-xs text-ink-secondary hover:bg-surface-subtle hover:text-ink cursor-pointer md:min-h-7"
                @click="wb.openPreviewForPage(page.pageNumber)"
              >
                Preview
              </button>
            </div>
          </li>
        </ul>

        <ActionExportBar
          :share-file="wb.exportedFile.value"
          clear-label="Reset"
          :disabled="wb.processing.value"
          @clear="wb.handleWipe"
        >
          <UiButton
            variant="primary"
            :disabled="
              wb.processing.value ||
              wb.guardrails.isBlocked.value ||
              wb.selectedPageNumbers.value.length === 0
            "
            shortcut="⌘S"
            @click="wb.handleExport"
          >
            {{ wb.exportButtonLabel.value }}
          </UiButton>
        </ActionExportBar>
      </div>

      <PdfToImageInspector
        v-model:mobile-open="wb.mobileInspectorOpen.value"
        v-model:format="wb.format.value"
        v-model:dpi="wb.dpi.value"
        v-model:quality="wb.quality.value"
        v-model:transparent-background="wb.transparentBackground.value"
        v-model:range-text="wb.rangeText.value"
        :range-error="wb.rangeError.value"
        :active-page-number="wb.activePageNumber.value"
        :active-dimensions="wb.activeDimensions.value"
        :selected-count="wb.selectedPageNumbers.value.length"
        :total-pages="wb.pages.value.length"
        :disabled="wb.processing.value"
        @apply-range="wb.handleApplyRange"
        @select-all="wb.selectAllPages"
        @clear-selection="wb.clearPageSelection"
        @replace-file="wb.handleFilesPicked"
      />
    </div>

    <UiToast :toast="wb.toast" />
  </section>

  <WindowDropVeil :visible="wb.isWindowDragOver.value" />
</template>
