<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { formatByteSize } from '@suite/core';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  InspectorDisclosure,
  InspectorPanel,
  PdfOverlayCanvas,
  ProcessingGuardrailStrip,
  SegmentedControl,
  SuiteButton,
  SuiteSwitch,
  SuiteToast,
  WindowDropVeil,
  WorkbenchHeader,
} from '@suite/ui';
import SignatureCreatorPanel from './SignatureCreatorPanel.vue';
import { useSignWorkbench } from './useSignWorkbench.ts';

const {
  tool,
  isWindowDragOver,
  shortcutsList,
  flattenOptions,
  overlayBounds,
  canvasAriaLabel,
  canvasRenderKey,
  drawSignCanvas,
  handleSignPointerDown,
  pdfFileName,
  pdfByteSize,
  pageCount,
  currentPageIndex,
  existingSignatureCount,
  pagePreviewImage,
  pageLoading,
  sessionAssets,
  placedStamps,
  undoStack,
  redoStack,
  flattenMode,
  stripMetadata,
  showAdvanced,
  mobileInspectorOpen,
  showShortcuts,
  guardrailWarnings,
  guardrailAccepted,
  acceptGuardrailOverride,
  processing,
  processingProgress,
  statusLabel,
  errorMessage,
  errorCode,
  showDiagnostics,
  toast,
  exportedFile,
  hasDocument,
  selectedStamp,
  blockedByGuardrail,
  signedPageCount,
  exportButtonLabel,
  flattenHint,
  setFlattenMode,
  undo,
  redo,
  handlePdfFiles,
  onCreateImageAsset,
  onCreateTextAsset,
  onPlaceExistingAsset,
  onPreviewStampRect,
  onCommitStampRect,
  deleteStampById,
  goToPage,
  exportSignedPdf,
  cancelProcessing,
  wipeAllState,
} = useSignWorkbench();
</script>

<template>
  <!-- Stage 1: Idle Intake -->
  <section
    v-if="!hasDocument"
    class="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-4 py-8"
  >
    <header class="text-center">
      <h1 class="text-xl font-medium tracking-tight text-ink">
        {{ tool.name }}
      </h1>
      <p class="mt-1.5 text-sm leading-relaxed text-ink-secondary">
        Draw, type, or upload ink signatures and date stamps onto PDFs locally.
      </p>
    </header>

    <FileDropzone
      title="Drop a PDF to sign"
      formats="PDF"
      accept="application/pdf,.pdf"
      button-label="Choose PDF"
      :disabled="processing"
      @files="handlePdfFiles"
    />

    <ProcessingGuardrailStrip
      :active="processing"
      :status-label
      :progress="processingProgress"
      class="w-full"
      @cancel="cancelProcessing"
    />

    <DiagnosticsBanner
      v-if="showDiagnostics && errorMessage"
      :description="errorMessage"
      :input="{
        toolId: 'sign',
        errorCode,
        message: errorMessage,
        fileMime: 'application/pdf',
        fileSizeBytes: pdfByteSize || undefined,
      }"
      variant="error"
      class="w-full"
      @dismiss="
        showDiagnostics = false;
        errorMessage = '';
      "
    />

    <div
      v-else-if="errorMessage"
      role="alert"
      class="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-danger/40 bg-danger/5 px-3.5 py-2.5 text-xs text-danger"
    >
      <span>{{ errorMessage }}</span>
      <SuiteButton variant="ghost" compact @click="showDiagnostics = true">
        Debug info
      </SuiteButton>
    </div>
  </section>

  <!-- Stage 2: Active Signing Workbench -->
  <section v-else class="flex min-h-0 flex-1 flex-col gap-3 py-2 sm:py-3">
    <WorkbenchHeader
      :title="tool.name"
      :shortcuts="shortcutsList"
      :shortcuts-open="showShortcuts"
      @open-settings="mobileInspectorOpen = true"
      @update:shortcuts-open="showShortcuts = $event"
    >
      <template #meta>
        {{ pdfFileName }} · {{ formatByteSize(pdfByteSize) }} · {{ pageCount }}
        {{ pageCount === 1 ? 'page' : 'pages' }} · {{ placedStamps.length }} stamp{{
          placedStamps.length === 1 ? '' : 's'
        }}
      </template>

      <template #actions>
        <SuiteButton
          variant="ghost"
          compact
          shortcut="⌘Z"
          :disabled="undoStack.length === 0 || processing"
          @click="undo"
        >
          Undo
        </SuiteButton>
        <SuiteButton
          variant="ghost"
          compact
          shortcut="⇧⌘Z"
          :disabled="redoStack.length === 0 || processing"
          @click="redo"
        >
          Redo
        </SuiteButton>
      </template>
    </WorkbenchHeader>

    <!-- Existing digital certificate signature warning -->
    <div
      v-if="existingSignatureCount > 0"
      role="alert"
      class="rounded-lg border border-warning/40 bg-warning/10 px-3.5 py-2.5 text-xs text-warning"
    >
      This PDF contains an existing digital certificate signature — saving a visual signature will
      invalidate it.
    </div>

    <!-- Guardrails & processing strip -->
    <ProcessingGuardrailStrip
      :active="processing"
      :status-label
      :progress="processingProgress"
      :warnings="guardrailWarnings"
      :override-accepted="guardrailAccepted"
      @cancel="cancelProcessing"
      @override="acceptGuardrailOverride"
    />

    <!-- Inline error banner -->
    <DiagnosticsBanner
      v-if="showDiagnostics && errorMessage"
      :description="errorMessage"
      :input="{
        toolId: 'sign',
        errorCode,
        message: errorMessage,
        fileMime: 'application/pdf',
        fileSizeBytes: pdfByteSize,
      }"
      variant="error"
      @dismiss="
        showDiagnostics = false;
        errorMessage = '';
      "
    />

    <div
      v-else-if="errorMessage"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-danger/40 bg-danger/5 px-3.5 py-2.5 text-xs text-danger"
    >
      <span>{{ errorMessage }}</span>
      <SuiteButton variant="ghost" compact @click="showDiagnostics = true">
        Debug info
      </SuiteButton>
    </div>

    <!-- Main Stage + Desktop Collapsible Inspector -->
    <div class="flex min-h-0 flex-1 flex-col gap-4 md:flex-row md:items-start">
      <div class="flex min-w-0 flex-1 flex-col gap-3">
        <!-- Page stepper (multi-page only) & selected stamp quick control -->
        <div
          v-if="pageCount > 1 || selectedStamp"
          class="flex flex-wrap items-center justify-between gap-2"
        >
          <div v-if="pageCount > 1" class="flex items-center gap-1.5">
            <SuiteButton
              variant="outline"
              compact
              :disabled="currentPageIndex <= 0"
              @click="goToPage(currentPageIndex - 1)"
            >
              Prev page
            </SuiteButton>
            <span class="px-1.5 font-mono text-xs tabular-nums text-ink-secondary">
              Page {{ currentPageIndex + 1 }} of {{ pageCount }}
            </span>
            <SuiteButton
              variant="outline"
              compact
              :disabled="currentPageIndex >= pageCount - 1"
              @click="goToPage(currentPageIndex + 1)"
            >
              Next page
            </SuiteButton>
          </div>

          <SuiteButton
            v-if="selectedStamp"
            variant="destructive"
            compact
            class="ml-auto"
            @click="deleteStampById(selectedStamp.id)"
          >
            Remove selected
          </SuiteButton>
        </div>

        <PdfOverlayCanvas
          :page-image="pagePreviewImage"
          :aria-label="canvasAriaLabel"
          :loading="pageLoading"
          :render-key="canvasRenderKey"
          :bounds="overlayBounds"
          :draw="drawSignCanvas"
          :on-pointer-down-hit="handleSignPointerDown"
          @preview-rect="onPreviewStampRect"
          @commit-rect="onCommitStampRect"
        />

        <ActionExportBar
          :share-file="exportedFile"
          clear-label="Reset"
          :disabled="processing"
          @clear="wipeAllState"
        >
          <SuiteButton
            variant="primary"
            shortcut="⌘S"
            :disabled="processing || blockedByGuardrail"
            @click="exportSignedPdf"
          >
            {{ exportButtonLabel }}
          </SuiteButton>
          <span v-if="signedPageCount > 0" class="font-mono text-xs tabular-nums text-ink-muted">
            {{ signedPageCount }} signed page{{ signedPageCount === 1 ? '' : 's' }}
          </span>
        </ActionExportBar>
      </div>

      <InspectorPanel
        title="Sign & export"
        collapsible
        :mobile-open="mobileInspectorOpen"
        @update:mobile-open="mobileInspectorOpen = $event"
      >
        <SignatureCreatorPanel
          :assets="sessionAssets"
          :disabled="processing"
          @create-image-asset="onCreateImageAsset"
          @create-text-asset="onCreateTextAsset"
          @place-asset="onPlaceExistingAsset"
          @error="errorMessage = $event"
        />

        <!-- Export & Flatten controls -->
        <div class="space-y-1.5 border-t border-border pt-3">
          <p class="text-[11px] font-medium text-ink-secondary">Flatten pages</p>
          <SegmentedControl
            :model-value="flattenMode"
            :options="flattenOptions"
            label="Flatten pages mode"
            @update:model-value="setFlattenMode"
          />
          <p class="text-[11px] leading-relaxed text-ink-muted">
            {{ flattenHint }}
          </p>
        </div>

        <InspectorDisclosure
          v-model="showAdvanced"
          label="Advanced"
          :summary="stripMetadata ? 'Metadata stripped' : 'Keep metadata'"
        >
          <SuiteSwitch
            v-model="stripMetadata"
            label="Strip PDF metadata"
            description="Remove document metadata on export."
          />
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
