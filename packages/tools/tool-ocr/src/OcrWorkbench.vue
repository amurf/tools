<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { shallowRef } from 'vue';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  HeavyAssetCue,
  InspectorPanel,
  ProcessingGuardrailStrip,
  SegmentedControl,
  ShortcutsPopover,
  SuiteButton,
  SuiteInput,
  SuiteSwitch,
  SuiteToast,
} from '@suite/ui';
import OcrCropCanvas from './OcrCropCanvas.vue';
import { useOcrWorkbench } from './useOcrWorkbench.ts';

const downloadAnchorRef = shallowRef<HTMLAnchorElement | null>(null);

const {
  tool,
  session,
  advancedPanelId,
  OCR_TOTAL_DISPLAY_BYTES,
  shortcutsList,
  mobileTabOptions,
  exportFormatOptions,
  editorFontOptions,
  heavyAssetState,
  heavyAssetProgress,
  heavyAssetError,
  sourceKind,
  sourceSize,
  sourceMime,
  imagePreviewUrl,
  pdfTotalPages,
  pdfPreviewPage,
  pageRangeInput,
  rotation,
  cropRect,
  grayscaleContrast,
  unwrapParagraphs,
  exportFormat,
  editorFont,
  mobileTab,
  showAdvanced,
  mobileInspectorOpen,
  showShortcuts,
  extractedText,
  hasRunOcr,
  downloadUrl,
  downloadName,
  downloadFile,
  processing,
  processingProgress,
  statusLabel,
  guardrailWarnings,
  guardrailAccepted,
  errorMessage,
  errorCode,
  showDiagnostics,
  toastMessage,
  hasActiveFile,
  blockedByGuardrail,
  pageSelectionResult,
  pageSelectionError,
  textStats,
  averageConfidence,
  sourceSummary,
  setMobileTab,
  setExportFormat,
  setEditorFont,
  handleCancelAssetDownload,
  handleDownloadAssetsAndRun,
  handleRetryAssetsAndRun,
  runOcr,
  loadPdfPagePreview,
  handleFilesPicked,
  handleRotate90,
  handleOverrideGuardrail,
  handleCancel,
  handleTextEdited,
  handleCopied,
  handleDownloaded,
  handleWipe,
} = useOcrWorkbench(downloadAnchorRef);
</script>

<template>
  <!-- STAGE 1: Centered dropzone -->
  <section
    v-if="!hasActiveFile"
    class="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-4 py-8"
  >
    <header class="text-center">
      <h1 class="text-xl font-medium tracking-tight text-ink">
        {{ tool.name }}
      </h1>
      <p class="mt-1.5 text-sm leading-relaxed text-ink-secondary">
        Extract English text locally from screenshots, photos, and scanned PDFs.
      </p>
    </header>

    <div class="w-full">
      <HeavyAssetCue
        asset-label="English OCR engine & language data"
        :total-bytes="OCR_TOTAL_DISPLAY_BYTES"
        :state="heavyAssetState"
        :progress="heavyAssetProgress"
        :error-message="heavyAssetError"
        action-label="Download OCR engine"
        @download="handleDownloadAssetsAndRun"
        @cancel="handleCancelAssetDownload"
        @retry="handleRetryAssetsAndRun"
      />
    </div>

    <div v-if="processing" class="w-full">
      <ProcessingGuardrailStrip
        :active="processing"
        :status-label
        :progress="processingProgress"
        @cancel="handleCancel"
      />
    </div>

    <FileDropzone
      title="Drop or paste an image or scanned PDF"
      description="English text (v1) · Paste screenshot with ⌘/Ctrl+V"
      formats="PNG · JPEG · WebP · PDF"
      accept="image/png,image/jpeg,image/webp,application/pdf"
      enable-paste
      :disabled="processing"
      button-label="Choose image or PDF"
      @files="handleFilesPicked"
    />

    <p v-if="errorMessage" role="alert" class="text-center text-xs text-danger">
      {{ errorMessage }}
    </p>
  </section>

  <!-- STAGE 2: Active OCR Workbench -->
  <section v-else class="flex w-full flex-1 flex-col gap-3.5 py-1">
    <header class="flex items-start justify-between gap-3 sm:items-center">
      <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
        <h1 class="shrink-0 text-sm font-medium tracking-tight text-ink">
          {{ tool.name }}
        </h1>
        <span class="hidden h-3.5 w-px shrink-0 bg-border sm:inline-block" aria-hidden="true" />
        <p class="w-full truncate font-mono text-xs text-ink-secondary tabular-nums sm:w-auto">
          English text · {{ sourceSummary }}
          <template v-if="hasRunOcr">
            · {{ textStats.words.toLocaleString() }} words ·
            {{ textStats.characters.toLocaleString() }} chars
            <template v-if="averageConfidence !== null"> · {{ averageConfidence }}% conf </template>
          </template>
        </p>
      </div>

      <div class="flex shrink-0 items-center gap-2">
        <div class="lg:hidden">
          <SegmentedControl
            :model-value="mobileTab"
            :options="mobileTabOptions"
            label="OCR panel view"
            compact
            @update:model-value="setMobileTab"
          />
        </div>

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

    <HeavyAssetCue
      asset-label="English OCR engine & language data"
      :total-bytes="OCR_TOTAL_DISPLAY_BYTES"
      :state="heavyAssetState"
      :progress="heavyAssetProgress"
      :error-message="heavyAssetError"
      action-label="Download OCR & extract"
      @download="handleDownloadAssetsAndRun"
      @cancel="handleCancelAssetDownload"
      @retry="handleRetryAssetsAndRun"
    />

    <ProcessingGuardrailStrip
      :active="processing"
      :status-label
      :progress="processingProgress"
      :warnings="guardrailWarnings"
      :override-accepted="guardrailAccepted"
      @cancel="handleCancel"
      @override="handleOverrideGuardrail"
    />

    <div
      v-if="errorMessage"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-strong bg-surface p-3 text-xs text-danger"
    >
      <span>{{ errorMessage }}</span>
      <SuiteButton variant="outline" compact @click="handleWipe">Choose another file</SuiteButton>
    </div>

    <DiagnosticsBanner
      v-if="showDiagnostics"
      variant="error"
      :input="{
        toolId: 'ocr',
        errorCode: errorCode || 'PROCESSING_FAILED',
        message: 'Local OCR failed to complete.',
        fileMime: sourceMime || undefined,
        fileSizeBytes: sourceSize,
      }"
      @dismiss="showDiagnostics = false"
    />

    <div class="flex min-h-0 flex-1 flex-col gap-4 md:flex-row">
      <!-- Main Stage + Pinned Action Bar -->
      <div class="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
        <div class="grid min-h-0 flex-1 gap-3 lg:grid-cols-2">
          <!-- Source / Optional Region Crop Canvas -->
          <div
            :class="[
              'flex min-h-0 flex-col gap-2',
              mobileTab === 'source' ? 'flex' : 'hidden lg:flex',
            ]"
          >
            <OcrCropCanvas
              :image-url="imagePreviewUrl"
              :rotation
              :crop-rect
              :disabled="processing"
              @update:crop-rect="cropRect = $event"
            />

            <div
              v-if="sourceKind === 'pdf' && pdfTotalPages > 1"
              class="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 py-1.5 text-xs"
            >
              <SuiteButton
                variant="outline"
                compact
                :disabled="processing || pdfPreviewPage <= 1"
                @click="loadPdfPagePreview(pdfPreviewPage - 1)"
              >
                Prev page
              </SuiteButton>
              <span class="font-mono text-ink-secondary tabular-nums">
                Preview page {{ pdfPreviewPage }} / {{ pdfTotalPages }}
              </span>
              <SuiteButton
                variant="outline"
                compact
                :disabled="processing || pdfPreviewPage >= pdfTotalPages"
                @click="loadPdfPagePreview(pdfPreviewPage + 1)"
              >
                Next page
              </SuiteButton>
            </div>
          </div>

          <!-- Editable Extracted Text Output Pane -->
          <div
            :class="[
              'flex min-h-64 flex-col rounded-lg border border-border bg-surface',
              mobileTab === 'text' ? 'flex' : 'hidden lg:flex',
            ]"
          >
            <div
              class="flex items-center justify-between gap-2 border-b border-border px-3 py-2 text-xs text-ink-secondary"
            >
              <span>Extracted text (English)</span>
              <span v-if="hasRunOcr" class="font-mono text-[11px] text-ink-muted tabular-nums">
                {{ textStats.words.toLocaleString() }}w ·
                {{ textStats.characters.toLocaleString() }}c
                <template v-if="averageConfidence !== null"> · {{ averageConfidence }}% </template>
              </span>
            </div>

            <textarea
              aria-label="Extracted text"
              :value="extractedText"
              :disabled="processing"
              spellcheck="false"
              :class="[
                'min-h-60 w-full flex-1 resize-none rounded-b-lg bg-transparent p-3.5 text-xs leading-relaxed text-ink outline-none placeholder:text-ink-muted',
                editorFont === 'mono' ? 'font-mono' : 'font-sans',
              ]"
              :placeholder="
                heavyAssetState !== 'ready'
                  ? 'Download the English OCR engine above to extract text locally…'
                  : 'Run OCR to extract English text locally…'
              "
              @input="handleTextEdited"
            />
          </div>
        </div>

        <!-- Pinned Bottom Action / Export Bar -->
        <div
          class="sticky bottom-0 -mx-4 border-t border-border bg-surface px-4 py-2.5 md:static md:mx-0 md:rounded-lg md:border md:px-3.5"
        >
          <ActionExportBar
            :copy-text="extractedText"
            copy-label="Copy text"
            :share-file="downloadFile"
            clear-label="Wipe"
            :disabled="processing"
            @copied="handleCopied"
            @shared="session.markClean()"
            @clear="handleWipe"
          >
            <a
              v-if="downloadUrl && downloadName"
              :href="downloadUrl"
              :download="downloadName"
              :aria-disabled="processing ? 'true' : undefined"
              :tabindex="processing ? -1 : undefined"
              class="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md border border-border-strong bg-surface px-3.5 py-1.5 text-xs font-medium text-ink md:min-h-8"
              :class="processing ? 'cursor-not-allowed opacity-50' : 'hover:bg-surface-subtle'"
              @click="processing ? $event.preventDefault() : handleDownloaded()"
            >
              Download .{{ exportFormat }}
            </a>
          </ActionExportBar>
          <a
            v-if="downloadUrl && downloadName"
            ref="downloadAnchorRef"
            :href="downloadUrl"
            :download="downloadName"
            class="sr-only"
            tabindex="-1"
            aria-hidden="true"
          >
            Hidden text download
          </a>
        </div>
      </div>

      <!-- Desktop 268px Inspector / Mobile Bottom Sheet -->
      <InspectorPanel
        title="OCR options"
        :mobile-open="mobileInspectorOpen"
        collapsible
        @update:mobile-open="mobileInspectorOpen = $event"
      >
        <div class="space-y-4">
          <SuiteButton
            variant="primary"
            class="w-full"
            :disabled="
              processing ||
              heavyAssetState === 'downloading' ||
              blockedByGuardrail ||
              (sourceKind === 'pdf' && !pageSelectionResult.ok)
            "
            @click="runOcr"
          >
            {{ hasRunOcr ? 'Re-run OCR' : 'Extract text' }}
          </SuiteButton>

          <div
            class="flex items-center justify-between rounded-md border border-border bg-surface-subtle px-2.5 py-2 text-xs"
          >
            <span class="text-ink-secondary">Language</span>
            <span class="font-mono text-[11px] text-ink">English (v1)</span>
          </div>

          <SuiteInput
            v-if="sourceKind === 'pdf'"
            v-model="pageRangeInput"
            label="Pages to OCR"
            placeholder="All (e.g. 1-3, 5)"
            monospace
            :disabled="processing"
            :hint="pageSelectionError || `1–${Math.max(1, pdfTotalPages)} pages`"
          />

          <div class="flex gap-2">
            <SuiteButton
              variant="outline"
              compact
              class="flex-1"
              shortcut="R"
              :disabled="processing"
              @click="handleRotate90"
            >
              Rotate 90°
            </SuiteButton>
            <SuiteButton
              v-if="cropRect"
              variant="outline"
              compact
              :disabled="processing"
              @click="cropRect = null"
            >
              Clear crop
            </SuiteButton>
          </div>

          <div class="space-y-2.5 border-t border-border pt-3">
            <SuiteSwitch
              v-model="grayscaleContrast"
              label="Auto-contrast & grayscale"
              description="Boost dim receipt photos & shadows"
              :disabled="processing"
            />
            <SuiteSwitch
              v-model="unwrapParagraphs"
              label="Unwrap paragraphs"
              description="Join wrapped lines (off preserves breaks)"
              :disabled="processing"
            />
          </div>

          <div class="border-t border-border pt-3">
            <button
              type="button"
              :aria-expanded="showAdvanced"
              :aria-controls="advancedPanelId"
              class="suite-touch-target flex w-full cursor-pointer items-center justify-between text-left text-xs font-medium text-ink-secondary hover:text-ink"
              @click="showAdvanced = !showAdvanced"
            >
              <span>Advanced</span>
              <span class="font-mono text-ink-muted" aria-hidden="true">{{
                showAdvanced ? '▾' : '▸'
              }}</span>
            </button>

            <div v-if="showAdvanced" :id="advancedPanelId" class="mt-3 space-y-3">
              <div class="space-y-1.5">
                <p class="text-[11px] font-medium text-ink-secondary">Export format</p>
                <SegmentedControl
                  :model-value="exportFormat"
                  :options="exportFormatOptions"
                  label="Export format"
                  compact
                  @update:model-value="setExportFormat"
                />
              </div>

              <div class="space-y-1.5">
                <p class="text-[11px] font-medium text-ink-secondary">Text font</p>
                <SegmentedControl
                  :model-value="editorFont"
                  :options="editorFontOptions"
                  label="Text font"
                  compact
                  @update:model-value="setEditorFont"
                />
              </div>
            </div>
          </div>
        </div>
      </InspectorPanel>
    </div>

    <SuiteToast :message="toastMessage" tone="success" @dismiss="toastMessage = ''" />
  </section>
</template>
