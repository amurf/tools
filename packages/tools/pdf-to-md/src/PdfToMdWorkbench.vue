<script setup lang="ts">
import '@tools/ui/styles/workbench.css';
import { formatByteSize } from '@tools/core';
import {
  ActionExportBar,
  InspectorDisclosure,
  InspectorPanel,
  SegmentedControl,
  ToolFeedbackRegion,
  ToolIntakeStage,
  UiInput,
  UiSwitch,
  UiToast,
  WindowDropVeil,
  WorkbenchHeader,
} from '@tools/ui';
import MarkdownPreviewView from './MarkdownPreviewView.vue';
import type { ReconstructStats } from './layout-reconstructor.ts';
import {
  PDF_TO_MD_SHORTCUTS,
  PDF_TO_MD_VIEW_MODE_OPTIONS,
  usePdfToMdWorkbench,
} from './usePdfToMdWorkbench.ts';

const wb = usePdfToMdWorkbench();
const { doc, processing, guardrails, isContentReady } = wb;

const SWITCHES = [
  [wb.stripHeadersFooters, 'Strip headers & footers', 'Remove repeating margins and page numbers'],
  [wb.detectTables, 'Detect GFM tables', 'Convert aligned columns into Markdown tables'],
  [wb.includePageSeparators, 'Page separators (---)', 'Insert horizontal rules between pages'],
] as const;

const STAT_ROWS: readonly (readonly [string, keyof ReconstructStats])[] = [
  ['Headings', 'headingCount'],
  ['Tables', 'tableCount'],
  ['Lists', 'listItemCount'],
  ['Code blocks', 'codeBlockCount'],
  ['Stripped', 'strippedHeaderFooterLines'],
];
</script>

<template>
  <ToolIntakeStage
    v-if="!doc"
    :title="wb.tool.name"
    description="Convert PDFs into clean, structured Markdown with headings, lists, and GFM tables."
    drop-title="Drop a PDF to convert to Markdown"
    formats="PDF"
    accept=".pdf,application/pdf"
    button-label="Choose PDF"
    :processing
    :status-label="wb.statusLabel.value"
    :progress="wb.processingProgress.value"
    :error-message="wb.errorMessage.value"
    @files="wb.handleFilesPicked"
    @cancel="wb.handleCancel"
  />

  <section v-else class="flex w-full flex-1 flex-col gap-3.5 py-1">
    <WorkbenchHeader
      v-model:shortcuts-open="wb.showShortcuts.value"
      :title="wb.tool.name"
      :shortcuts="PDF_TO_MD_SHORTCUTS"
      @open-settings="wb.mobileInspectorOpen.value = true"
    >
      <template #meta>
        {{ doc.totalPages }} {{ doc.totalPages === 1 ? 'page' : 'pages' }} ·
        {{ formatByteSize(doc.size) }}
        <template v-if="isContentReady">
          · {{ wb.liveStats.value.words.toLocaleString() }} words ·
          {{ wb.liveStats.value.chars.toLocaleString() }} chars · ~{{
            wb.liveStats.value.tokens.toLocaleString()
          }}
          tokens
        </template>
      </template>

      <template #actions>
        <SegmentedControl
          v-if="isContentReady"
          :model-value="wb.viewMode.value"
          :options="PDF_TO_MD_VIEW_MODE_OPTIONS"
          label="View mode"
          compact
          @update:model-value="wb.viewMode.value = $event === 'preview' ? 'preview' : 'markdown'"
        />
      </template>
    </WorkbenchHeader>

    <ToolFeedbackRegion
      tool-id="pdf-to-md"
      :processing
      :status-label="wb.statusLabel.value"
      :progress="wb.processingProgress.value"
      :warnings="guardrails.warnings.value"
      :override-accepted="guardrails.overrideAccepted.value"
      :error-message="wb.errorMessage.value"
      :error-code="wb.errorCode.value || 'LOAD_FAILED'"
      :show-diagnostics="wb.showDiagnostics.value"
      fallback-error="Could not extract PDF text locally."
      file-mime="application/pdf"
      :file-size-bytes="doc.size"
      @cancel="wb.handleCancel"
      @override="wb.handleOverrideGuardrail"
      @dismiss-error="wb.clearError"
    />

    <div class="flex min-h-0 flex-1 flex-col gap-4 md:flex-row">
      <div class="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
        <div
          v-if="doc.isScannedOrEmpty && !processing"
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

        <div
          v-else-if="guardrails.isBlocked.value && !doc.hasExtracted"
          class="flex flex-1 flex-col items-center justify-center rounded-lg border border-border bg-surface p-8 text-center"
        >
          <p class="text-sm font-medium text-ink">Large PDF ready for local extraction</p>
          <p class="mt-1.5 max-w-md text-xs text-ink-secondary">
            Review the warning above and select Continue anyway to extract pages sequentially.
          </p>
        </div>

        <div
          v-else-if="wb.viewMode.value === 'markdown'"
          class="flex min-h-72 flex-1 flex-col rounded-lg border border-border bg-surface"
        >
          <textarea
            aria-label="Converted Markdown"
            :value="wb.markdownText.value"
            :disabled="processing"
            spellcheck="false"
            class="min-h-72 w-full flex-1 resize-none rounded-lg bg-transparent p-4 font-mono text-sm leading-relaxed text-ink outline-none placeholder:text-ink-muted md:text-xs"
            placeholder="Converted Markdown will appear here…"
            @input="wb.handleMarkdownEdited"
          />
        </div>

        <MarkdownPreviewView v-else :blocks="wb.previewBlocks.value" class="min-h-72 flex-1" />

        <ActionExportBar
          :copy-text="wb.markdownText.value"
          copy-label="Copy Markdown"
          :download-url="!processing ? wb.exportedUrl.value : ''"
          :download-name="wb.downloadName.value"
          :download-label="`Download ${wb.downloadName.value}`"
          download-variant="outline"
          :share-file="wb.exportedFile.value"
          clear-label="Reset"
          :disabled="processing"
          @copied="wb.handleCopied"
          @copy-error="wb.handleCopyError"
          @downloaded="wb.handleDownloaded"
          @shared="wb.session.markClean()"
          @clear="wb.handleWipe"
        />
      </div>

      <InspectorPanel
        title="Conversion options"
        :mobile-open="wb.mobileInspectorOpen.value"
        collapsible
        @update:mobile-open="wb.mobileInspectorOpen.value = $event"
      >
        <UiInput
          v-model="wb.pageRangeInput.value"
          label="Page range"
          placeholder="All (e.g. 1-5, 8)"
          monospace
          :disabled="processing"
          :hint="wb.pageRangeError.value || `1–${Math.max(1, doc.totalPages)} pages`"
        />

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

        <InspectorDisclosure
          v-model="wb.showAdvanced.value"
          label="Advanced"
          :summary="wb.includeFrontmatter.value ? 'YAML' : ''"
        >
          <UiSwitch
            v-model="wb.includeFrontmatter.value"
            label="YAML frontmatter"
            description="Prepend title and page count metadata"
            :disabled="processing"
          />

          <dl
            v-if="isContentReady"
            class="grid grid-cols-2 gap-x-2 gap-y-1 rounded border border-border bg-surface-subtle p-2.5 font-mono text-[11px] tabular-nums"
          >
            <template v-for="[label, key] in STAT_ROWS" :key>
              <dt class="text-ink-muted">{{ label }}</dt>
              <dd class="text-right text-ink">{{ wb.reconstructStats.value[key] }}</dd>
            </template>
          </dl>
        </InspectorDisclosure>
      </InspectorPanel>
    </div>

    <UiToast :toast="wb.toast" />
  </section>

  <WindowDropVeil :visible="wb.isWindowDragOver.value" />
</template>
