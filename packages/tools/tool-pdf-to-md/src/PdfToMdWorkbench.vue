<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { computed, onBeforeUnmount, ref, shallowRef, useId, watch } from 'vue';
import {
  copyTextToClipboard,
  detectDeviceProfile,
  evaluateGuardrails,
  formatByteSize,
  getToolById,
  type GuardrailWarning,
} from '@suite/core';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  hasNonEmptySelection,
  InspectorPanel,
  isPrimaryModifier,
  ProcessingGuardrailStrip,
  SegmentedControl,
  ShortcutsPopover,
  SuiteButton,
  SuiteInput,
  SuiteSwitch,
  SuiteToast,
  useKeyboardShortcuts,
  useToolSession,
  type SegmentedOption,
  type ShortcutDisplayItem,
} from '@suite/ui';
import MarkdownPreviewView from './MarkdownPreviewView.vue';
import {
  reconstructMarkdown,
  type ExtractedPdfPage,
  type MarkdownPreviewBlock,
  type ReconstructStats,
} from './layout-reconstructor.ts';
import { parsePageRange } from './page-range.ts';
import {
  deriveMarkdownFilename,
  extractPdfPages,
  inspectPdfPageCount,
  PdfToMdError,
  type PdfToMdErrorCode,
} from './pdf-to-md-engine.ts';

const tool = getToolById('pdf-to-md');
const session = useToolSession();
const advancedPanelId = useId();

const shortcutsList: readonly ShortcutDisplayItem[] = [
  { keys: '⌘/Ctrl + C', label: 'Copy Markdown (when no text selected)' },
  { keys: '⌘/Ctrl + S', label: 'Download .md file' },
  { keys: 'M', label: 'Switch Markdown / Preview view' },
  { keys: 'Esc', label: 'Cancel / close panel' },
  { keys: '?', label: 'Toggle shortcuts' },
];

const viewModeOptions: readonly SegmentedOption[] = [
  { value: 'markdown', label: 'Markdown' },
  { value: 'preview', label: 'Preview' },
];

// Intake & extraction state
const sourceBytes = shallowRef<Uint8Array | null>(null);
const sourceName = ref('');
const sourceSize = ref(0);
const totalPages = ref(0);
const extractedPages = shallowRef<readonly ExtractedPdfPage[]>([]);
const isScannedOrEmpty = ref(false);
const hasExtracted = ref(false);

// Reconstruction controls
const viewMode = ref<'markdown' | 'preview'>('markdown');
const pageRangeInput = ref('');
const stripHeadersFooters = ref(true);
const detectTables = ref(true);
const includePageSeparators = ref(false);
const includeFrontmatter = ref(false);
const showAdvanced = ref(false);
const mobileInspectorOpen = ref(false);
const showShortcuts = ref(false);

// Output & export state
const markdownText = ref('');
const previewBlocks = shallowRef<readonly MarkdownPreviewBlock[]>([]);
const reconstructStats = ref<ReconstructStats>({
  pagesProcessed: 0,
  headingCount: 0,
  tableCount: 0,
  codeBlockCount: 0,
  listItemCount: 0,
  strippedHeaderFooterLines: 0,
  characters: 0,
  words: 0,
  estimatedTokens: 0,
});
const downloadUrl = ref('');
const downloadName = ref('document.md');
const downloadFile = shallowRef<File | null>(null);
const downloadAnchorRef = shallowRef<HTMLAnchorElement | null>(null);

// Processing, guardrails & errors
const processing = ref(false);
const processingProgress = ref<number | null>(null);
const statusLabel = ref('Extracting text locally…');
const guardrailWarnings = ref<readonly GuardrailWarning[]>([]);
const guardrailAccepted = ref(false);
const errorMessage = ref('');
const errorCode = ref<PdfToMdErrorCode | ''>('');
const showDiagnostics = ref(false);
const toastMessage = ref('');

let cancelFlag = false;
let activeAbort: AbortController | null = null;

function beginAbortableOp(): AbortSignal {
  activeAbort?.abort();
  activeAbort = new AbortController();
  return activeAbort.signal;
}

const hasActiveFile = computed(() => sourceBytes.value !== null);
const blockedByGuardrail = computed(
  () => guardrailWarnings.value.length > 0 && !guardrailAccepted.value,
);

const pageRangeResult = computed(() =>
  parsePageRange(pageRangeInput.value, Math.max(0, totalPages.value)),
);
const pageRangeError = computed(() =>
  pageRangeResult.value.ok ? '' : pageRangeResult.value.error,
);

const liveWordCount = computed(() => {
  const trimmed = markdownText.value.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
});
const liveCharCount = computed(() => markdownText.value.length);
const liveEstimatedTokens = computed(() =>
  liveWordCount.value > 0 ? Math.max(1, Math.round(liveCharCount.value / 4)) : 0,
);

function setViewMode(next: string): void {
  viewMode.value = next === 'preview' ? 'preview' : 'markdown';
}

function revokeDownloadUrl(): void {
  if (downloadUrl.value) {
    session.urls.revoke(downloadUrl.value);
    downloadUrl.value = '';
  }
  downloadFile.value = null;
}

function refreshDownloadArtifact(text: string): void {
  revokeDownloadUrl();
  if (!text) return;
  const filename = deriveMarkdownFilename(sourceName.value);
  downloadName.value = filename;
  const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
  downloadUrl.value = session.urls.create(blob);
  downloadFile.value = new File([blob], filename, { type: 'text/markdown;charset=utf-8' });
}

function rebuildMarkdownFromExtracted(): void {
  if (!hasExtracted.value || isScannedOrEmpty.value) {
    markdownText.value = '';
    previewBlocks.value = [];
    revokeDownloadUrl();
    return;
  }

  const range = pageRangeResult.value;
  if (!range.ok) return;

  const selectedSet = new Set(range.pages);
  const filteredPages = extractedPages.value.filter((p) => selectedSet.has(p.pageNumber));
  const titleBase = sourceName.value.replace(/\.pdf$/i, '').trim();

  const result = reconstructMarkdown(filteredPages, {
    stripHeadersFooters: stripHeadersFooters.value,
    detectTables: detectTables.value,
    includePageSeparators: includePageSeparators.value,
    includeFrontmatter: includeFrontmatter.value,
    documentTitle: titleBase,
  });

  markdownText.value = result.markdown;
  previewBlocks.value = result.blocks;
  reconstructStats.value = result.stats;
  refreshDownloadArtifact(result.markdown);
}

async function runExtraction(): Promise<void> {
  const bytes = sourceBytes.value;
  if (!bytes || processing.value) return;

  errorMessage.value = '';
  errorCode.value = '';
  showDiagnostics.value = false;
  cancelFlag = false;
  const signal = beginAbortableOp();
  processing.value = true;
  processingProgress.value = 0;
  statusLabel.value = 'Extracting text locally…';

  try {
    const result = await extractPdfPages(bytes, {
      signal,
      shouldCancel: () => cancelFlag,
      onProgress: (pct, done, total) => {
        processingProgress.value = pct;
        statusLabel.value = `Extracting page ${done} of ${total}…`;
      },
    });
    if (cancelFlag) return;

    totalPages.value = result.totalPages;
    extractedPages.value = result.pages;
    isScannedOrEmpty.value = result.isScannedOrEmpty;
    hasExtracted.value = true;

    if (result.isScannedOrEmpty) {
      markdownText.value = '';
      previewBlocks.value = [];
      revokeDownloadUrl();
    } else {
      rebuildMarkdownFromExtracted();
      session.markDirty();
    }
  } catch (error: unknown) {
    if (cancelFlag || (error instanceof PdfToMdError && error.code === 'CANCELLED')) {
      return;
    }
    if (error instanceof PdfToMdError) {
      errorCode.value = error.code;
      errorMessage.value = error.message;
      showDiagnostics.value = error.code === 'LOAD_FAILED';
    } else {
      errorCode.value = 'LOAD_FAILED';
      errorMessage.value = 'Could not convert PDF locally.';
      showDiagnostics.value = true;
    }
  } finally {
    processing.value = false;
    processingProgress.value = null;
  }
}

async function handleFilesPicked(files: File[]): Promise<void> {
  const file = files[0];
  if (!file) return;

  handleWipe();

  const lower = file.name.toLowerCase();
  if (file.type && file.type !== 'application/pdf' && !lower.endsWith('.pdf')) {
    errorCode.value = 'INVALID_PDF';
    errorMessage.value = 'Please choose a PDF (.pdf) file.';
    return;
  }

  sourceName.value = file.name;
  sourceSize.value = file.size;
  downloadName.value = deriveMarkdownFilename(file.name);

  cancelFlag = false;
  const signal = beginAbortableOp();
  processing.value = true;
  statusLabel.value = 'Inspecting PDF…';

  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    sourceBytes.value = bytes;

    const count = await inspectPdfPageCount(bytes, { signal });
    if (cancelFlag) return;
    totalPages.value = count;

    const check = evaluateGuardrails({
      toolId: 'pdf-to-md',
      device: detectDeviceProfile(),
      totalBytes: file.size,
      pageCount: count,
    });
    guardrailWarnings.value = check.softWarnings;
    guardrailAccepted.value = !check.hasSoftWarning;

    processing.value = false;
    if (!check.hasSoftWarning) {
      await runExtraction();
    }
  } catch (error: unknown) {
    processing.value = false;
    if (cancelFlag || (error instanceof PdfToMdError && error.code === 'CANCELLED')) {
      return;
    }
    if (error instanceof PdfToMdError) {
      errorCode.value = error.code;
      errorMessage.value = error.message;
      showDiagnostics.value = error.code === 'LOAD_FAILED';
    } else {
      errorCode.value = 'LOAD_FAILED';
      errorMessage.value =
        'Could not open PDF locally (if offline, download all tools in About while online).';
      showDiagnostics.value = true;
    }
  }
}

function handleOverrideGuardrail(): void {
  guardrailAccepted.value = true;
  void runExtraction();
}

function handleCancel(): void {
  cancelFlag = true;
  activeAbort?.abort();
  activeAbort = null;
  processing.value = false;
  processingProgress.value = null;
  toastMessage.value = 'PDF conversion cancelled.';
}

function handleMarkdownEdited(event: Event): void {
  if (!(event.target instanceof HTMLTextAreaElement)) return;
  markdownText.value = event.target.value;
  refreshDownloadArtifact(markdownText.value);
  session.markDirty();
}

function handleCopied(): void {
  session.markClean();
  toastMessage.value = 'Markdown copied to clipboard.';
}

function handleDownloaded(): void {
  session.markClean();
  toastMessage.value = `Downloaded ${downloadName.value}.`;
}

function handleWipe(): void {
  cancelFlag = true;
  activeAbort?.abort();
  activeAbort = null;
  processing.value = false;
  processingProgress.value = null;
  sourceBytes.value = null;
  sourceName.value = '';
  sourceSize.value = 0;
  totalPages.value = 0;
  extractedPages.value = [];
  isScannedOrEmpty.value = false;
  hasExtracted.value = false;
  pageRangeInput.value = '';
  markdownText.value = '';
  previewBlocks.value = [];
  guardrailWarnings.value = [];
  guardrailAccepted.value = false;
  errorMessage.value = '';
  errorCode.value = '';
  showDiagnostics.value = false;
  mobileInspectorOpen.value = false;
  revokeDownloadUrl();
  session.urls.revokeAll();
  session.markClean();
}

watch(
  [pageRangeInput, stripHeadersFooters, detectTables, includePageSeparators, includeFrontmatter],
  () => {
    if (hasExtracted.value && !isScannedOrEmpty.value) {
      rebuildMarkdownFromExtracted();
    }
  },
);

onBeforeUnmount(() => {
  cancelFlag = true;
  activeAbort?.abort();
  activeAbort = null;
  revokeDownloadUrl();
});

useKeyboardShortcuts(() => [
  {
    id: 'toggle-shortcuts',
    keys: '?',
    label: 'Toggle shortcuts',
    match: (e) => e.key === '?' && !e.metaKey && !e.ctrlKey && !e.altKey,
    handler: () => {
      showShortcuts.value = !showShortcuts.value;
    },
  },
  {
    id: 'toggle-view',
    keys: 'M',
    label: 'Switch Markdown / Preview view',
    match: (e) => !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'm',
    handler: () => {
      if (hasExtracted.value && !isScannedOrEmpty.value) {
        viewMode.value = viewMode.value === 'markdown' ? 'preview' : 'markdown';
      }
    },
  },
  {
    id: 'copy-markdown',
    keys: '⌘C',
    label: 'Copy Markdown',
    match: (e) => isPrimaryModifier(e) && e.key.toLowerCase() === 'c' && !hasNonEmptySelection(),
    handler: () => {
      if (!markdownText.value) return;
      void copyTextToClipboard(markdownText.value).then((ok) => {
        if (ok) handleCopied();
      });
    },
  },
  {
    id: 'download-markdown',
    keys: '⌘S',
    label: 'Download .md file',
    allowInInput: true,
    match: (e) => isPrimaryModifier(e) && e.key.toLowerCase() === 's',
    handler: () => {
      if (downloadUrl.value && downloadAnchorRef.value) {
        downloadAnchorRef.value.click();
        handleDownloaded();
      }
    },
  },
  {
    id: 'escape',
    keys: 'Esc',
    label: 'Cancel / close panel',
    allowInInput: true,
    match: (e) => e.key === 'Escape',
    handler: () => {
      if (processing.value) handleCancel();
      else if (showShortcuts.value) showShortcuts.value = false;
      else if (mobileInspectorOpen.value) mobileInspectorOpen.value = false;
    },
  },
]);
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
      accept="application/pdf"
      button-label="Choose PDF"
      @files="handleFilesPicked"
    />

    <p v-if="errorMessage" role="alert" class="mt-4 text-center text-xs text-danger">
      {{ errorMessage }}
    </p>
  </section>

  <!-- STAGE 2: Active Markdown Workbench + Inspector -->
  <section v-else class="flex w-full flex-1 flex-col gap-3.5 py-1">
    <header class="flex items-start justify-between gap-3 sm:items-center">
      <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
        <h1 class="shrink-0 text-sm font-medium tracking-tight text-ink">
          {{ tool.name }}
        </h1>
        <span class="hidden h-3.5 w-px shrink-0 bg-border sm:inline-block" aria-hidden="true" />
        <p class="w-full truncate font-mono text-xs text-ink-secondary tabular-nums sm:w-auto">
          {{ totalPages }} {{ totalPages === 1 ? 'page' : 'pages' }} ·
          {{ formatByteSize(sourceSize) }}
          <template v-if="hasExtracted && !isScannedOrEmpty">
            · {{ liveWordCount.toLocaleString() }} words ·
            {{ liveCharCount.toLocaleString() }} chars · ~{{ liveEstimatedTokens.toLocaleString() }}
            tokens
          </template>
        </p>
      </div>

      <div class="flex shrink-0 items-center gap-2">
        <SegmentedControl
          v-if="hasExtracted && !isScannedOrEmpty"
          :model-value="viewMode"
          :options="viewModeOptions"
          label="View mode"
          compact
          @update:model-value="setViewMode"
        />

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

    <ProcessingGuardrailStrip
      :active="processing"
      :status-label
      :progress="processingProgress"
      :warnings="guardrailWarnings"
      :override-accepted="guardrailAccepted"
      @cancel="handleCancel"
      @override="handleOverrideGuardrail"
    />

    <div
      v-if="errorMessage"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-strong bg-surface p-3 text-xs text-danger"
    >
      <span>{{ errorMessage }}</span>
      <SuiteButton variant="outline" compact @click="handleWipe">Choose another PDF</SuiteButton>
    </div>

    <DiagnosticsBanner
      v-if="showDiagnostics"
      variant="error"
      :input="{
        toolId: 'pdf-to-md',
        errorCode: errorCode || 'LOAD_FAILED',
        message: 'Could not extract PDF text locally.',
        fileMime: 'application/pdf',
        fileSizeBytes: sourceSize,
      }"
      @dismiss="showDiagnostics = false"
    />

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
          <SuiteButton variant="outline" class="mt-4" @click="handleWipe">
            Choose another PDF
          </SuiteButton>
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
            class="min-h-72 w-full flex-1 resize-none rounded-lg bg-transparent p-4 font-mono text-xs leading-relaxed text-ink outline-none placeholder:text-ink-muted"
            placeholder="Converted Markdown will appear here…"
            @input="handleMarkdownEdited"
          />
        </div>

        <!-- CSP-Safe Structured AST Preview -->
        <MarkdownPreviewView v-else :blocks="previewBlocks" class="min-h-72 flex-1" />

        <!-- Pinned Bottom Action / Export Bar -->
        <div
          class="sticky bottom-0 -mx-4 border-t border-border bg-surface px-4 py-2.5 md:static md:mx-0 md:rounded-lg md:border md:px-3.5"
        >
          <ActionExportBar
            :copy-text="markdownText"
            copy-label="Copy Markdown"
            :share-file="downloadFile"
            clear-label="Wipe"
            :disabled="processing"
            @copied="handleCopied"
            @shared="session.markClean()"
            @clear="handleWipe"
          >
            <a
              v-if="downloadUrl && downloadName"
              :href="downloadUrl"
              :download="downloadName"
              class="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md border border-border-strong bg-surface px-3.5 py-1.5 text-xs font-medium text-ink hover:bg-surface-subtle md:min-h-8"
              @click="handleDownloaded"
            >
              Download {{ downloadName }}
            </a>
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
            Hidden Markdown download
          </a>
        </div>
      </div>

      <!-- Desktop 268px Inspector / Mobile Bottom Sheet -->
      <InspectorPanel
        title="Conversion options"
        :mobile-open="mobileInspectorOpen"
        collapsible
        @update:mobile-open="mobileInspectorOpen = $event"
      >
        <div class="space-y-4">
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

          <div class="border-t border-border pt-3">
            <button
              type="button"
              :aria-expanded="showAdvanced"
              :aria-controls="advancedPanelId"
              class="suite-touch-target flex w-full items-center justify-between text-left text-xs font-medium text-ink-secondary hover:text-ink cursor-pointer"
              @click="showAdvanced = !showAdvanced"
            >
              <span>Advanced</span>
              <span class="font-mono text-ink-muted" aria-hidden="true">{{
                showAdvanced ? '▾' : '▸'
              }}</span>
            </button>

            <div v-if="showAdvanced" :id="advancedPanelId" class="mt-3 space-y-3">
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
            </div>
          </div>
        </div>
      </InspectorPanel>
    </div>

    <SuiteToast :message="toastMessage" tone="success" @dismiss="toastMessage = ''" />
  </section>
</template>
