import { computed, ref, shallowRef, watch } from 'vue';
import {
  PDF_SIZE_GUARDRAIL_RULE,
  copyTextToClipboard,
  createPdfPagesGuardrailRule,
  isPdfFile,
  parsePageRange,
  triggerBrowserDownload,
  type GuardrailPolicy,
} from '@tools/core';
import {
  cmdKeyShortcut,
  escapeKeyShortcut,
  plainKeyShortcut,
  useKeyboardShortcuts,
  useWorkbenchBase,
  type SegmentedOption,
  type ShortcutDisplayItem,
  type WorkbenchBaseController,
} from '@tools/ui';
import {
  reconstructMarkdown,
  type ExtractedPdfPage,
  type InlineRunKind,
  type MarkdownInlineRun,
  type MarkdownPreviewBlock,
  type ReconstructStats,
} from './layout-reconstructor.ts';
import {
  deriveMarkdownFilename,
  extractPdfPages,
  inspectPdfPageCount,
  PdfToMdError,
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

const EMPTY_STATS: ReconstructStats = {
  pagesProcessed: 0,
  headingCount: 0,
  tableCount: 0,
  codeBlockCount: 0,
  listItemCount: 0,
  strippedHeaderFooterLines: 0,
  characters: 0,
  words: 0,
  estimatedTokens: 0,
};

const INLINE_DELIMS: readonly (readonly [string, InlineRunKind])[] = [
  ['***', 'boldItalic'],
  ['**', 'bold'],
  ['*', 'italic'],
  ['`', 'code'],
];

function parseInlineRuns(line: string): MarkdownInlineRun[] {
  const runs: MarkdownInlineRun[] = [];
  let last = 0;
  for (const m of line.matchAll(/(\*\*\*[^*]+\*\*\*|\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g)) {
    const token = m[0];
    if (m.index > last) runs.push({ kind: 'text', text: line.slice(last, m.index) });
    const hit = INLINE_DELIMS.find(([d]) => token.startsWith(d) && token.endsWith(d));
    if (hit) runs.push({ kind: hit[1], text: token.slice(hit[0].length, -hit[0].length) });
    last = m.index + token.length;
  }
  if (last < line.length) runs.push({ kind: 'text', text: line.slice(last) });
  return runs.length > 0 ? runs : [{ kind: 'text', text: line }];
}

const splitRow = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());

function parseMarkdownPreview(markdown: string): MarkdownPreviewBlock[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: MarkdownPreviewBlock[] = [];
  for (let i = 0; i < lines.length;) {
    const raw = lines[i] ?? '';
    const trimmed = raw.trim();
    if (!trimmed) {
      i += 1;
      continue;
    }
    if (trimmed.startsWith('```')) {
      const code: string[] = [];
      for (i += 1; i < lines.length && !(lines[i] ?? '').trim().startsWith('```'); i++) {
        code.push(lines[i] ?? '');
      }
      if (i < lines.length) i += 1;
      blocks.push({ kind: 'code', content: code.join('\n') });
    } else if (/^---+$/.test(trimmed)) {
      blocks.push({ kind: 'hr' });
      i += 1;
    } else if (/^(#{1,3})\s+(.+)$/.test(trimmed)) {
      const m = /^(#{1,3})\s+(.+)$/.exec(trimmed);
      const n = (m?.[1] ?? '#').length;
      blocks.push({
        kind: 'heading',
        level: n <= 1 ? 1 : n === 2 ? 2 : 3,
        text: (m?.[2] ?? '').trim(),
      });
      i += 1;
    } else if (
      trimmed.includes('|') &&
      /^\|?[\s:-]+\|[\s|:-]*$/.test((lines[i + 1] ?? '').trim())
    ) {
      const rows: string[][] = [];
      for (i += 2; i < lines.length; i++) {
        const row = (lines[i] ?? '').trim();
        if (!row || !row.includes('|')) break;
        rows.push(splitRow(row));
      }
      blocks.push({ kind: 'table', headers: splitRow(trimmed), rows });
    } else if (/^(\s*)(?:\d+\.|[-*+])\s+(.+)$/.test(raw)) {
      const ordered = /^(\s*)\d+\.\s+/.test(raw);
      const re = ordered ? /^(\s*)\d+\.\s+(.+)$/ : /^(\s*)[-*+]\s+(.+)$/;
      const items: { indent: number; runs: MarkdownInlineRun[] }[] = [];
      for (; i < lines.length; i++) {
        const m = re.exec(lines[i] ?? '');
        if (!m) break;
        items.push({
          indent: Math.min(2, Math.floor((m[1] ?? '').length / 2)),
          runs: parseInlineRuns((m[2] ?? '').trim()),
        });
      }
      blocks.push({ kind: 'list', ordered, items });
    } else {
      const para = [trimmed];
      for (i += 1; i < lines.length; i++) {
        const look = lines[i] ?? '';
        const lt = look.trim();
        if (!lt || /^(?:```|---+$|#{1,3}\s+)/.test(lt) || /^(\s*)(?:[-*+]|\d+\.)\s+/.test(look))
          break;
        para.push(lt);
      }
      blocks.push({ kind: 'paragraph', runs: parseInlineRuns(para.join(' ')) });
    }
  }
  return blocks;
}

interface LoadedPdfDoc {
  readonly bytes: Uint8Array;
  readonly name: string;
  readonly size: number;
  readonly totalPages: number;
  readonly pages: readonly ExtractedPdfPage[];
  readonly isScannedOrEmpty: boolean;
  readonly hasExtracted: boolean;
}

export function usePdfToMdWorkbench() {
  const doc = shallowRef<LoadedPdfDoc | null>(null);
  const base: WorkbenchBaseController = useWorkbenchBase({
    toolId: 'pdf-to-md',
    guardrailPolicy: PDF_TO_MD_GUARDRAIL_POLICY,
    defaultStatus: 'Extracting text locally…',
    intake: {
      multiple: false,
      canDropFiles: () => !doc.value && !base.processing.value,
      onDropFiles: (files) => {
        void handleFilesPicked(files);
      },
    },
  });

  const viewMode = ref<'markdown' | 'preview'>('markdown');
  const pageRangeInput = ref('');
  const stripHeadersFooters = ref(true);
  const detectTables = ref(true);
  const includePageSeparators = ref(false);
  const includeFrontmatter = ref(false);
  const showAdvanced = ref(false);
  const markdownText = ref('');
  const previewBlocks = shallowRef<readonly MarkdownPreviewBlock[]>([]);
  const reconstructStats = ref<ReconstructStats>(EMPTY_STATS);

  const pageRange = computed(() =>
    parsePageRange(pageRangeInput.value, Math.max(0, doc.value?.totalPages ?? 0)),
  );
  const pageRangeError = computed(() => (pageRange.value.ok ? '' : pageRange.value.error));
  const liveStats = computed(() => {
    const t = markdownText.value.trim();
    const words = t ? t.split(/\s+/).length : 0;
    const chars = markdownText.value.length;
    return { words, chars, tokens: words > 0 ? Math.max(1, Math.round(chars / 4)) : 0 };
  });
  const downloadName = computed(
    () => base.exportedName.value || deriveMarkdownFilename(doc.value?.name ?? ''),
  );
  const isContentReady = computed(() =>
    Boolean(doc.value?.hasExtracted && !doc.value.isScannedOrEmpty),
  );

  function refreshDownload(text: string): void {
    if (!text) base.clearExport();
    else {
      base.setExport(
        new Blob([text], { type: 'text/markdown;charset=utf-8' }),
        deriveMarkdownFilename(doc.value?.name ?? ''),
        false,
      );
    }
  }

  function rebuildMarkdown(): void {
    const cur = doc.value;
    if (!cur?.hasExtracted || cur.isScannedOrEmpty) {
      markdownText.value = '';
      previewBlocks.value = [];
      base.clearExport();
      return;
    }
    if (!pageRange.value.ok) return;
    const selected = new Set(pageRange.value.pages);
    const res = reconstructMarkdown(
      cur.pages.filter((p) => selected.has(p.pageNumber)),
      {
        stripHeadersFooters: stripHeadersFooters.value,
        detectTables: detectTables.value,
        includePageSeparators: includePageSeparators.value,
        includeFrontmatter: includeFrontmatter.value,
        documentTitle: cur.name.replace(/\.pdf$/i, '').trim(),
      },
    );
    markdownText.value = res.markdown;
    previewBlocks.value = res.blocks;
    reconstructStats.value = res.stats;
    refreshDownload(res.markdown);
  }

  function handlePdfError(err: unknown, signal: AbortSignal, fallback: string): void {
    if (base.isAborted(signal) || (err instanceof PdfToMdError && err.code === 'CANCELLED')) return;
    if (err instanceof PdfToMdError)
      base.setError(err.message, err.code, err.code === 'LOAD_FAILED');
    else base.setError(fallback, 'LOAD_FAILED', true);
  }

  async function runExtraction(): Promise<void> {
    const cur = doc.value;
    if (!cur || base.processing.value) return;
    base.clearError();
    const signal = base.beginOp();
    base.processing.value = true;
    base.processingProgress.value = 0;
    base.statusLabel.value = 'Extracting text locally…';

    try {
      const res = await extractPdfPages(cur.bytes, {
        signal,
        shouldCancel: () => base.isAborted(signal),
        onProgress: (pct, done, total) => {
          base.processingProgress.value = pct;
          base.statusLabel.value = `Extracting page ${done} of ${total}…`;
        },
      });
      if (base.isAborted(signal)) return;
      doc.value = {
        ...cur,
        totalPages: res.totalPages,
        pages: res.pages,
        isScannedOrEmpty: res.isScannedOrEmpty,
        hasExtracted: true,
      };
      rebuildMarkdown();
      if (!res.isScannedOrEmpty) base.session.markDirty();
    } catch (err: unknown) {
      handlePdfError(err, signal, 'Could not convert PDF locally.');
    } finally {
      base.processing.value = false;
      base.processingProgress.value = null;
    }
  }

  async function handleFilesPicked(files: File[]): Promise<void> {
    const file = files[0];
    if (!file) return;
    handleWipe();
    if (file.type && !isPdfFile(file)) {
      base.setError('Please choose a PDF (.pdf) file.', 'INVALID_PDF');
      return;
    }
    const signal = base.beginOp();
    base.processing.value = true;
    base.statusLabel.value = 'Inspecting PDF…';
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const totalPages = await inspectPdfPageCount(bytes, { signal });
      if (base.isAborted(signal)) return;
      doc.value = {
        bytes,
        name: file.name,
        size: file.size,
        totalPages,
        pages: [],
        isScannedOrEmpty: false,
        hasExtracted: false,
      };
      const check = base.guardrails.evaluate({ totalBytes: file.size, pageCount: totalPages });
      base.processing.value = false;
      if (!check.hasSoftWarning) await runExtraction();
    } catch (err: unknown) {
      base.processing.value = false;
      handlePdfError(
        err,
        signal,
        'Could not open PDF locally (if offline, download all tools in About while online).',
      );
    }
  }

  function handleOverrideGuardrail(): void {
    base.guardrails.acceptOverride();
    void runExtraction();
  }

  function handleCancel(): void {
    base.requestCancel();
    base.processing.value = false;
    base.processingProgress.value = null;
    base.toast.show('PDF conversion cancelled.', 'default');
  }

  function handleMarkdownEdited(event: Event): void {
    if (!(event.target instanceof HTMLTextAreaElement)) return;
    markdownText.value = event.target.value;
    previewBlocks.value = parseMarkdownPreview(markdownText.value);
    refreshDownload(markdownText.value);
    base.session.markDirty();
  }

  const notifyExport = (msg: string): void => {
    base.session.markClean();
    base.toast.show(msg, 'success');
  };
  const handleCopied = (): void => notifyExport('Markdown copied to clipboard.');
  const handleCopyError = (): void =>
    base.toast.show('Could not access clipboard. Select and copy manually.', 'warning');
  const handleDownloaded = (): void => notifyExport(`Downloaded ${downloadName.value}.`);

  function handleWipe(): void {
    base.resetBase();
    doc.value = null;
    pageRangeInput.value = '';
    markdownText.value = '';
    previewBlocks.value = [];
  }

  watch(
    [pageRangeInput, stripHeadersFooters, detectTables, includePageSeparators, includeFrontmatter],
    () => {
      if (isContentReady.value) rebuildMarkdown();
    },
  );

  useKeyboardShortcuts(() => [
    base.shortcutsToggleDef(),
    plainKeyShortcut('toggle-view', 'm', 'Switch Markdown / Preview view', () => {
      if (isContentReady.value)
        viewMode.value = viewMode.value === 'markdown' ? 'preview' : 'markdown';
    }),
    {
      ...cmdKeyShortcut('copy-markdown', 'c', 'Copy Markdown', () => {
        if (!markdownText.value) return;
        void copyTextToClipboard(markdownText.value).then((ok) =>
          ok ? handleCopied() : handleCopyError(),
        );
      }),
      requireEmptySelection: true,
    },
    cmdKeyShortcut('download-markdown', 's', 'Download .md file', () => {
      if (!base.exportedUrl.value || !downloadName.value) return;
      triggerBrowserDownload(base.exportedUrl.value, downloadName.value);
      handleDownloaded();
    }),
    escapeKeyShortcut(() => {
      if (base.processing.value) handleCancel();
      else if (base.showShortcuts.value) base.showShortcuts.value = false;
      else if (base.mobileInspectorOpen.value) base.mobileInspectorOpen.value = false;
    }, 'Cancel / close panel'),
  ]);

  return {
    ...base,
    doc,
    viewMode,
    pageRangeInput,
    stripHeadersFooters,
    detectTables,
    includePageSeparators,
    includeFrontmatter,
    showAdvanced,
    markdownText,
    previewBlocks,
    reconstructStats,
    downloadName,
    pageRangeError,
    liveStats,
    isContentReady,
    handleFilesPicked,
    handleOverrideGuardrail,
    handleCancel,
    handleMarkdownEdited,
    handleCopied,
    handleCopyError,
    handleDownloaded,
    handleWipe,
  };
}
