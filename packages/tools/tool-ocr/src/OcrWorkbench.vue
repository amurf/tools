<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { shallowRef } from 'vue';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  HeavyAssetCue,
  InspectorDisclosure,
  InspectorPanel,
  ProcessingGuardrailStrip,
  SegmentedControl,
  SuiteButton,
  SuiteInput,
  SuiteSwitch,
  SuiteTextarea,
  SuiteToast,
  WindowDropVeil,
  WorkbenchHeader,
} from '@suite/ui';
import OcrCropCanvas from './OcrCropCanvas.vue';
import { useOcrWorkbench } from './useOcrWorkbench.ts';

const downloadAnchorRef = shallowRef<HTMLAnchorElement | null>(null);

const {
  tool,
  session,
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
  isWindowDragOver,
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
  toast,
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
  handleCopyError,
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
      description="English text only"
      formats="PNG · JPEG · WEBP · PDF · PASTE ⌘/Ctrl+V"
      accept="image/png,image/jpeg,image/webp,application/pdf"
      :disabled="processing"
      button-label="Choose image or PDF"
      @files="handleFilesPicked"
    />

    <div class="w-full">
      <HeavyAssetCue
        asset-label="English OCR engine & language data"
        :total-bytes="OCR_TOTAL_DISPLAY_BYTES"
        :state="heavyAssetState"
        :progress="heavyAssetProgress"
        :error-message="heavyAssetError"
        action-label="Download OCR engine"
        variant="outline"
        @download="handleDownloadAssetsAndRun"
        @cancel="handleCancelAssetDownload"
        @retry="handleRetryAssetsAndRun"
      />
    </div>

    <p v-if="errorMessage" role="alert" class="text-center text-xs text-danger">
      {{ errorMessage }}
    </p>
  </section>

  <!-- STAGE 2: Active OCR Workbench -->
  <section v-else class="flex w-full flex-1 flex-col gap-3.5 py-1">
    <WorkbenchHeader
      :title="tool.name"
      :meta="sourceSummary"
      :shortcuts="shortcutsList"
      :shortcuts-open="showShortcuts"
      @open-settings="mobileInspectorOpen = true"
      @update:shortcuts-open="showShortcuts = $event"
    >
      <template #actions>
        <div class="lg:hidden">
          <SegmentedControl
            :model-value="mobileTab"
            :options="mobileTabOptions"
            label="OCR panel view"
            compact
            @update:model-value="setMobileTab"
          />
        </div>
      </template>
    </WorkbenchHeader>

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

    <DiagnosticsBanner
      v-if="showDiagnostics"
      variant="error"
      :description="errorMessage || 'Local OCR failed to complete.'"
      :input="{
        toolId: 'ocr',
        errorCode: errorCode || 'PROCESSING_FAILED',
        message: 'Local OCR failed to complete.',
        fileMime: sourceMime || undefined,
        fileSizeBytes: sourceSize,
      }"
      @dismiss="
        showDiagnostics = false;
        errorMessage = '';
      "
    />

    <div
      v-else-if="errorMessage"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-strong bg-surface p-3 text-xs text-danger"
    >
      <span>{{ errorMessage }}</span>
      <SuiteButton variant="outline" compact @click="handleWipe">Choose another file</SuiteButton>
    </div>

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
              'flex min-h-64 flex-col rounded-lg border border-border bg-surface p-3.5',
              mobileTab === 'text' ? 'flex' : 'hidden lg:flex',
            ]"
          >
            <SuiteTextarea
              :model-value="extractedText"
              label="Extracted text"
              :rows="12"
              :monospace="editorFont === 'mono'"
              :disabled="processing"
              :spellcheck="false"
              :placeholder="
                heavyAssetState !== 'ready'
                  ? 'Download the English OCR engine above to extract text locally…'
                  : 'Run OCR to extract English text locally…'
              "
              @update:model-value="handleTextEdited"
            >
              <template #label-action>
                <span v-if="hasRunOcr" class="font-mono text-[11px] text-ink-muted tabular-nums">
                  {{ textStats.words.toLocaleString() }} words ·
                  {{ textStats.characters.toLocaleString() }} chars
                  <template v-if="averageConfidence !== null">
                    · {{ averageConfidence }}% conf
                  </template>
                </span>
              </template>
            </SuiteTextarea>
          </div>
        </div>

        <!-- Pinned Bottom Action / Export Bar -->
        <ActionExportBar
          :copy-text="extractedText"
          copy-label="Copy text"
          :download-url
          :download-name
          :download-label="`Download .${exportFormat}`"
          download-variant="outline"
          :share-file="downloadFile"
          clear-label="Reset"
          :disabled="processing"
          @copied="handleCopied"
          @copy-error="handleCopyError"
          @downloaded="handleDownloaded"
          @shared="session.markClean()"
          @clear="handleWipe"
        >
          <SuiteButton
            :variant="extractedText || heavyAssetState !== 'ready' ? 'outline' : 'primary'"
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

      <!-- Desktop 268px Inspector / Mobile Bottom Sheet -->
      <InspectorPanel
        title="OCR options"
        :mobile-open="mobileInspectorOpen"
        collapsible
        @update:mobile-open="mobileInspectorOpen = $event"
      >
        <SuiteInput
          v-if="sourceKind === 'pdf'"
          v-model="pageRangeInput"
          label="Pages to OCR"
          placeholder="All (e.g. 1-3, 5)"
          monospace
          :disabled="processing"
          :hint="pageSelectionError || `1–${Math.max(1, pdfTotalPages)} pages`"
        />

        <SuiteButton
          variant="outline"
          compact
          class="w-full"
          shortcut="R"
          :disabled="processing"
          @click="handleRotate90"
        >
          Rotate 90°
        </SuiteButton>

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

        <InspectorDisclosure v-model="showAdvanced" label="Advanced">
          <div class="space-y-1.5">
            <p class="text-[11px] font-medium text-ink-secondary">Export format</p>
            <SegmentedControl
              :model-value="exportFormat"
              :options="exportFormatOptions"
              label="Export format"
              @update:model-value="setExportFormat"
            />
          </div>

          <div class="space-y-1.5">
            <p class="text-[11px] font-medium text-ink-secondary">Text font</p>
            <SegmentedControl
              :model-value="editorFont"
              :options="editorFontOptions"
              label="Text font"
              @update:model-value="setEditorFont"
            />
          </div>
        </InspectorDisclosure>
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
