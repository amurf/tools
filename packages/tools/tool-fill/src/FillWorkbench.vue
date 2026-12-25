<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { formatByteSize } from '@suite/core';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  InspectorPanel,
  ProcessingGuardrailStrip,
  SegmentedControl,
  ShortcutsPopover,
  SuiteButton,
  SuiteToast,
} from '@suite/ui';
import FillInspectorControls from './FillInspectorControls.vue';
import FillPageCanvas from './FillPageCanvas.vue';
import { useFillWorkbench } from './useFillWorkbench.ts';

const {
  tool,
  shortcutsList,
  toolModeOptions,
  pdfFileName,
  pdfByteSize,
  pageCount,
  currentPageIndex,
  existingSignatureCount,
  hasXfa,
  isXfaOnly,
  formFields,
  fieldValues,
  selectedFieldName,
  annotations,
  selectedAnnotationId,
  undoStack,
  redoStack,
  signatureImageMap,
  pagePreviewImage,
  pageLoading,
  toolMode,
  inspectorTab,
  defaultFontSize,
  defaultInkColor,
  defaultFontWeight,
  flattenForm,
  stripMetadata,
  showAdvanced,
  mobileInspectorOpen,
  showShortcuts,
  guardrailWarnings,
  guardrailAccepted,
  processing,
  processingProgress,
  statusLabel,
  errorMessage,
  errorCode,
  showDiagnostics,
  toastMessage,
  unsupportedChars,
  exportedUrl,
  exportedName,
  exportedFile,
  hasDocument,
  blockedByGuardrail,
  selectedAnnotation,
  currentPageVisualHeightPt,
  exportButtonLabel,
  undo,
  redo,
  wipeAllState,
  handlePdfFiles,
  setToolMode,
  goToPage,
  focusField,
  handleCanvasSelectField,
  updateFieldValue,
  handleCanvasPlaceAtPoint,
  handleQuickAddText,
  handleQuickAddMark,
  handleQuickAddDate,
  handlePlaceSignature,
  handlePreviewRect,
  handleCommitRect,
  deleteAnnotation,
  updateSelectedAnnotationText,
  updateSelectedAnnotationFontSize,
  updateSelectedAnnotationInk,
  updateSelectedAnnotationWeight,
  exportPdf,
  cancelActiveOperation,
} = useFillWorkbench();
</script>

<template>
  <!-- Stage 1: Calm Centered Intake -->
  <section
    v-if="!hasDocument"
    class="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center gap-4 py-8 sm:py-12"
  >
    <header class="text-center">
      <h1 class="text-xl font-medium tracking-tight text-ink">
        {{ tool.name }}
      </h1>
      <p class="mt-2 text-sm leading-relaxed text-ink-secondary">
        Fill AcroForm fields, stamp text, checkmarks, dates, and ink signatures onto any PDF
        locally.
      </p>
    </header>

    <FileDropzone
      title="Drop a PDF form to fill"
      description="Works with interactive AcroForm PDFs and flat scanned forms."
      formats=".pdf"
      accept="application/pdf,.pdf"
      button-label="Choose PDF"
      :disabled="processing"
      @files="handlePdfFiles"
    />

    <ProcessingGuardrailStrip
      :active="processing"
      :status-label
      :progress="processingProgress"
      @cancel="cancelActiveOperation"
    />

    <p
      v-if="errorMessage"
      role="alert"
      class="rounded-lg border border-danger/30 bg-danger/5 px-3.5 py-2.5 text-xs text-danger"
    >
      {{ errorMessage }}
    </p>

    <DiagnosticsBanner
      v-if="showDiagnostics && errorMessage"
      :input="{
        toolId: 'fill',
        errorCode,
        message: errorMessage,
        fileMime: 'application/pdf',
        fileSizeBytes: pdfByteSize || undefined,
      }"
      variant="error"
      @dismiss="showDiagnostics = false"
    />
  </section>

  <!-- Stage 2: Active Form Filler & Annotator Workbench -->
  <section v-else class="flex min-h-0 flex-1 flex-col gap-3 py-2 sm:py-3">
    <!-- Slim single-row workbench header -->
    <header class="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
      <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
        <h1 class="text-sm font-medium text-ink">
          {{ tool.name }}
        </h1>
        <span class="hidden h-3.5 w-px bg-border sm:inline-block" aria-hidden="true" />
        <p class="truncate font-mono text-xs text-ink-muted tabular-nums">
          {{ pdfFileName }} · {{ formatByteSize(pdfByteSize) }} · {{ pageCount }}
          {{ pageCount === 1 ? 'page' : 'pages' }} · {{ formFields.length }}
          {{ formFields.length === 1 ? 'field' : 'fields' }} · {{ annotations.length }}
          {{ annotations.length === 1 ? 'stamp' : 'stamps' }}
        </p>
      </div>

      <div class="flex items-center gap-1.5">
        <SuiteButton
          variant="ghost"
          compact
          :disabled="undoStack.length === 0 || processing"
          @click="undo"
        >
          Undo
        </SuiteButton>
        <SuiteButton
          variant="ghost"
          compact
          :disabled="redoStack.length === 0 || processing"
          @click="redo"
        >
          Redo
        </SuiteButton>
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

    <!-- Guardrails / Progress Strip -->
    <ProcessingGuardrailStrip
      :active="processing"
      :status-label
      :progress="processingProgress"
      :warnings="guardrailWarnings"
      :override-accepted="guardrailAccepted"
      @cancel="cancelActiveOperation"
      @override="guardrailAccepted = true"
    />

    <!-- Existing digital signature warning -->
    <p
      v-if="existingSignatureCount > 0"
      role="status"
      class="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning"
    >
      Existing digital signature detected ({{ existingSignatureCount }}). Modifying and saving this
      PDF will invalidate the original cryptographic certificate signature.
    </p>

    <!-- Dynamic XFA notice -->
    <p
      v-if="hasXfa"
      role="status"
      class="rounded-lg border border-border-strong bg-surface-subtle px-3 py-2 text-xs text-ink-secondary"
    >
      {{
        isXfaOnly
          ? 'Dynamic XFA-only form detected. XFA scripting is unsupported, but flat text, checkmarks, dates, and signatures still work anywhere on this PDF.'
          : 'Dynamic XFA extensions detected. Interactive AcroForm fields and flat text/signature overlays remain available locally.'
      }}
    </p>

    <p
      v-if="errorMessage"
      role="alert"
      class="rounded-lg border border-danger/30 bg-danger/5 px-3 py-2 text-xs text-danger"
    >
      {{ errorMessage }}
    </p>

    <DiagnosticsBanner
      v-if="showDiagnostics && errorMessage"
      :input="{
        toolId: 'fill',
        errorCode,
        message: errorMessage,
        fileMime: 'application/pdf',
        fileSizeBytes: pdfByteSize || undefined,
      }"
      variant="error"
      @dismiss="showDiagnostics = false"
    />

    <!-- Main Workbench Grid: Stage + Collapsible Inspector -->
    <div class="flex min-h-0 flex-1 flex-col gap-3 md:flex-row">
      <div class="flex min-w-0 flex-1 flex-col gap-2.5">
        <!-- Mode Bar + Page Navigation -->
        <div
          class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface px-2.5 py-2"
        >
          <SegmentedControl
            :model-value="toolMode"
            :options="toolModeOptions"
            label="Placement tool mode"
            compact
            @update:model-value="setToolMode"
          />

          <div v-if="pageCount > 1" class="flex items-center gap-1.5">
            <SuiteButton
              variant="outline"
              compact
              :disabled="currentPageIndex <= 0 || pageLoading"
              @click="goToPage(currentPageIndex - 1)"
            >
              Prev
            </SuiteButton>
            <span class="px-1.5 font-mono text-xs text-ink-secondary tabular-nums">
              {{ currentPageIndex + 1 }} / {{ pageCount }}
            </span>
            <SuiteButton
              variant="outline"
              compact
              :disabled="currentPageIndex >= pageCount - 1 || pageLoading"
              @click="goToPage(currentPageIndex + 1)"
            >
              Next
            </SuiteButton>
          </div>
        </div>

        <FillPageCanvas
          :page-image="pagePreviewImage"
          :page-index="currentPageIndex"
          :page-visual-height-pt="currentPageVisualHeightPt"
          :fields="formFields"
          :field-values
          :selected-field-name
          :annotations
          :selected-annotation-id
          :signature-images="signatureImageMap"
          :tool-mode
          :loading="pageLoading"
          @select-field="handleCanvasSelectField"
          @select-annotation="selectedAnnotationId = $event"
          @place-at-point="handleCanvasPlaceAtPoint"
          @preview-rect="handlePreviewRect"
          @commit-rect="handleCommitRect"
          @delete-annotation="deleteAnnotation"
        />
      </div>

      <InspectorPanel
        title="Form & annotations"
        :mobile-open="mobileInspectorOpen"
        collapsible
        @update:mobile-open="mobileInspectorOpen = $event"
      >
        <FillInspectorControls
          :active-tab="inspectorTab"
          :fields="formFields"
          :field-values
          :selected-field-name
          :selected-annotation
          :default-font-size
          :default-ink-color
          :default-font-weight
          :unsupported-chars
          :flatten-form
          :strip-metadata
          :show-advanced
          :disabled="processing"
          @update:active-tab="inspectorTab = $event"
          @update:flatten-form="flattenForm = $event"
          @update:strip-metadata="stripMetadata = $event"
          @update:show-advanced="showAdvanced = $event"
          @update:default-font-size="defaultFontSize = $event"
          @update:default-ink-color="defaultInkColor = $event"
          @update:default-font-weight="defaultFontWeight = $event"
          @focus-field="focusField"
          @update-field-value="updateFieldValue"
          @quick-add-text="handleQuickAddText"
          @quick-add-mark="handleQuickAddMark"
          @quick-add-date="handleQuickAddDate"
          @update-annotation-text="updateSelectedAnnotationText"
          @update-annotation-font-size="updateSelectedAnnotationFontSize"
          @update-annotation-ink="updateSelectedAnnotationInk"
          @update-annotation-weight="updateSelectedAnnotationWeight"
          @delete-selected-annotation="
            selectedAnnotationId && deleteAnnotation(selectedAnnotationId)
          "
          @place-signature="handlePlaceSignature"
          @error="errorMessage = $event"
        />
      </InspectorPanel>
    </div>

    <!-- Pinned Bottom Action / Export Bar -->
    <ActionExportBar
      :download-url="exportedUrl"
      :download-name="exportedName"
      download-label="Download last export"
      download-variant="outline"
      :share-file="exportedFile"
      clear-label="Wipe"
      :disabled="processing"
      @clear="wipeAllState"
    >
      <SuiteButton
        variant="primary"
        :disabled="processing || blockedByGuardrail"
        shortcut="⌘S"
        @click="exportPdf"
      >
        {{ exportButtonLabel }}
      </SuiteButton>
    </ActionExportBar>

    <SuiteToast :message="toastMessage" tone="success" @dismiss="toastMessage = ''" />
  </section>
</template>
