import { computed, ref, shallowRef, watch, type ShallowRef } from 'vue';
import {
  clampNumber,
  copyTextToClipboard,
  createAbortableOp,
  createImageMegapixelGuardrailRule,
  detectDeviceProfile,
  formatByteSize,
  isImageFile,
  isPdfFile,
  loadHtmlImage,
  rotateClockwise90,
  rotateNormalizedBox90,
  triggerBrowserDownload,
  type GuardrailPolicy,
  type NormalizedBox,
  type QuarterTurnDegrees,
} from '@tools/core';
import {
  cmdKeyShortcut,
  escapeKeyShortcut,
  plainKeyShortcut,
  useHeavyAssets,
  useKeyboardShortcuts,
  useWorkbenchBase,
  type SegmentedOption,
  type ShortcutDisplayItem,
  type WorkbenchBaseController,
} from '@tools/ui';
import type { PdfEngineError } from '@tools/engine-pdf';
import { renderSourceToOcrRgba } from './image-preprocess.ts';
import { getOcrHeavyAssetDescriptors, OCR_TOTAL_DISPLAY_BYTES } from './ocr-assets.ts';
import { createOcrRunner, OcrEngineError } from './ocr-runner.ts';
import {
  computeTextStats,
  deriveExportFilename,
  formatOcrPagesOutput,
  parseOcrPageSelection,
  type OcrExportFormat,
  type OcrPageText,
} from './text-format.ts';

const PDF_OCR_TARGET_DPI = 200;

export const OCR_SHORTCUTS: readonly ShortcutDisplayItem[] = [
  { keys: '⌘/Ctrl + V', label: 'Paste image from clipboard' },
  { keys: 'R', label: 'Rotate source 90°' },
  { keys: '⌘/Ctrl + C', label: 'Copy extracted text (when nothing selected)' },
  { keys: '⌘/Ctrl + S', label: 'Download extracted text' },
  { keys: 'Esc', label: 'Cancel / close panel' },
  { keys: '?', label: 'Toggle shortcuts' },
];

export const OCR_MOBILE_TAB_OPTIONS: readonly SegmentedOption[] = [
  { value: 'source', label: 'Source' },
  { value: 'text', label: 'Text' },
];

export const OCR_EXPORT_FORMAT_OPTIONS: readonly SegmentedOption[] = [
  { value: 'txt', label: 'Plain (.txt)' },
  { value: 'md', label: 'Markdown (.md)' },
];

export const OCR_EDITOR_FONT_OPTIONS: readonly SegmentedOption[] = [
  { value: 'sans', label: 'Sans' },
  { value: 'mono', label: 'Mono' },
];

export const OCR_GUARDRAIL_POLICY: GuardrailPolicy = {
  rules: [
    createImageMegapixelGuardrailRule(
      'OCR_MEGAPIXELS',
      'image',
      'may be slow or require scaling on this device.',
    ),
    {
      code: 'OCR_PDF_PAGES',
      metric: 'pageCount',
      mobileLimit: 5,
      desktopLimit: 20,
      formatMessage: (limit) =>
        `Over ${limit} PDF pages selected; OCR runs sequentially to protect memory.`,
    },
  ],
  canvasFatal: 'mobile-clamp-edge-or-pixels',
};

interface OcrSource {
  readonly kind: 'image' | 'pdf';
  readonly name: string;
  readonly size: number;
  readonly mime: string;
  readonly previewUrl: string;
  readonly width: number;
  readonly height: number;
  readonly pdfBytes: Uint8Array | null;
  readonly pdfTotalPages: number;
  readonly pdfPreviewPage: number;
}

const isPdfEngineError = (error: unknown): error is PdfEngineError =>
  error instanceof Error && error.name === 'PdfEngineError' && 'code' in error;

function mapPdfEngineError(error: unknown): OcrEngineError {
  if (error instanceof OcrEngineError) return error;
  if (isPdfEngineError(error)) {
    if (error.code === 'ENCRYPTED_PDF') {
      return new OcrEngineError(
        'ENCRYPTED_PDF',
        'This PDF is password-protected or encrypted. Unlock it before running OCR.',
      );
    }
    if (error.code === 'CANCELLED')
      return new OcrEngineError('CANCELLED', 'PDF rendering cancelled.');
  }
  return new OcrEngineError(
    'PROCESSING_FAILED',
    'Could not open this PDF locally. Ensure the file is a valid PDF.',
  );
}

export function useOcrWorkbench(downloadAnchorRef?: ShallowRef<HTMLAnchorElement | null>) {
  const base: WorkbenchBaseController = useWorkbenchBase({
    toolId: 'ocr',
    guardrailPolicy: OCR_GUARDRAIL_POLICY,
    defaultStatus: 'Running local OCR…',
    toastTone: 'default',
    intake: {
      multiple: false,
      canDropFiles: () => !base.processing.value,
      onDropFiles: (files) => {
        void handleFilesPicked(files);
      },
      canPaste: () => !base.processing.value,
      onPasteFiles: (files) => {
        void handleFilesPicked(files);
      },
    },
  });

  const heavyAssets = useHeavyAssets(getOcrHeavyAssetDescriptors(), {
    fallbackErrorMessage: 'Could not download the English OCR engine and language data.',
  });

  const source = shallowRef<OcrSource | null>(null);
  const pageRangeInput = ref('');
  const rotation = ref<QuarterTurnDegrees>(0);
  const cropRect = ref<NormalizedBox | null>(null);
  const grayscaleContrast = ref(false);
  const unwrapParagraphs = ref(false);
  const exportFormat = ref<OcrExportFormat>('txt');
  const editorFont = ref<'sans' | 'mono'>('mono');
  const mobileTab = ref<'source' | 'text'>('source');
  const showAdvanced = ref(false);
  const ocrPages = shallowRef<readonly OcrPageText[] | null>(null);
  const extractedText = ref('');
  let userEditedText = false;

  const ocrRunner = base.session.manageWorker(createOcrRunner());
  const previewOp = createAbortableOp();
  let previewLoadSeq = 0;
  let pickSeq = 0;

  const pageSelection = computed(() =>
    parseOcrPageSelection(pageRangeInput.value, Math.max(0, source.value?.pdfTotalPages ?? 0)),
  );
  const pageSelectionError = computed(() =>
    pageSelection.value.ok ? '' : pageSelection.value.error,
  );
  const textStats = computed(() => computeTextStats(extractedText.value));
  const averageConfidence = computed<number | null>(() => {
    const pages = ocrPages.value;
    if (!pages?.length) return null;
    return Math.round(pages.reduce((s, p) => s + p.confidence, 0) / pages.length);
  });
  const sourceSummary = computed(() => {
    const s = source.value;
    if (!s) return '';
    if (s.kind === 'pdf') {
      return `${s.pdfTotalPages} ${s.pdfTotalPages === 1 ? 'page' : 'pages'} · ${formatByteSize(s.size)}`;
    }
    return s.width > 0 && s.height > 0
      ? `${s.width}×${s.height} · ${formatByteSize(s.size)}`
      : formatByteSize(s.size);
  });

  function refreshDownload(text: string): void {
    if (!text) {
      base.clearExport();
      return;
    }
    const ext = exportFormat.value;
    const mime = ext === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8';
    base.setExport(
      new Blob([text], { type: mime }),
      deriveExportFilename(source.value?.name ?? '', ext),
      false,
    );
  }

  function rebuildFormattedText(): void {
    if (!ocrPages.value?.length || userEditedText) return;
    const formatted = formatOcrPagesOutput(ocrPages.value, {
      unwrapParagraphs: unwrapParagraphs.value,
      format: exportFormat.value,
    });
    extractedText.value = formatted;
    refreshDownload(formatted);
  }

  async function downloadAssetsAndRun(forceRefresh = false): Promise<void> {
    base.errorMessage.value = '';
    const ready = await heavyAssets.download(forceRefresh ? { forceRefresh: true } : undefined);
    if (ready && source.value && !base.guardrails.isBlocked.value) await runOcr();
  }

  function updateGuardrails(): boolean {
    const s = source.value;
    if (!s) return false;
    return base.guardrails.evaluate(
      s.kind === 'pdf'
        ? {
            totalBytes: s.size,
            pageCount: pageSelection.value.ok ? pageSelection.value.pages.length : s.pdfTotalPages,
          }
        : { totalBytes: s.size, imageWidth: s.width, imageHeight: s.height },
    ).hasSoftWarning;
  }

  function handleOcrError(error: unknown, fallback: string): void {
    if (error instanceof OcrEngineError) {
      if (error.code === 'HEAVY_ASSET_UNAVAILABLE') {
        base.errorCode.value = error.code;
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          heavyAssets.markOfflineUncached(error.message);
        } else heavyAssets.markError(error.message);
        return;
      }
      base.setError(error.message, error.code, error.code === 'PROCESSING_FAILED');
    } else base.setError(fallback, 'PROCESSING_FAILED', true);
  }

  async function maybeAutoRunOcr(mySeq: number, signal?: AbortSignal): Promise<void> {
    const hasWarning = updateGuardrails();
    const ready = heavyAssets.state.value === 'ready' || (await heavyAssets.checkCache());
    if (mySeq !== pickSeq || (signal && base.isAborted(signal))) return;
    if (!hasWarning && ready) await runOcr();
  }

  async function runOcr(): Promise<void> {
    const s = source.value;
    if (!s || base.processing.value) return;
    if (s.kind === 'pdf' && !pageSelection.value.ok) {
      base.errorMessage.value = pageSelection.value.error;
      return;
    }
    if (heavyAssets.state.value !== 'ready' && !(await heavyAssets.checkCache())) {
      base.errorMessage.value = '';
      if (!(await heavyAssets.download())) return;
    }

    base.clearError();
    userEditedText = false;
    const signal = base.beginOp();
    base.processing.value = true;
    base.processingProgress.value = 0;
    base.statusLabel.value = 'Running local OCR…';

    const isMobile = detectDeviceProfile().isMobile;
    const renderOpts = {
      rotation: rotation.value,
      cropRect: cropRect.value,
      grayscaleContrast: grayscaleContrast.value,
      isMobile,
    };

    try {
      const collected: OcrPageText[] = [];
      if (s.kind === 'image') {
        if (!s.previewUrl) return;
        const img = await loadHtmlImage(s.previewUrl);
        if (base.isAborted(signal)) return;
        if (!img) throw new OcrEngineError('INVALID_INPUT', 'Could not decode that image locally.');
        const res = await ocrRunner.recognizeRgba(
          { ...renderSourceToOcrRgba(img, renderOpts), dpi: 150 },
          {
            signal,
            onProgress: (pct) => {
              base.processingProgress.value = pct;
              base.statusLabel.value = `Recognizing English text (${pct}%)…`;
            },
          },
        );
        if (base.isAborted(signal)) return;
        collected.push({ pageNumber: 1, text: res.text, confidence: res.confidence });
      } else {
        if (!s.pdfBytes || !pageSelection.value.ok) return;
        const { forEachPdfPageRasterized } = await import('@tools/engine-pdf');
        try {
          await forEachPdfPageRasterized(
            s.pdfBytes,
            pageSelection.value.pages,
            { signal, isMobile, targetDpi: PDF_OCR_TARGET_DPI, background: '#ffffff' },
            async (pageNumber, renderCanvas, idx, total, releasePage) => {
              if (base.isAborted(signal)) return;
              const bitmap = renderSourceToOcrRgba(renderCanvas, renderOpts);
              releasePage();
              base.statusLabel.value = `OCR page ${idx + 1} of ${total} (p. ${pageNumber})…`;
              const res = await ocrRunner.recognizeRgba(
                { ...bitmap, dpi: PDF_OCR_TARGET_DPI },
                {
                  signal,
                  onProgress: (p) => {
                    base.processingProgress.value = clampNumber(
                      Math.round(((idx + p / 100) / Math.max(1, total)) * 100),
                      0,
                      100,
                    );
                  },
                },
              );
              collected.push({ pageNumber, text: res.text, confidence: res.confidence });
            },
          );
        } catch (err: unknown) {
          throw isPdfEngineError(err) ? mapPdfEngineError(err) : err;
        }
        if (base.isAborted(signal)) return;
      }

      ocrPages.value = collected;
      rebuildFormattedText();
      mobileTab.value = 'text';
      base.session.markDirty();
    } catch (err: unknown) {
      if (base.isAborted(signal) || (err instanceof OcrEngineError && err.code === 'CANCELLED'))
        return;
      handleOcrError(err, 'Could not extract text locally.');
    } finally {
      if (base.isCurrentOp(signal)) {
        base.processing.value = false;
        base.processingProgress.value = null;
      }
    }
  }

  async function loadPdfPagePreview(pageNumber: number): Promise<void> {
    const bytes = source.value?.pdfBytes;
    if (!bytes) return;
    const signal = previewOp.begin();
    const seq = ++previewLoadSeq;
    try {
      const { renderPdfPageToBlob } = await import('@tools/engine-pdf');
      const r = await renderPdfPageToBlob(bytes, pageNumber, {
        maxPixels: 1_500_000,
        background: '#ffffff',
        mime: 'image/png',
        clampPage: true,
        signal,
      });
      const cur = source.value;
      if (!r || !cur || seq !== previewLoadSeq || signal.aborted || cur.pdfBytes !== bytes) return;
      if (cur.previewUrl) base.session.urls.revoke(cur.previewUrl);
      source.value = {
        ...cur,
        previewUrl: base.session.urls.create(r.blob),
        width: r.width,
        height: r.height,
        pdfPreviewPage: pageNumber,
      };
    } catch {
      // Preview failure should not block OCR extraction
    }
  }

  async function handleFilesPicked(files: File[]): Promise<void> {
    const file = files[0];
    if (!file) return;
    handleWipe();
    const mySeq = ++pickSeq;
    const isPdf = isPdfFile(file);
    if (!isPdf && !isImageFile(file)) {
      base.setError('Please choose a PNG, JPEG, WebP image, or a PDF file.', 'INVALID_INPUT');
      return;
    }
    const meta = {
      name: file.name || (isPdf ? 'document.pdf' : 'image.png'),
      size: file.size,
      mime: file.type || (isPdf ? 'application/pdf' : 'image/png'),
    };

    if (!isPdf) {
      const url = base.session.urls.create(file);
      try {
        const img = await loadHtmlImage(url);
        if (mySeq !== pickSeq) {
          base.session.urls.revoke(url);
          return;
        }
        if (!img) throw new Error('Image decode returned null');
        source.value = {
          ...meta,
          kind: 'image',
          previewUrl: url,
          width: img.naturalWidth,
          height: img.naturalHeight,
          pdfBytes: null,
          pdfTotalPages: 0,
          pdfPreviewPage: 1,
        };
        mobileTab.value = 'source';
        await maybeAutoRunOcr(mySeq);
      } catch {
        base.session.urls.revoke(url);
        if (mySeq === pickSeq)
          base.setError('Could not decode that image locally.', 'INVALID_INPUT');
      }
      return;
    }

    const signal = base.beginOp();
    base.processing.value = true;
    base.statusLabel.value = 'Inspecting PDF pages…';
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (base.isAborted(signal) || mySeq !== pickSeq) return;
      const { inspectPdfPageCount } = await import('@tools/engine-pdf');
      const pdfTotalPages = await inspectPdfPageCount(bytes, { signal }).catch((err: unknown) => {
        throw mapPdfEngineError(err);
      });
      if (base.isAborted(signal) || mySeq !== pickSeq) return;

      source.value = {
        ...meta,
        kind: 'pdf',
        previewUrl: '',
        width: 0,
        height: 0,
        pdfBytes: bytes,
        pdfTotalPages,
        pdfPreviewPage: 1,
      };
      pageRangeInput.value = '';
      mobileTab.value = 'source';
      await loadPdfPagePreview(1);
      if (base.isAborted(signal) || mySeq !== pickSeq) return;
      base.processing.value = false;
      await maybeAutoRunOcr(mySeq, signal);
    } catch (err: unknown) {
      if (mySeq === pickSeq && base.isCurrentOp(signal)) {
        base.processing.value = false;
      }
      if (
        base.isAborted(signal) ||
        mySeq !== pickSeq ||
        (err instanceof OcrEngineError && err.code === 'CANCELLED')
      ) {
        return;
      }
      handleOcrError(err, 'Could not open this PDF locally.');
    }
  }

  function handleRotate90(): void {
    if (!source.value || base.processing.value) return;
    rotation.value = rotateClockwise90(rotation.value);
    if (cropRect.value) cropRect.value = rotateNormalizedBox90(cropRect.value);
  }

  function handleOverrideGuardrail(): void {
    base.guardrails.acceptOverride();
    if (heavyAssets.state.value === 'ready') void runOcr();
  }

  function handleCancel(): void {
    base.requestCancel();
    ocrRunner.cancel();
    base.processing.value = false;
    base.processingProgress.value = null;
    base.toast.show('OCR cancelled.', 'default');
  }

  function handleTextEdited(nextText: string): void {
    userEditedText = true;
    extractedText.value = nextText;
    refreshDownload(nextText);
    base.session.markDirty();
  }

  const notifyExport = (msg: string): void => {
    base.session.markClean();
    base.toast.show(msg, 'success');
  };
  const handleCopied = (): void => notifyExport('Extracted text copied to clipboard.');
  const handleCopyError = (): void => base.toast.show('Copy blocked by browser.', 'warning');
  const handleDownloaded = (): void => notifyExport(`Downloaded ${base.exportedName.value}.`);

  function handleWipe(): void {
    pickSeq += 1;
    previewLoadSeq += 1;
    previewOp.abort();
    heavyAssets.cancel();
    base.resetBase();
    source.value = null;
    pageRangeInput.value = '';
    rotation.value = 0;
    cropRect.value = null;
    ocrPages.value = null;
    extractedText.value = '';
    userEditedText = false;
  }

  watch(unwrapParagraphs, () => {
    if (ocrPages.value?.length) {
      userEditedText = false;
      rebuildFormattedText();
    } else if (extractedText.value) refreshDownload(extractedText.value);
  });

  watch(exportFormat, () => {
    if (!userEditedText && ocrPages.value?.length) rebuildFormattedText();
    else if (extractedText.value) refreshDownload(extractedText.value);
  });

  watch(pageRangeInput, () => {
    if (source.value?.kind === 'pdf') updateGuardrails();
  });

  base.session.onDispose(() => {
    pickSeq += 1;
    previewLoadSeq += 1;
    previewOp.abort();
  });

  useKeyboardShortcuts(() => [
    base.shortcutsToggleDef(() => source.value !== null),
    plainKeyShortcut('rotate-90', 'r', 'Rotate 90°', handleRotate90),
    {
      ...cmdKeyShortcut('copy-text', 'c', 'Copy extracted text', () => {
        if (!extractedText.value) return;
        void copyTextToClipboard(extractedText.value).then((ok) =>
          ok ? handleCopied() : handleCopyError(),
        );
      }),
      requireEmptySelection: true,
    },
    cmdKeyShortcut('download-text', 's', 'Download extracted text', () => {
      if (base.processing.value || !base.exportedUrl.value) return;
      if (downloadAnchorRef?.value) downloadAnchorRef.value.click();
      else if (base.exportedName.value) {
        triggerBrowserDownload(base.exportedUrl.value, base.exportedName.value);
      }
      handleDownloaded();
    }),
    escapeKeyShortcut(() => {
      if (base.processing.value) handleCancel();
      else if (heavyAssets.state.value === 'downloading') heavyAssets.cancel();
      else if (base.showShortcuts.value) base.showShortcuts.value = false;
      else if (base.mobileInspectorOpen.value) base.mobileInspectorOpen.value = false;
    }, 'Cancel / close panel'),
  ]);

  return {
    ...base,
    OCR_TOTAL_DISPLAY_BYTES,
    heavyAssets,
    source,
    pageRangeInput,
    rotation,
    cropRect,
    grayscaleContrast,
    unwrapParagraphs,
    exportFormat,
    editorFont,
    mobileTab,
    showAdvanced,
    ocrPages,
    extractedText,
    pageSelection,
    pageSelectionError,
    textStats,
    averageConfidence,
    sourceSummary,
    downloadAssetsAndRun,
    runOcr,
    loadPdfPagePreview,
    handleFilesPicked,
    handleRotate90,
    handleOverrideGuardrail,
    handleCancel,
    handleTextEdited,
    handleCopied,
    handleCopyError,
    handleDownloaded,
    handleWipe,
  };
}
