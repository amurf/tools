<script setup lang="ts">
import '@tools/ui/styles/workbench.css';
import {
  ActionExportBar,
  InspectorDisclosure,
  InspectorPanel,
  PdfOverlayCanvas,
  SegmentedControl,
  ToolFeedbackRegion,
  ToolIntakeStage,
  UiButton,
  UiSwitch,
  UiToast,
  WindowDropVeil,
  WorkbenchHeader,
} from '@tools/ui';
import SignatureCreatorPanel from './SignatureCreatorPanel.vue';
import { SIGN_FLATTEN_OPTIONS, SIGN_SHORTCUTS, useSignWorkbench } from './useSignWorkbench.ts';

const wb = useSignWorkbench();
</script>

<template>
  <ToolIntakeStage
    v-if="!wb.doc.value"
    :workbench="wb"
    description="Draw, type, or upload ink signatures and date stamps onto PDFs locally."
    drop-title="Drop a PDF to sign"
    formats="PDF"
    accept="application/pdf,.pdf"
    button-label="Choose PDF"
    file-mime="application/pdf"
    @files="wb.handlePdfFiles"
    @cancel="wb.cancelProcessing"
  />

  <section v-else class="flex min-h-0 flex-1 flex-col gap-3 py-1">
    <WorkbenchHeader :workbench="wb" :meta="wb.headerMeta.value" :shortcuts="SIGN_SHORTCUTS">
      <template #actions>
        <UiButton
          variant="ghost"
          compact
          shortcut="⌘Z"
          :disabled="!wb.editor.canUndo.value || wb.processing.value"
          @click="wb.editor.undo"
        >
          Undo
        </UiButton>
        <UiButton
          variant="ghost"
          compact
          shortcut="⇧⌘Z"
          :disabled="!wb.editor.canRedo.value || wb.processing.value"
          @click="wb.editor.redo"
        >
          Redo
        </UiButton>
      </template>
    </WorkbenchHeader>

    <div
      v-if="wb.doc.value.signatureCount > 0"
      role="alert"
      class="rounded-lg border border-warning/40 bg-warning/10 px-3.5 py-2.5 text-xs text-warning"
    >
      This PDF contains an existing digital certificate signature — saving a visual signature will
      invalidate it.
    </div>

    <ToolFeedbackRegion
      :workbench="wb"
      file-mime="application/pdf"
      :file-size-bytes="wb.doc.value.size"
      @cancel="wb.cancelProcessing"
    >
      <template #error-actions>
        <UiButton variant="ghost" compact @click="wb.showDiagnostics.value = true">
          Debug info
        </UiButton>
      </template>
    </ToolFeedbackRegion>

    <div class="flex min-h-0 flex-1 flex-col gap-4 md:flex-row md:items-start">
      <div class="flex min-w-0 flex-1 flex-col gap-3">
        <div
          v-if="wb.doc.value.pageCount > 1 || wb.editor.selectedItem.value"
          class="flex flex-wrap items-center justify-between gap-2"
        >
          <div v-if="wb.doc.value.pageCount > 1" class="flex items-center gap-1.5">
            <UiButton
              variant="outline"
              compact
              :disabled="!wb.editor.canGoPrev.value"
              @click="wb.editor.goToPage(wb.editor.currentPageIndex.value - 1)"
            >
              Prev page
            </UiButton>
            <span class="px-1.5 font-mono text-xs tabular-nums text-ink-secondary">
              Page {{ wb.editor.currentPageNumber.value }} of {{ wb.doc.value.pageCount }}
            </span>
            <UiButton
              variant="outline"
              compact
              :disabled="!wb.editor.canGoNext.value"
              @click="wb.editor.goToPage(wb.editor.currentPageIndex.value + 1)"
            >
              Next page
            </UiButton>
          </div>

          <UiButton
            v-if="wb.editor.selectedItem.value"
            variant="destructive"
            compact
            class="ml-auto"
            @click="wb.editor.deleteSelected"
          >
            Remove selected
          </UiButton>
        </div>

        <PdfOverlayCanvas
          :editor="wb.editor"
          :aria-label="wb.canvasAriaLabel.value"
          :redraw-deps="wb.stampImageCount.value"
          :draw="wb.drawSignCanvas"
        />

        <ActionExportBar
          :share-file="wb.exportedFile.value"
          clear-label="Reset"
          :disabled="wb.processing.value"
          @clear="wb.wipeAllState"
        >
          <UiButton
            variant="primary"
            shortcut="⌘S"
            :disabled="wb.processing.value || wb.guardrails.isBlocked.value"
            @click="wb.exportSignedPdf"
          >
            {{ wb.exportButtonLabel.value }}
          </UiButton>
          <span
            v-if="wb.signedPageCount.value > 0"
            class="font-mono text-xs tabular-nums text-ink-muted"
          >
            {{ wb.signedPageCount.value }} signed page{{
              wb.signedPageCount.value === 1 ? '' : 's'
            }}
          </span>
        </ActionExportBar>
      </div>

      <InspectorPanel
        title="Sign & export"
        collapsible
        :mobile-open="wb.mobileInspectorOpen.value"
        @update:mobile-open="wb.mobileInspectorOpen.value = $event"
      >
        <SignatureCreatorPanel :wb />

        <div class="space-y-1.5">
          <p class="text-[11px] font-medium text-ink-secondary">Flatten pages</p>
          <SegmentedControl
            :model-value="wb.flattenMode.value"
            :options="SIGN_FLATTEN_OPTIONS"
            label="Flatten pages mode"
            @update:model-value="wb.setFlattenMode"
          />
          <p class="text-[11px] leading-relaxed text-ink-muted">{{ wb.flattenHint.value }}</p>
        </div>

        <InspectorDisclosure
          v-model="wb.showAdvanced.value"
          label="Advanced"
          :summary="wb.stripMetadata.value ? 'Metadata stripped' : 'Keep metadata'"
        >
          <UiSwitch
            v-model="wb.stripMetadata.value"
            label="Strip PDF metadata"
            description="Remove document metadata on export."
          />
        </InspectorDisclosure>
      </InspectorPanel>
    </div>

    <UiToast :toast="wb.toast" />
  </section>

  <WindowDropVeil :visible="wb.isWindowDragOver.value" />
</template>
