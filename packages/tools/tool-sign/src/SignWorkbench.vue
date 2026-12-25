<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  InspectorPanel,
  ProcessingGuardrailStrip,
  SegmentedControl,
  ShortcutsPopover,
  SuiteButton,
  SuiteSwitch,
  SuiteToast,
} from '@suite/ui';
import SignatureCreatorPanel from './SignatureCreatorPanel.vue';
import SignPageCanvas from './SignPageCanvas.vue';
import { useSignWorkbench } from './useSignWorkbench.ts';

const {
  tool,
  NON_PKI_DISCLOSURE,
  shortcutsList,
  flattenOptions,
  pdfFileName,
  pdfByteSize,
  pageCount,
  currentPageIndex,
  existingSignatureCount,
  pagePreviewImage,
  pageLoading,
  sessionAssets,
  stampImageMap,
  placedStamps,
  selectedStampId,
  undoStack,
  redoStack,
  flattenMode,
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
  exportedUrl,
  exportedName,
  exportedFile,
  hasDocument,
  currentPageStamps,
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
  <section class="flex flex-1 flex-col gap-4 py-4">
    <!-- Stage 1: Idle Intake -->
    <div
      v-if="!hasDocument"
      class="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center gap-4"
    >
      <header class="text-center">
        <h1 class="text-xl font-medium tracking-tight text-ink">
          {{ tool.name }}
        </h1>
        <p class="mt-1.5 text-sm text-ink-secondary">
          Draw, type, or upload ink signatures and date stamps onto PDFs locally.
        </p>
      </header>

      <FileDropzone
        title="Drop a PDF to sign"
        description="Sign leases, forms, and contracts completely offline with optional page flattening."
        formats="PDF"
        accept="application/pdf,.pdf"
        button-label="Choose PDF"
        footnote="Stays on your device · Zero uploads · Signatures never saved to browser storage"
        :disabled="processing"
        @files="handlePdfFiles"
      />

      <p v-if="processing" role="status" class="text-center text-xs text-ink-muted">
        {{ statusLabel }}
      </p>

      <div
        v-if="errorMessage"
        role="alert"
        class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-danger/40 bg-danger/5 px-3.5 py-2.5 text-xs text-danger"
      >
        <span>{{ errorMessage }}</span>
        <SuiteButton variant="ghost" compact @click="showDiagnostics = !showDiagnostics">
          {{ showDiagnostics ? 'Hide debug info' : 'Debug info' }}
        </SuiteButton>
      </div>

      <DiagnosticsBanner
        v-if="showDiagnostics && errorMessage"
        :input="{
          toolId: 'sign',
          errorCode,
          message: errorMessage,
          fileMime: 'application/pdf',
          fileSizeBytes: pdfByteSize || undefined,
        }"
        variant="error"
        @dismiss="showDiagnostics = false"
      />

      <p class="text-center text-xs text-ink-muted">
        {{ NON_PKI_DISCLOSURE }}
      </p>
    </div>

    <!-- Stage 2: Active Signing Workbench -->
    <template v-else>
      <header class="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          <h1 class="text-sm font-medium text-ink">
            {{ tool.name }}
          </h1>
          <span class="hidden h-3.5 w-px bg-border sm:inline-block" aria-hidden="true" />
          <p class="truncate font-mono text-xs tabular-nums text-ink-secondary">
            {{ pdfFileName }} · {{ pageCount }} {{ pageCount === 1 ? 'page' : 'pages' }} ·
            {{ placedStamps.length }} stamp{{ placedStamps.length === 1 ? '' : 's' }}
          </p>
        </div>

        <div class="flex items-center gap-1.5">
          <SuiteButton
            variant="ghost"
            compact
            shortcut="⌘Z"
            :disabled="undoStack.length === 0"
            @click="undo"
          >
            Undo
          </SuiteButton>
          <SuiteButton
            variant="ghost"
            compact
            shortcut="⇧⌘Z"
            :disabled="redoStack.length === 0"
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

      <!-- Honest non-PKI disclosure -->
      <p class="text-xs text-ink-muted">
        {{ NON_PKI_DISCLOSURE }}
      </p>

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
        @override="guardrailAccepted = true"
      />

      <!-- Inline error banner -->
      <div
        v-if="errorMessage"
        role="alert"
        class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-danger/40 bg-danger/5 px-3.5 py-2.5 text-xs text-danger"
      >
        <span>{{ errorMessage }}</span>
        <SuiteButton variant="ghost" compact @click="showDiagnostics = !showDiagnostics">
          {{ showDiagnostics ? 'Hide debug info' : 'Debug info' }}
        </SuiteButton>
      </div>

      <DiagnosticsBanner
        v-if="showDiagnostics && errorMessage"
        :input="{
          toolId: 'sign',
          errorCode,
          message: errorMessage,
          fileMime: 'application/pdf',
          fileSizeBytes: pdfByteSize,
        }"
        variant="error"
        @dismiss="showDiagnostics = false"
      />

      <!-- Main Stage + Desktop Collapsible Inspector -->
      <div class="flex flex-1 flex-col gap-4 md:flex-row md:items-start">
        <div class="flex min-w-0 flex-1 flex-col gap-3">
          <!-- Page stepper & selected stamp quick control -->
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-1.5">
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
              @click="deleteStampById(selectedStamp.id)"
            >
              Remove selected
            </SuiteButton>
          </div>

          <SignPageCanvas
            :page-image="pagePreviewImage"
            :page-number="currentPageIndex + 1"
            :page-stamps="currentPageStamps"
            :selected-stamp-id
            :stamp-images="stampImageMap"
            :loading="pageLoading"
            @select="selectedStampId = $event"
            @preview-rect="onPreviewStampRect"
            @commit-rect="onCommitStampRect"
            @delete-stamp="deleteStampById"
          />
        </div>

        <InspectorPanel
          title="Sign & Export"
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
          <div class="space-y-2.5 py-3">
            <div class="space-y-1.5">
              <p class="text-[11px] font-medium text-ink-muted">Flatten pages</p>
              <SegmentedControl
                :model-value="flattenMode"
                :options="flattenOptions"
                label="Flatten pages mode"
                compact
                @update:model-value="setFlattenMode"
              />
              <p class="text-[11px] leading-relaxed text-ink-muted">
                {{ flattenHint }}
              </p>
            </div>

            <div class="border-t border-border pt-2.5">
              <button
                type="button"
                class="suite-touch-target flex w-full items-center justify-between text-xs font-medium text-ink-secondary hover:text-ink cursor-pointer"
                :aria-expanded="showAdvanced"
                @click="showAdvanced = !showAdvanced"
              >
                <span>Advanced ({{ stripMetadata ? 'Metadata stripped' : 'Keep metadata' }})</span>
                <span aria-hidden="true">{{ showAdvanced ? '▾' : '▸' }}</span>
              </button>

              <div v-if="showAdvanced" class="mt-2">
                <SuiteSwitch
                  v-model="stripMetadata"
                  label="Strip PDF metadata"
                  description="Clear Info dictionary and XMP metadata on export."
                />
              </div>
            </div>
          </div>
        </InspectorPanel>
      </div>

      <!-- Sticky Bottom Action Bar -->
      <div
        class="sticky bottom-0 -mx-4 border-t border-border bg-surface/95 px-4 py-3 backdrop-blur-xs md:static md:mx-0 md:rounded-lg md:border md:bg-surface"
      >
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
    </template>

    <SuiteToast :message="toastMessage" tone="success" @dismiss="toastMessage = ''" />
  </section>
</template>
