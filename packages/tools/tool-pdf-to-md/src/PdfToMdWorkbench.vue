<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { formatByteSize } from '@suite/core';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  InspectorDisclosure,
  InspectorPanel,
  ProcessingGuardrailStrip,
  SegmentedControl,
  SuiteInput,
  SuiteSwitch,
  SuiteToast,
  WindowDropVeil,
  WorkbenchHeader,
} from '@suite/ui';
import MarkdownPreviewView from './MarkdownPreviewView.vue';
import {
  PDF_TO_MD_SHORTCUTS,
  PDF_TO_MD_VIEW_MODE_OPTIONS,
  usePdfToMdWorkbench,
} from './usePdfToMdWorkbench.ts';

const {
  tool,
  isWindowDragOver,
  sourceSize,
  totalPages,
  isScannedOrEmpty,
  hasExtracted,
  viewMode,
  pageRangeInput,
  stripHeadersFooters,
  detectTables,
  includePageSeparators,
  includeFrontmatter,
  showAdvanced,
  mobileInspectorOpen,
  showShortcuts,
  markdownText,
  previewBlocks,
  reconstructStats,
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
  pageRangeError,
  liveWordCount,
  liveCharCount,
  liveEstimatedTokens,
  setViewMode,
  handleFilesPicked,
  handleOverrideGuardrail,
  handleCancel,
  handleMarkdownEdited,
  handleCopied,
  handleCopyError,
  handleDownloaded,
  handleShared,
  handleWipe,
} = usePdfToMdWorkbench();
</script>

<template>
  <!-- STAGE 1: Centered dropzone -->
  <section
    v-if="!hasActiveFile"
    class="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center py-8"
  >
    <header class="mb-6 text-center">
      <h1 class="text-xl font-medium tracking-tight text-ink">
        {{ tool.name }}
      </h1>
      <p class="mt-1.5 text-sm leading-relaxed text-ink-secondary">
        Convert PDFs into clean, structured Markdown with headings, lists, and GFM tables.
      </p>
    </header>

    <FileDropzone
      title="Drop a PDF to convert to Markdown"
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

    <p v-if="errorMessage" role="alert" class="mt-4 text-center text-xs text-danger">
      {{ errorMessage }}
    </p>
  </section>

  <!-- STAGE 2: Active Markdown Workbench + Inspector -->
  <section v-else class="flex w-full flex-1 flex-col gap-3.5 py-1">
    <WorkbenchHeader
      v-model:shortcuts-open="showShortcuts"
      :title="tool.name"
      :shortcuts="PDF_TO_MD_SHORTCUTS"
      @open-settings="mobileInspectorOpen = true"
    >
      <template #meta>
        {{ totalPages }} {{ totalPages === 1 ? 'page' : 'pages' }} ·
        {{ formatByteSize(sourceSize) }}
        <template v-if="hasExtracted && !isScannedOrEmpty">
          · {{ liveWordCount.toLocaleString() }} words · {{ liveCharCount.toLocaleString() }} chars
          · ~{{ liveEstimatedTokens.toLocaleString() }} tokens
        </template>
      </template>

      <template #actions>
        <SegmentedControl
          v-if="hasExtracted && !isScannedOrEmpty"
          :model-value="viewMode"
          :options="PDF_TO_MD_VIEW_MODE_OPTIONS"
          label="View mode"
          compact
          @update:model-value="setViewMode"
        />
      </template>
    </WorkbenchHeader>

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
      :description="errorMessage || 'Could not extract PDF text locally.'"
      :input="{
        toolId: 'pdf-to-md',
        errorCode: errorCode || 'LOAD_FAILED',
        message: 'Could not extract PDF text locally.',
        fileMime: 'application/pdf',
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
      class="rounded-lg border border-border-strong bg-surface p-3 text-xs text-danger"
    >
      {{ errorMessage }}
    </div>

    <div class="flex min-h-0 flex-1 flex-col gap-4 md:flex-row">
      <!-- Main Markdown Stage + Sticky Export Bar -->
      <div class="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
        <!-- Honest Scanned / Image-Only PDF Notice -->
        <div
          v-if="isScannedOrEmpty && !processing"
          role="status"
          class="flex flex-1 flex-col items-center justify-center rounded-lg border border-border bg-surface p-8 text-center"
        >
          <p class="text-sm font-medium text-ink">No selectable text detected in this PDF</p>
          <p class="mt-2 max-w-md text-xs leading-relaxed text-ink-secondary">
            This document appears to be a scanned or image-only PDF with no embedded text layer. To
            extract text from scanned pages, run OCR on the document first rather than converting
            empty pages.
          </p>
        </div>

        <!-- Waiting for guardrail override -->
        <div
          v-else-if="blockedByGuardrail && !hasExtracted"
          class="flex flex-1 flex-col items-center justify-center rounded-lg border border-border bg-surface p-8 text-center"
        >
          <p class="text-sm font-medium text-ink">Large PDF ready for local extraction</p>
          <p class="mt-1.5 max-w-md text-xs text-ink-secondary">
            Review the warning above and select Continue anyway to extract pages sequentially.
          </p>
        </div>

        <!-- Raw Monospace Markdown Editor -->
        <div
          v-else-if="viewMode === 'markdown'"
          class="flex min-h-72 flex-1 flex-col rounded-lg border border-border bg-surface"
        >
          <textarea
            aria-label="Converted Markdown"
            :value="markdownText"
            :disabled="processing"
            spellcheck="false"
            class="min-h-72 w-full flex-1 resize-none rounded-lg bg-transparent p-4 font-mono text-sm leading-relaxed text-ink outline-none placeholder:text-ink-muted md:text-xs"
            placeholder="Converted Markdown will appear here…"
            @input="handleMarkdownEdited"
          />
        </div>

        <!-- CSP-Safe Structured AST Preview -->
        <MarkdownPreviewView v-else :blocks="previewBlocks" class="min-h-72 flex-1" />

        <!-- Pinned Bottom Action / Export Bar -->
        <ActionExportBar
          :copy-text="markdownText"
          copy-label="Copy Markdown"
          :download-url="!processing ? downloadUrl : ''"
          :download-name
          :download-label="`Download ${downloadName}`"
          download-variant="outline"
          :share-file="downloadFile"
          clear-label="Reset"
          :disabled="processing"
          @copied="handleCopied"
          @copy-error="handleCopyError"
          @downloaded="handleDownloaded"
          @shared="handleShared"
          @clear="handleWipe"
        />
      </div>

      <!-- Desktop 268px Inspector / Mobile Bottom Sheet -->
      <InspectorPanel
        title="Conversion options"
        :mobile-open="mobileInspectorOpen"
        collapsible
        @update:mobile-open="mobileInspectorOpen = $event"
      >
        <SuiteInput
          v-model="pageRangeInput"
          label="Page range"
          placeholder="All (e.g. 1-5, 8)"
          monospace
          :disabled="processing"
          :hint="pageRangeError || `1–${Math.max(1, totalPages)} pages`"
        />

        <div class="space-y-2.5 border-t border-border pt-3">
          <SuiteSwitch
            v-model="stripHeadersFooters"
            label="Strip headers & footers"
            description="Remove repeating margins and page numbers"
            :disabled="processing"
          />
          <SuiteSwitch
            v-model="detectTables"
            label="Detect GFM tables"
            description="Convert aligned columns into Markdown tables"
            :disabled="processing"
          />
          <SuiteSwitch
            v-model="includePageSeparators"
            label="Page separators (---)"
            description="Insert horizontal rules between pages"
            :disabled="processing"
          />
        </div>

        <InspectorDisclosure
          v-model="showAdvanced"
          label="Advanced"
          :summary="includeFrontmatter ? 'YAML' : ''"
        >
          <SuiteSwitch
            v-model="includeFrontmatter"
            label="YAML frontmatter"
            description="Prepend title and page count metadata"
            :disabled="processing"
          />

          <dl
            v-if="hasExtracted && !isScannedOrEmpty"
            class="grid grid-cols-2 gap-x-2 gap-y-1 rounded border border-border bg-surface-subtle p-2.5 font-mono text-[11px] tabular-nums"
          >
            <dt class="text-ink-muted">Headings</dt>
            <dd class="text-right text-ink">{{ reconstructStats.headingCount }}</dd>
            <dt class="text-ink-muted">Tables</dt>
            <dd class="text-right text-ink">{{ reconstructStats.tableCount }}</dd>
            <dt class="text-ink-muted">Lists</dt>
            <dd class="text-right text-ink">{{ reconstructStats.listItemCount }}</dd>
            <dt class="text-ink-muted">Code blocks</dt>
            <dd class="text-right text-ink">{{ reconstructStats.codeBlockCount }}</dd>
            <dt class="text-ink-muted">Stripped</dt>
            <dd class="text-right text-ink">
              {{ reconstructStats.strippedHeaderFooterLines }}
            </dd>
          </dl>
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
