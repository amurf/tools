<script setup lang="ts">
import '@tools/ui/styles/workbench.css';
import {
  ActionExportBar,
  DiagnosticsBanner,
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
import { STAMP_OVERLAY_BOUNDS } from './sign-types.ts';
import { SIGN_FLATTEN_OPTIONS, SIGN_SHORTCUTS, useSignWorkbench } from './useSignWorkbench.ts';

const wb = useSignWorkbench();
</script>

<template>
  <ToolIntakeStage
    v-if="!wb.doc.value"
    :title="wb.tool.name"
    description="Draw, type, or upload ink signatures and date stamps onto PDFs locally."
    drop-title="Drop a PDF to sign"
    formats="PDF"
    accept="application/pdf,.pdf"
    button-label="Choose PDF"
    :processing="wb.processing.value"
    :status-label="wb.statusLabel.value"
    :progress="wb.processingProgress.value"
    @files="wb.handlePdfFiles"
    @cancel="wb.cancelProcessing"
  >
    <template #error>
      <DiagnosticsBanner
        v-if="wb.showDiagnostics.value && wb.errorMessage.value"
        :description="wb.errorMessage.value"
        :input="{ toolId: 'sign', errorCode: wb.errorCode.value, fileMime: 'application/pdf' }"
        variant="error"
        class="mt-4 w-full"
        @dismiss="wb.clearError"
      />
      <div
        v-else-if="wb.errorMessage.value"
        role="alert"
        class="mt-4 flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-danger/40 bg-danger/5 px-3.5 py-2.5 text-xs text-danger"
      >
        <span>{{ wb.errorMessage.value }}</span>
        <UiButton variant="ghost" compact @click="wb.showDiagnostics.value = true">
          Debug info
        </UiButton>
      </div>
    </template>
  </ToolIntakeStage>

  <section v-else class="flex min-h-0 flex-1 flex-col gap-3 py-2 sm:py-3">
    <WorkbenchHeader
      :title="wb.tool.name"
      :meta="wb.headerMeta.value"
      :shortcuts="SIGN_SHORTCUTS"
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

    <div
      v-if="wb.doc.value.signatureCount > 0"
      role="alert"
      class="rounded-lg border border-warning/40 bg-warning/10 px-3.5 py-2.5 text-xs text-warning"
    >
      This PDF contains an existing digital certificate signature — saving a visual signature will
      invalidate it.
    </div>

    <ToolFeedbackRegion
      tool-id="sign"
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
      @cancel="wb.cancelProcessing"
      @override="wb.guardrails.acceptOverride"
      @dismiss-error="wb.clearError"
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
          v-if="wb.doc.value.pageCount > 1 || wb.selectedStamp.value"
          class="flex flex-wrap items-center justify-between gap-2"
        >
          <div v-if="wb.doc.value.pageCount > 1" class="flex items-center gap-1.5">
            <UiButton
              variant="outline"
              compact
              :disabled="wb.currentPageIndex.value <= 0"
              @click="wb.goToPage(wb.currentPageIndex.value - 1)"
            >
              Prev page
            </UiButton>
            <span class="px-1.5 font-mono text-xs tabular-nums text-ink-secondary">
              Page {{ wb.currentPageIndex.value + 1 }} of {{ wb.doc.value.pageCount }}
            </span>
            <UiButton
              variant="outline"
              compact
              :disabled="wb.currentPageIndex.value >= wb.doc.value.pageCount - 1"
              @click="wb.goToPage(wb.currentPageIndex.value + 1)"
            >
              Next page
            </UiButton>
          </div>

          <UiButton
            v-if="wb.selectedStamp.value"
            variant="destructive"
            compact
            class="ml-auto"
            @click="wb.deleteStampById(wb.selectedStamp.value.id)"
          >
            Remove selected
          </UiButton>
        </div>

        <PdfOverlayCanvas
          :page-image="wb.preview.pageImage.value"
          :aria-label="wb.canvasAriaLabel.value"
          :loading="wb.preview.pageLoading.value"
          :render-key="wb.canvasRenderKey.value"
          :bounds="STAMP_OVERLAY_BOUNDS"
          :draw="wb.drawSignCanvas"
          :on-pointer-down-hit="wb.handleSignPointerDown"
          @preview-rect="wb.updateStampRect($event, false)"
          @commit-rect="wb.updateStampRect($event, true)"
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

        <div class="space-y-1.5 border-t border-border pt-3">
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
