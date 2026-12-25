<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { shallowRef } from 'vue';
import { formatByteSize } from '@suite/core';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  ProcessingGuardrailStrip,
  SegmentedControl,
  ShortcutsPopover,
  StagePreviewFrame,
  SuiteButton,
  SuiteToast,
} from '@suite/ui';
import PdfToImageInspector from './PdfToImageInspector.vue';
import { usePdfToImageWorkbench } from './usePdfToImageWorkbench.ts';

const downloadAnchorRef = shallowRef<HTMLAnchorElement | null>(null);

const {
  tool,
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
  exportedUrl,
  exportedName,
  exportedFile,
  guardrailWarnings,
  guardrailAccepted,
  errorMessage,
  errorCode,
  showDiagnostics,
  toastMessage,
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
} = usePdfToImageWorkbench(downloadAnchorRef);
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
    <header class="flex items-start justify-between gap-3 sm:items-center">
      <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
        <h1 class="shrink-0 text-sm font-medium tracking-tight text-ink">
          {{ tool.name }}
        </h1>
        <span class="hidden h-3.5 w-px shrink-0 bg-border sm:inline-block" aria-hidden="true" />
        <p class="w-full truncate font-mono text-xs text-ink-secondary tabular-nums sm:w-auto">
          {{ pages.length }} {{ pages.length === 1 ? 'page' : 'pages' }} ·
          {{ formatByteSize(inputBytes) }} · {{ selectedPageNumbers.length }} selected
        </p>
      </div>

      <div class="flex shrink-0 items-center gap-1.5">
        <SegmentedControl
          :model-value="viewMode"
          :options="viewModeOptions"
          label="PDF view mode"
          compact
          @update:model-value="setViewMode"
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
      :active="processing"
      :status-label
      :progress="processingProgress"
      :warnings="guardrailWarnings"
      :override-accepted="guardrailAccepted"
      @cancel="handleCancel"
      @override="guardrailAccepted = true"
    />

    <div
      v-if="errorMessage"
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

    <div v-if="showDiagnostics">
      <DiagnosticsBanner
        variant="error"
        :input="{
          toolId: 'pdf-to-image',
          errorCode: errorCode || 'PDF_TO_IMAGE_FAILED',
          message: errorMessage,
          fileMime: 'application/pdf',
          fileSizeBytes: inputBytes,
        }"
        @dismiss="showDiagnostics = false"
      />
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
                class="suite-touch-target inline-flex items-center gap-1.5 font-mono text-ink tabular-nums cursor-pointer md:min-h-7"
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
        <div
          class="sticky bottom-0 z-20 -mx-4 border-t border-border-strong bg-surface px-4 py-3 md:static md:mx-0 md:rounded-lg md:border md:border-border md:p-2.5"
        >
          <ActionExportBar
            :download-url="exportedUrl"
            :download-name="exportedName"
            download-label="Download last export"
            download-variant="outline"
            :share-file="exportedFile"
            clear-label="Wipe"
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
          <a
            v-if="exportedUrl"
            ref="downloadAnchorRef"
            :href="exportedUrl"
            :download="exportedName"
            class="sr-only"
            tabindex="-1"
            aria-hidden="true"
          >
            Hidden image download
          </a>
        </div>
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

    <SuiteToast :message="toastMessage" tone="success" @dismiss="toastMessage = ''" />
  </section>
</template>
