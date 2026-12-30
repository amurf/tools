<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { formatByteSize } from '@suite/core';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  ProcessingGuardrailStrip,
  SegmentedControl,
  StagePreviewFrame,
  SuiteButton,
  SuiteToast,
  WindowDropVeil,
  WorkbenchHeader,
} from '@suite/ui';
import PdfToImageInspector from './PdfToImageInspector.vue';
import { usePdfToImageWorkbench } from './usePdfToImageWorkbench.ts';

const {
  tool,
  isWindowDragOver,
  shortcutsList,
  viewModeOptions,
  inputBytes,
  pages,
  activePageNumber,
  viewMode,
  format,
  dpi,
  quality,
  transparentBackground,
  rangeText,
  rangeError,
  previewUrl,
  previewLoading,
  mobileInspectorOpen,
  showShortcuts,
  processing,
  processingProgress,
  statusLabel,
  exportedFile,
  guardrailWarnings,
  guardrailAccepted,
  acceptGuardrailOverride,
  errorMessage,
  errorCode,
  showDiagnostics,
  toast,
  selectedPageNumbers,
  activePage,
  activeDimensions,
  blockedByGuardrail,
  exportButtonLabel,
  previewMetaLabel,
  getPageDimensions,
  handleFilesPicked,
  togglePageSelected,
  selectAllPages,
  clearPageSelection,
  handleApplyRange,
  setViewMode,
  openPreviewForPage,
  switchFormatFromOfflineFallback,
  handleExport,
  handleCancel,
  handleRetryFailedAction,
  handleWipe,
} = usePdfToImageWorkbench();
</script>

<template>
  <!-- STAGE 1: Centered PDF Intake -->
  <section
    v-if="pages.length === 0"
    class="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center py-8"
  >
    <header class="mb-6 text-center">
      <h1 class="text-xl font-medium tracking-tight text-ink">
        {{ tool.name }}
      </h1>
      <p class="mt-1.5 text-sm leading-relaxed text-ink-secondary">
        Render PDF pages to high-DPI PNG, JPEG, or WebP images locally.
      </p>
    </header>

    <FileDropzone
      title="Drop a PDF to convert to images"
      formats="PDF"
      accept=".pdf,application/pdf"
      button-label="Choose PDF"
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

    <div
      v-if="errorMessage"
      role="alert"
      class="mt-4 w-full rounded-md border border-danger bg-surface-subtle px-3.5 py-2.5 text-xs text-ink"
    >
      <p class="font-medium text-danger">{{ errorMessage }}</p>
    </div>
  </section>

  <!-- STAGE 2: Page Selection Grid / Single-Page Preview + Output Inspector -->
  <section v-else class="flex w-full flex-1 flex-col gap-3.5 py-1">
    <WorkbenchHeader
      v-model:shortcuts-open="showShortcuts"
      :title="tool.name"
      :shortcuts="shortcutsList"
      @open-settings="mobileInspectorOpen = true"
    >
      <template #meta>
        {{ pages.length }} {{ pages.length === 1 ? 'page' : 'pages' }} ·
        {{ formatByteSize(inputBytes) }} · {{ selectedPageNumbers.length }} selected
      </template>

      <template #actions>
        <SegmentedControl
          :model-value="viewMode"
          :options="viewModeOptions"
          label="PDF view mode"
          compact
          @update:model-value="setViewMode"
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
      :description="errorMessage || 'PDF to Image conversion failed.'"
      :input="{
        toolId: 'pdf-to-image',
        errorCode: errorCode || 'PDF_TO_IMAGE_FAILED',
        message: errorMessage,
        fileMime: 'application/pdf',
        fileSizeBytes: inputBytes,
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
      <div class="flex flex-wrap items-center gap-1.5">
        <template v-if="errorCode === 'WEBP_OFFLINE_UNAVAILABLE'">
          <SuiteButton variant="outline" compact @click="switchFormatFromOfflineFallback('png')">
            Switch to PNG
          </SuiteButton>
          <SuiteButton variant="outline" compact @click="switchFormatFromOfflineFallback('jpeg')">
            Switch to JPEG
          </SuiteButton>
        </template>
        <SuiteButton v-else variant="outline" compact @click="handleRetryFailedAction">
          Retry
        </SuiteButton>
      </div>
    </div>

    <div class="flex flex-1 flex-col gap-4 md:flex-row">
      <!-- Main Stage: Thumbnail Grid OR Single-Page Zoomable Preview -->
      <div class="flex min-w-0 flex-1 flex-col gap-3">
        <!-- SINGLE-PAGE ZOOMABLE PREVIEW -->
        <div v-if="viewMode === 'preview' && activePage" class="flex flex-1 flex-col gap-2.5">
          <div
            class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-xs"
          >
            <div class="flex items-center gap-2 font-mono tabular-nums">
              <span class="font-medium text-ink">
                Page {{ activePage.pageNumber }} of {{ pages.length }}
              </span>
              <span v-if="activeDimensions" class="text-ink-muted">
                {{ activeDimensions.width }} × {{ activeDimensions.height }} px
              </span>
            </div>
            <div class="flex flex-wrap items-center gap-1.5">
              <SuiteButton
                variant="outline"
                compact
                :disabled="activePageNumber <= 1"
                @click="activePageNumber = Math.max(1, activePageNumber - 1)"
              >
                Prev
              </SuiteButton>
              <SuiteButton
                variant="outline"
                compact
                :disabled="activePageNumber >= pages.length"
                @click="activePageNumber = Math.min(pages.length, activePageNumber + 1)"
              >
                Next
              </SuiteButton>
              <SuiteButton
                :variant="activePage.selected ? 'primary' : 'outline'"
                compact
                @click="togglePageSelected(activePage.pageNumber)"
              >
                {{ activePage.selected ? 'Selected' : 'Select page' }}
              </SuiteButton>
            </div>
          </div>

          <StagePreviewFrame
            :original-label="`Page ${activePage.pageNumber}`"
            :processed-label="previewMetaLabel"
            :processed-url="previewUrl"
            :alt="`Preview of page ${activePage.pageNumber}`"
            :compare-enabled="false"
          >
            <p class="font-mono text-xs text-ink-secondary">
              {{ previewLoading ? 'Rendering page preview…' : 'No preview available' }}
            </p>
          </StagePreviewFrame>
        </div>

        <!-- LAZY THUMBNAIL GRID -->
        <ul
          v-else
          aria-label="PDF pages"
          class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"
        >
          <li
            v-for="page in pages"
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
                class="suite-touch-target inline-flex items-center gap-1.5 font-mono text-ink tabular-nums cursor-pointer md:min-h-7 md:min-w-0"
              >
                <input
                  type="checkbox"
                  :checked="page.selected"
                  :aria-label="`Select page ${page.pageNumber}`"
                  class="h-4 w-4 accent-accent cursor-pointer"
                  @change="togglePageSelected(page.pageNumber)"
                />
                <span>{{ page.pageNumber }}</span>
              </label>
              <span class="truncate font-mono text-[11px] text-ink-muted tabular-nums">
                {{ getPageDimensions(page).width }}×{{ getPageDimensions(page).height }}
              </span>
            </div>

            <button
              type="button"
              :aria-pressed="page.selected"
              :aria-label="`Toggle selection for page ${page.pageNumber}`"
              class="suite-checker-backdrop flex aspect-[3/4] w-full items-center justify-center overflow-hidden rounded border border-border p-1 cursor-pointer"
              @click="togglePageSelected(page.pageNumber)"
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
                page.pageNumber === activePageNumber
                  ? 'opacity-100'
                  : 'opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100'
              "
            >
              <button
                type="button"
                :aria-label="`Preview page ${page.pageNumber}`"
                class="inline-flex min-h-11 items-center justify-center rounded border border-border px-2.5 text-xs text-ink-secondary hover:bg-surface-subtle hover:text-ink cursor-pointer md:min-h-7"
                @click="openPreviewForPage(page.pageNumber)"
              >
                Preview
              </button>
            </div>
          </li>
        </ul>

        <!-- Pinned mobile bottom bar / crisp desktop action bar -->
        <ActionExportBar
          :share-file="exportedFile"
          clear-label="Reset"
          :disabled="processing"
          @clear="handleWipe"
        >
          <SuiteButton
            variant="primary"
            :disabled="processing || blockedByGuardrail || selectedPageNumbers.length === 0"
            shortcut="⌘S"
            @click="handleExport"
          >
            {{ exportButtonLabel }}
          </SuiteButton>
        </ActionExportBar>
      </div>

      <!-- Desktop 268px Inspector / Mobile Bottom Sheet -->
      <PdfToImageInspector
        v-model:mobile-open="mobileInspectorOpen"
        v-model:format="format"
        v-model:dpi="dpi"
        v-model:quality="quality"
        v-model:transparent-background="transparentBackground"
        v-model:range-text="rangeText"
        :range-error
        :active-page-number
        :active-dimensions
        :selected-count="selectedPageNumbers.length"
        :total-pages="pages.length"
        :disabled="processing"
        @apply-range="handleApplyRange"
        @select-all="selectAllPages"
        @clear-selection="clearPageSelection"
        @replace-file="handleFilesPicked"
      />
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
