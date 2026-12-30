import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import {
  PDF_SIZE_GUARDRAIL_RULE,
  copyTextToClipboard,
  createPdfPagesGuardrailRule,
  detectDeviceProfile,
  evaluateGuardrails,
  getToolById,
  parsePageRange,
  triggerBrowserDownload,
  type GuardrailPolicy,
  type GuardrailWarning,
} from '@suite/core';
import {
  hasNonEmptySelection,
  isPrimaryModifier,
  useKeyboardShortcuts,
  useToast,
  useToolSession,
  useWindowFileIntake,
  type SegmentedOption,
  type ShortcutDisplayItem,
} from '@suite/ui';
import {
  reconstructMarkdown,
  type ExtractedPdfPage,
  type MarkdownInlineRun,
  type MarkdownPreviewBlock,
  type ReconstructStats,
} from './layout-reconstructor.ts';
import {
  deriveMarkdownFilename,
  extractPdfPages,
  inspectPdfPageCount,
  PdfToMdError,
  type PdfToMdErrorCode,
} from './pdf-to-md-engine.ts';

export const PDF_TO_MD_SHORTCUTS: readonly ShortcutDisplayItem[] = [
  { keys: '⌘/Ctrl + C', label: 'Copy Markdown (when no text selected)' },
  { keys: '⌘/Ctrl + S', label: 'Download .md file' },
  { keys: 'M', label: 'Switch Markdown / Preview view' },
  { keys: 'Esc', label: 'Cancel / close panel' },
  { keys: '?', label: 'Toggle shortcuts' },
];

export const PDF_TO_MD_VIEW_MODE_OPTIONS: readonly SegmentedOption[] = [
  { value: 'markdown', label: 'Markdown' },
  { value: 'preview', label: 'Preview' },
];

export const PDF_TO_MD_GUARDRAIL_POLICY: GuardrailPolicy = {
  rules: [PDF_SIZE_GUARDRAIL_RULE, createPdfPagesGuardrailRule(60, 250)],
};

function parseInlineMarkdownRuns(line: string): MarkdownInlineRun[] {
  const runs: MarkdownInlineRun[] = [];
  const tokenRe = /(\*\*\*[^*]+\*\*\*|\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
  let lastIdx = 0;
  let match = tokenRe.exec(line);
  while (match !== null) {
    if (match.index > lastIdx) {
      runs.push({ kind: 'text', text: line.slice(lastIdx, match.index) });
    }
    const token = match[0];
    if (token.startsWith('***') && token.endsWith('***')) {
      runs.push({ kind: 'boldItalic', text: token.slice(3, -3) });
    } else if (token.startsWith('**') && token.endsWith('**')) {
      runs.push({ kind: 'bold', text: token.slice(2, -2) });
    } else if (token.startsWith('*') && token.endsWith('*')) {
      runs.push({ kind: 'italic', text: token.slice(1, -1) });
    } else if (token.startsWith('`') && token.endsWith('`')) {
      runs.push({ kind: 'code', text: token.slice(1, -1) });
    }
    lastIdx = match.index + token.length;
    match = tokenRe.exec(line);
  }
  if (lastIdx < line.length) {
    runs.push({ kind: 'text', text: line.slice(lastIdx) });
  }
  return runs.length > 0 ? runs : [{ kind: 'text', text: line }];
}

function parseTableCells(rowLine: string): string[] {
  return rowLine
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function parseMarkdownToPreviewBlocks(markdown: string): MarkdownPreviewBlock[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: MarkdownPreviewBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i] ?? '';
    const trimmed = raw.trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
        codeLines.push(lines[i] ?? '');
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ kind: 'code', content: codeLines.join('\n') });
      continue;
    }

    if (/^---+$/.test(trimmed)) {
      blocks.push({ kind: 'hr' });
      i += 1;
      continue;
    }

    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const hashes = (headingMatch[1] ?? '#').length;
      const level: 1 | 2 | 3 = hashes <= 1 ? 1 : hashes === 2 ? 2 : 3;
      blocks.push({ kind: 'heading', level, text: (headingMatch[2] ?? '').trim() });
      i += 1;
      continue;
    }

    // GFM table
    const nextTrimmed = (lines[i + 1] ?? '').trim();
    if (trimmed.includes('|') && /^\|?[\s:-]+\|[\s|:-]*$/.test(nextTrimmed)) {
      const headers = parseTableCells(trimmed);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length) {
        const rowLine = (lines[i] ?? '').trim();
        if (!rowLine || !rowLine.includes('|')) break;
        rows.push(parseTableCells(rowLine));
        i += 1;
      }
      blocks.push({ kind: 'table', headers, rows });
      continue;
    }

    // Ordered or unordered list
    const unorderedMatch = /^(\s*)[-*+]\s+(.+)$/.exec(raw);
    const orderedMatch = /^(\s*)\d+\.\s+(.+)$/.exec(raw);
    if (unorderedMatch || orderedMatch) {
      const ordered = Boolean(orderedMatch);
      const items: { readonly indent: number; readonly runs: readonly MarkdownInlineRun[] }[] = [];
      while (i < lines.length) {
        const line = lines[i] ?? '';
        const m = ordered ? /^(\s*)\d+\.\s+(.+)$/.exec(line) : /^(\s*)[-*+]\s+(.+)$/.exec(line);
        if (!m) break;
        const spaces = (m[1] ?? '').length;
        const indent = Math.min(2, Math.floor(spaces / 2));
        items.push({ indent, runs: parseInlineMarkdownRuns((m[2] ?? '').trim()) });
        i += 1;
      }
      blocks.push({ kind: 'list', ordered, items });
      continue;
    }

    // Paragraph (join contiguous plain lines)
    const paraLines: string[] = [trimmed];
    i += 1;
    while (i < lines.length) {
      const look = lines[i] ?? '';
      const lookTrim = look.trim();
      if (
        !lookTrim ||
        lookTrim.startsWith('```') ||
        /^---+$/.test(lookTrim) ||
        /^#{1,3}\s+/.test(lookTrim) ||
        /^(\s*)[-*+]\s+/.test(look) ||
        /^(\s*)\d+\.\s+/.test(look)
      ) {
        break;
      }
      paraLines.push(lookTrim);
      i += 1;
    }
    blocks.push({ kind: 'paragraph', runs: parseInlineMarkdownRuns(paraLines.join(' ')) });
  }

  return blocks;
}

export function usePdfToMdWorkbench() {
  const tool = getToolById('pdf-to-md');
  const session = useToolSession();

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

  // Processing, guardrails & errors
  const processing = ref(false);
  const processingProgress = ref<number | null>(null);
  const statusLabel = ref('Extracting text locally…');
  const guardrailWarnings = ref<readonly GuardrailWarning[]>([]);
  const guardrailAccepted = ref(false);
  const errorMessage = ref('');
  const errorCode = ref<PdfToMdErrorCode | ''>('');
  const showDiagnostics = ref(false);
  const toast = useToast('success');

  let cancelFlag = false;
  let activeAbort: AbortController | null = null;

  function beginAbortableOp(): AbortSignal {
    activeAbort?.abort();
    activeAbort = new AbortController();
    return activeAbort.signal;
  }

  function isCancelled(): boolean {
    return cancelFlag;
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
      if (isCancelled()) return;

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
      if (isCancelled() || (error instanceof PdfToMdError && error.code === 'CANCELLED')) {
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

    cancelFlag = false;
    const signal = beginAbortableOp();
    processing.value = true;
    statusLabel.value = 'Inspecting PDF…';

    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const count = await inspectPdfPageCount(bytes, { signal });
      if (isCancelled()) return;

      sourceName.value = file.name;
      sourceSize.value = file.size;
      downloadName.value = deriveMarkdownFilename(file.name);
      sourceBytes.value = bytes;
      totalPages.value = count;

      const check = evaluateGuardrails(PDF_TO_MD_GUARDRAIL_POLICY, {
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
      if (isCancelled() || (error instanceof PdfToMdError && error.code === 'CANCELLED')) {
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
    toast.show('PDF conversion cancelled.', 'default');
  }

  function handleMarkdownEdited(event: Event): void {
    if (!(event.target instanceof HTMLTextAreaElement)) return;
    markdownText.value = event.target.value;
    previewBlocks.value = parseMarkdownToPreviewBlocks(markdownText.value);
    refreshDownloadArtifact(markdownText.value);
    session.markDirty();
  }

  function handleCopied(): void {
    session.markClean();
    toast.show('Markdown copied to clipboard.', 'success');
  }

  function handleCopyError(): void {
    toast.show('Could not access clipboard. Select and copy manually.', 'warning');
  }

  function handleDownloaded(): void {
    session.markClean();
    toast.show(`Downloaded ${downloadName.value}.`, 'success');
  }

  function handleShared(): void {
    session.markClean();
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

  useWindowFileIntake({
    multiple: false,
    canDropFiles: () => !hasActiveFile.value && !processing.value,
    onDropFiles: (files) => {
      void handleFilesPicked(files);
    },
  });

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
          else handleCopyError();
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
        if (downloadUrl.value && downloadName.value) {
          triggerBrowserDownload(downloadUrl.value, downloadName.value);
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

  return {
    tool,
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
  };
}
