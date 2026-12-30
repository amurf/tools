<script setup lang="ts">
import '@tools/ui/styles/workbench.css';
import {
  ActionExportBar,
  HeavyAssetCue,
  InspectorDisclosure,
  InspectorPanel,
  SegmentedControl,
  ToolFeedbackRegion,
  ToolIntakeStage,
  UiButton,
  UiInput,
  UiSwitch,
  UiTextarea,
  UiToast,
  WindowDropVeil,
  WorkbenchHeader,
} from '@tools/ui';
import OcrCropCanvas from './OcrCropCanvas.vue';
import {
  OCR_EDITOR_FONT_OPTIONS,
  OCR_EXPORT_FORMAT_OPTIONS,
  OCR_MOBILE_TAB_OPTIONS,
  OCR_SHORTCUTS,
  useOcrWorkbench,
} from './useOcrWorkbench.ts';

const wb = useOcrWorkbench();
const { source, processing, heavyAssets, guardrails } = wb;

const SWITCHES = [
  [wb.grayscaleContrast, 'Auto-contrast & grayscale', 'Boost dim receipt photos & shadows'],
  [wb.unwrapParagraphs, 'Unwrap paragraphs', 'Join wrapped lines (off preserves breaks)'],
] as const;
</script>

<template>
  <ToolIntakeStage
    v-if="!source"
    :title="wb.tool.name"
    description="Extract English text locally from screenshots, photos, and scanned PDFs."
    drop-title="Drop or paste an image or scanned PDF"
    drop-description="English text only"
    formats="PNG · JPEG · WEBP · PDF · PASTE ⌘/Ctrl+V"
    accept="image/png,image/jpeg,image/webp,application/pdf"
    button-label="Choose image or PDF"
    :processing
    :status-label="wb.statusLabel.value"
    :progress="wb.processingProgress.value"
    :error-message="wb.errorMessage.value"
    @files="wb.handleFilesPicked"
    @cancel="wb.handleCancel"
  >
    <template #after-dropzone>
      <div class="mt-4 w-full">
        <HeavyAssetCue
          asset-label="English OCR engine & language data"
          :total-bytes="wb.OCR_TOTAL_DISPLAY_BYTES"
          :state="heavyAssets.state.value"
          :progress="heavyAssets.progress.value"
          :error-message="heavyAssets.errorMessage.value"
          action-label="Download OCR engine"
          variant="outline"
          @download="wb.downloadAssetsAndRun()"
          @cancel="heavyAssets.cancel"
          @retry="wb.downloadAssetsAndRun(true)"
        />
      </div>
    </template>
  </ToolIntakeStage>

  <section v-else class="flex w-full flex-1 flex-col gap-3.5 py-1">
    <WorkbenchHeader
      v-model:shortcuts-open="wb.showShortcuts.value"
      :title="wb.tool.name"
      :meta="wb.sourceSummary.value"
      :shortcuts="OCR_SHORTCUTS"
      @open-settings="wb.mobileInspectorOpen.value = true"
    >
      <template #actions>
        <div class="lg:hidden">
          <SegmentedControl
            :model-value="wb.mobileTab.value"
            :options="OCR_MOBILE_TAB_OPTIONS"
            label="OCR panel view"
            compact
            @update:model-value="wb.mobileTab.value = $event === 'text' ? 'text' : 'source'"
          />
        </div>
      </template>
    </WorkbenchHeader>

    <HeavyAssetCue
      asset-label="English OCR engine & language data"
      :total-bytes="wb.OCR_TOTAL_DISPLAY_BYTES"
      :state="heavyAssets.state.value"
      :progress="heavyAssets.progress.value"
      :error-message="heavyAssets.errorMessage.value"
      action-label="Download OCR & extract"
      @download="wb.downloadAssetsAndRun()"
      @cancel="heavyAssets.cancel"
      @retry="wb.downloadAssetsAndRun(true)"
    />

    <ToolFeedbackRegion
      tool-id="ocr"
      :processing
      :status-label="wb.statusLabel.value"
      :progress="wb.processingProgress.value"
      :warnings="guardrails.warnings.value"
      :override-accepted="guardrails.overrideAccepted.value"
      :error-message="wb.errorMessage.value"
      :error-code="wb.errorCode.value || 'PROCESSING_FAILED'"
      :show-diagnostics="wb.showDiagnostics.value"
      fallback-error="Local OCR failed to complete."
      :file-mime="source.mime || undefined"
      :file-size-bytes="source.size"
      @cancel="wb.handleCancel"
      @override="wb.handleOverrideGuardrail"
      @dismiss-error="wb.clearError"
    >
      <template #error-actions>
        <UiButton variant="outline" compact @click="wb.handleWipe">Choose another file</UiButton>
      </template>
    </ToolFeedbackRegion>

    <div class="flex min-h-0 flex-1 flex-col gap-4 md:flex-row">
      <div class="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
        <div class="grid min-h-0 flex-1 gap-3 lg:grid-cols-2">
          <div
            :class="[
              'flex min-h-0 flex-col gap-2',
              wb.mobileTab.value === 'source' ? 'flex' : 'hidden lg:flex',
            ]"
          >
            <OcrCropCanvas
              :image-url="source.previewUrl"
              :rotation="wb.rotation.value"
              :crop-rect="wb.cropRect.value"
              :disabled="processing"
              @update:crop-rect="wb.cropRect.value = $event"
            />

            <div
              v-if="source.kind === 'pdf' && source.pdfTotalPages > 1"
              class="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 py-1.5 text-xs"
            >
              <UiButton
                variant="outline"
                compact
                :disabled="processing || source.pdfPreviewPage <= 1"
                @click="wb.loadPdfPagePreview(source.pdfPreviewPage - 1)"
              >
                Prev page
              </UiButton>
              <span class="font-mono text-ink-secondary tabular-nums">
                Preview page {{ source.pdfPreviewPage }} / {{ source.pdfTotalPages }}
              </span>
              <UiButton
                variant="outline"
                compact
                :disabled="processing || source.pdfPreviewPage >= source.pdfTotalPages"
                @click="wb.loadPdfPagePreview(source.pdfPreviewPage + 1)"
              >
                Next page
              </UiButton>
            </div>
          </div>

          <div
            :class="[
              'flex min-h-64 flex-col rounded-lg border border-border bg-surface p-3.5',
              wb.mobileTab.value === 'text' ? 'flex' : 'hidden lg:flex',
            ]"
          >
            <UiTextarea
              :model-value="wb.extractedText.value"
              label="Extracted text"
              :rows="12"
              :monospace="wb.editorFont.value === 'mono'"
              :disabled="processing"
              :spellcheck="false"
              :placeholder="
                heavyAssets.state.value !== 'ready'
                  ? 'Download the English OCR engine above to extract text locally…'
                  : 'Run OCR to extract English text locally…'
              "
              @update:model-value="wb.handleTextEdited"
            >
              <template #label-action>
                <span
                  v-if="wb.ocrPages.value !== null"
                  class="font-mono text-[11px] text-ink-muted tabular-nums"
                >
                  {{ wb.textStats.value.words.toLocaleString() }} words ·
                  {{ wb.textStats.value.characters.toLocaleString() }} chars
                  <template v-if="wb.averageConfidence.value !== null">
                    · {{ wb.averageConfidence.value }}% conf
                  </template>
                </span>
              </template>
            </UiTextarea>
          </div>
        </div>

        <ActionExportBar
          :copy-text="wb.extractedText.value"
          copy-label="Copy text"
          :download-url="wb.exportedUrl.value"
          :download-name="wb.exportedName.value"
          :download-label="`Download .${wb.exportFormat.value}`"
          download-variant="outline"
          :share-file="wb.exportedFile.value"
          clear-label="Reset"
          :disabled="processing"
          @copied="wb.handleCopied"
          @copy-error="wb.handleCopyError"
          @downloaded="wb.handleDownloaded"
          @shared="wb.session.markClean()"
          @clear="wb.handleWipe"
        >
          <UiButton
            :variant="
              wb.extractedText.value || heavyAssets.state.value !== 'ready' ? 'outline' : 'primary'
            "
            :disabled="
              processing ||
              heavyAssets.state.value === 'downloading' ||
              guardrails.isBlocked.value ||
              (source.kind === 'pdf' && !wb.pageSelection.value.ok)
            "
            @click="wb.runOcr"
          >
            {{ wb.ocrPages.value !== null ? 'Re-run OCR' : 'Extract text' }}
          </UiButton>
        </ActionExportBar>
      </div>

      <InspectorPanel
        title="OCR options"
        :mobile-open="wb.mobileInspectorOpen.value"
        collapsible
        @update:mobile-open="wb.mobileInspectorOpen.value = $event"
      >
        <UiInput
          v-if="source.kind === 'pdf'"
          v-model="wb.pageRangeInput.value"
          label="Pages to OCR"
          placeholder="All (e.g. 1-3, 5)"
          monospace
          :disabled="processing"
          :hint="wb.pageSelectionError.value || `1–${Math.max(1, source.pdfTotalPages)} pages`"
        />

        <UiButton
          variant="outline"
          compact
          class="w-full"
          shortcut="R"
          :disabled="processing"
          @click="wb.handleRotate90"
        >
          Rotate 90°
        </UiButton>

        <div class="space-y-2.5 border-t border-border pt-3">
          <UiSwitch
            v-for="[model, label, description] in SWITCHES"
            :key="label"
            v-model="model.value"
            :label
            :description
            :disabled="processing"
          />
        </div>

        <InspectorDisclosure v-model="wb.showAdvanced.value" label="Advanced">
          <div class="space-y-1.5">
            <p class="text-[11px] font-medium text-ink-secondary">Export format</p>
            <SegmentedControl
              :model-value="wb.exportFormat.value"
              :options="OCR_EXPORT_FORMAT_OPTIONS"
              label="Export format"
              @update:model-value="wb.exportFormat.value = $event === 'md' ? 'md' : 'txt'"
            />
          </div>

          <div class="space-y-1.5">
            <p class="text-[11px] font-medium text-ink-secondary">Text font</p>
            <SegmentedControl
              :model-value="wb.editorFont.value"
              :options="OCR_EDITOR_FONT_OPTIONS"
              label="Text font"
              @update:model-value="wb.editorFont.value = $event === 'sans' ? 'sans' : 'mono'"
            />
          </div>
        </InspectorDisclosure>
      </InspectorPanel>
    </div>

    <UiToast :toast="wb.toast" />
  </section>

  <WindowDropVeil :visible="wb.isWindowDragOver.value" />
</template>
