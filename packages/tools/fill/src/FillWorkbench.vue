<script setup lang="ts">
import '@tools/ui/styles/workbench.css';
import {
  ActionExportBar,
  DiagnosticsBanner,
  InspectorPanel,
  PdfOverlayCanvas,
  SegmentedControl,
  ToolFeedbackRegion,
  ToolIntakeStage,
  UiButton,
  UiToast,
  WindowDropVeil,
  WorkbenchHeader,
} from '@tools/ui';
import FillInspectorControls from './FillInspectorControls.vue';
import { FILL_OVERLAY_BOUNDS } from './fill-state.ts';
import {
  FILL_SHORTCUTS,
  FILL_TOOLBAR_GROUP_OPTIONS,
  useFillWorkbench,
} from './useFillWorkbench.ts';

const wb = useFillWorkbench();

const MARK_BUTTONS = [
  { mode: 'check', glyph: '✓', sr: ' Checkmark', shortcut: 'X' },
  { mode: 'cross', glyph: '✗', sr: ' Cross' },
  { mode: 'bullet', glyph: '•', sr: ' Bullet' },
  { mode: 'date', glyph: 'Date', sr: '' },
] as const;
</script>

<template>
  <ToolIntakeStage
    v-if="!wb.doc.value"
    :title="wb.tool.name"
    description="Fill interactive PDF forms, stamp text, checkmarks, dates, and ink signatures onto any PDF locally."
    drop-title="Drop a PDF form to fill"
    drop-description="Works with fillable PDFs and flat scanned forms."
    formats="PDF"
    accept="application/pdf,.pdf"
    button-label="Choose PDF"
    :processing="wb.processing.value"
    :status-label="wb.statusLabel.value"
    :progress="wb.processingProgress.value"
    :error-message="wb.showDiagnostics.value ? '' : wb.errorMessage.value"
    @files="wb.handlePdfFiles"
    @cancel="wb.cancelActiveOperation"
  >
    <template #after-dropzone>
      <DiagnosticsBanner
        v-if="wb.showDiagnostics.value && wb.errorMessage.value"
        :description="wb.errorMessage.value"
        :input="{ toolId: 'fill', errorCode: wb.errorCode.value, fileMime: 'application/pdf' }"
        variant="error"
        class="mt-4 w-full"
        @dismiss="wb.clearError"
      />
    </template>
  </ToolIntakeStage>

  <section v-else class="flex min-h-0 flex-1 flex-col gap-3 py-2 sm:py-3">
    <WorkbenchHeader
      :title="wb.tool.name"
      :meta="wb.headerMeta.value"
      :shortcuts="FILL_SHORTCUTS"
      :shortcuts-open="wb.showShortcuts.value"
      @open-settings="wb.mobileInspectorOpen.value = true"
      @update:shortcuts-open="wb.showShortcuts.value = $event"
    >
      <template #actions>
        <UiButton
          variant="ghost"
          compact
          shortcut="⌘Z"
          :disabled="!wb.history.canUndo.value || wb.processing.value"
          @click="wb.undo"
        >
          Undo
        </UiButton>
        <UiButton
          variant="ghost"
          compact
          shortcut="⇧⌘Z"
          :disabled="!wb.history.canRedo.value || wb.processing.value"
          @click="wb.redo"
        >
          Redo
        </UiButton>
      </template>
    </WorkbenchHeader>

    <ToolFeedbackRegion
      tool-id="fill"
      :processing="wb.processing.value"
      :status-label="wb.statusLabel.value"
      :progress="wb.processingProgress.value"
      :warnings="wb.guardrails.warnings.value"
      :override-accepted="wb.guardrails.overrideAccepted.value"
      :error-message="wb.errorMessage.value"
      :error-code="wb.errorCode.value"
      :show-diagnostics="wb.showDiagnostics.value"
      file-mime="application/pdf"
      :file-size-bytes="wb.doc.value.size"
      @cancel="wb.cancelActiveOperation"
      @override="wb.guardrails.acceptOverride"
      @dismiss-error="wb.clearError"
    />

    <p
      v-if="wb.doc.value.signatures.signatureCount > 0"
      role="status"
      class="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning tabular-nums"
    >
      Existing digital signature detected ({{ wb.doc.value.signatures.signatureCount }}). Modifying
      and saving this PDF will invalidate the original cryptographic certificate signature.
    </p>

    <p
      v-if="wb.doc.value.hasXfa"
      role="status"
      class="rounded-lg border border-border-strong bg-surface-subtle px-3 py-2 text-xs text-ink-secondary"
    >
      {{
        wb.doc.value.isXfaOnly
          ? 'Dynamic XFA-only form detected. XFA scripting is unsupported, but flat text, checkmarks, dates, and signatures still work anywhere on this PDF.'
          : 'Dynamic XFA extensions detected. Standard form fields and flat text/signature overlays remain available locally.'
      }}
    </p>

    <div class="flex min-h-0 flex-1 flex-col gap-4 md:flex-row md:items-start">
      <div class="flex min-w-0 flex-1 flex-col gap-3">
        <div
          role="toolbar"
          aria-label="Placement tools"
          class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface px-2.5 py-2"
        >
          <div class="flex flex-wrap items-center gap-2">
            <SegmentedControl
              :model-value="wb.activeToolbarGroup.value"
              :options="FILL_TOOLBAR_GROUP_OPTIONS"
              label="Placement tool mode"
              compact
              @update:model-value="wb.setToolMode"
            />
            <div
              v-if="wb.activeToolbarGroup.value === 'mark'"
              role="group"
              aria-label="Mark type"
              class="flex flex-wrap items-center gap-1"
            >
              <UiButton
                v-for="item in MARK_BUTTONS"
                :key="item.mode"
                :variant="wb.toolMode.value === item.mode ? 'primary' : 'ghost'"
                compact
                :shortcut="'shortcut' in item ? item.shortcut : ''"
                :aria-pressed="wb.toolMode.value === item.mode"
                @click="wb.setToolMode(item.mode)"
              >
                {{ item.glyph }}<span v-if="item.sr" class="sr-only">{{ item.sr }}</span>
              </UiButton>
            </div>
          </div>

          <div v-if="wb.doc.value.pageCount > 1" class="flex items-center gap-1.5">
            <UiButton
              variant="outline"
              compact
              :disabled="wb.currentPageIndex.value <= 0 || wb.preview.pageLoading.value"
              @click="wb.goToPage(wb.currentPageIndex.value - 1)"
            >
              Prev
            </UiButton>
            <span class="px-1.5 font-mono text-xs text-ink-secondary tabular-nums">
              {{ wb.currentPageIndex.value + 1 }} / {{ wb.doc.value.pageCount }}
            </span>
            <UiButton
              variant="outline"
              compact
              :disabled="
                wb.currentPageIndex.value >= wb.doc.value.pageCount - 1 ||
                wb.preview.pageLoading.value
              "
              @click="wb.goToPage(wb.currentPageIndex.value + 1)"
            >
              Next
            </UiButton>
          </div>
        </div>

        <PdfOverlayCanvas
          :page-image="wb.preview.pageImage.value"
          :aria-label="wb.canvasAriaLabel.value"
          :loading="wb.preview.pageLoading.value"
          :render-key="wb.canvasRenderKey.value"
          :bounds="FILL_OVERLAY_BOUNDS"
          :draw="wb.drawFillCanvas"
          :on-pointer-down-hit="wb.handleFillPointerDown"
          @preview-rect="wb.handlePreviewRect"
          @commit-rect="wb.handleCommitRect"
        />

        <ActionExportBar
          :share-file="wb.exportedFile.value"
          clear-label="Reset"
          :disabled="wb.processing.value"
          @clear="wb.wipeAllState"
        >
          <UiButton
            variant="primary"
            :disabled="wb.processing.value || wb.guardrails.isBlocked.value"
            shortcut="⌘S"
            @click="wb.exportPdf"
          >
            {{ wb.exportButtonLabel.value }}
          </UiButton>
        </ActionExportBar>
      </div>

      <InspectorPanel
        title="Form & annotations"
        :mobile-open="wb.mobileInspectorOpen.value"
        collapsible
        @update:mobile-open="wb.mobileInspectorOpen.value = $event"
      >
        <FillInspectorControls :wb />
      </InspectorPanel>
    </div>

    <UiToast :toast="wb.toast" />
  </section>

  <WindowDropVeil :visible="wb.isWindowDragOver.value" />
</template>
