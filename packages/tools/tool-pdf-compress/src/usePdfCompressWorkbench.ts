import { computed, onBeforeUnmount, ref } from 'vue';
import {
  PDF_SIZE_GUARDRAIL_RULE,
  createPdfPagesGuardrailRule,
  detectDeviceProfile,
  evaluateGuardrails,
  formatByteSize,
  getToolById,
  toExactArrayBuffer,
  triggerBrowserDownload,
  type GuardrailPolicy,
  type GuardrailWarning,
} from '@suite/core';
import {
  isPrimaryModifier,
  useKeyboardShortcuts,
  useToast,
  useToolSession,
  useWindowFileIntake,
  type ShortcutDisplayItem,
} from '@suite/ui';
import {
  buildCompressedBatchZip,
  compressPdfDocument,
  inspectPdfForCompression,
  renderPdfFirstPagePreview,
  type PdfCompressionInspection,
} from './pdf-compress-engine.ts';
import {
  buildCompressedPdfName,
  computeCompressionTelemetry,
  getDefaultModeSettings,
  getTargetSizeBytes,
  type CompressionMode,
  type CompressionSettings,
  type CompressionTelemetry,
  type TargetSizePreset,
} from './pdf-compress-utils.ts';
import {
  createQpdfCompactorRunner,
  PdfCompressError,
  type PdfCompressErrorCode,
} from './qpdf-adapter.ts';

export interface PdfQueueItem {
  readonly id: string;
  readonly file: File;
  readonly inputBytes: Uint8Array;
  readonly inspection: PdfCompressionInspection;
  readonly outputName: string;
  originalPreviewUrl: string;
  compressedPreviewUrl: string;
  outputBytes: Uint8Array | null;
  outputUrl: string;
  outputFile: File | null;
  telemetry: CompressionTelemetry | null;
  imagesOptimized: number;
  status: 'pending' | 'processing' | 'done' | 'error';
  errorMessage: string;
}

export const PDF_COMPRESS_SHORTCUTS: readonly ShortcutDisplayItem[] = [
  { keys: '1 / 2 / 3', label: 'Lossless / Balanced / Smallest' },
  { keys: 'Space', label: 'Hold to compare original page 1' },
  { keys: '⌘/Ctrl + S', label: 'Download compressed PDF or ZIP' },
  { keys: 'Esc', label: 'Cancel / close sheet' },
  { keys: '?', label: 'Toggle shortcuts' },
];

export const PDF_COMPRESS_GUARDRAIL_POLICY: GuardrailPolicy = {
  rules: [
    PDF_SIZE_GUARDRAIL_RULE,
    createPdfPagesGuardrailRule(40, 150),
    {
      code: 'PDF_COMPRESS_COUNT',
      metric: 'fileCount',
      mobileLimit: 5,
      desktopLimit: 20,
      formatMessage: (limit) =>
        `Large batch (> ${limit} PDFs) will compress sequentially to protect memory.`,
    },
  ],
};

function isAborted(signal: AbortSignal): boolean {
  return signal.aborted;
}

export function usePdfCompressWorkbench() {
  const tool = getToolById('pdf-compress');
  const session = useToolSession();
  const qpdfRunner = session.manageWorker(createQpdfCompactorRunner());

  const defaults = getDefaultModeSettings('lossless');

  const items = ref<PdfQueueItem[]>([]);
  const activeIndex = ref<number>(0);

  const mode = ref<CompressionMode>(defaults.mode);
  const dpi = ref<number>(defaults.dpi);
  const jpegQuality = ref<number>(defaults.jpegQuality);
  const grayscale = ref<boolean>(defaults.grayscale);
  const stripMetadata = ref<boolean>(defaults.stripMetadata);
  const targetPreset = ref<TargetSizePreset>(defaults.targetPreset);

  const mobileInspectorOpen = ref<boolean>(false);
  const showShortcuts = ref<boolean>(false);
  const processing = ref<boolean>(false);
  const processingProgress = ref<number | null>(null);
  const statusLabel = ref<string>('Compacting PDF locally…');
  const zipBuilding = ref<boolean>(false);

  const guardrailWarnings = ref<readonly GuardrailWarning[]>([]);
  const guardrailAccepted = ref<boolean>(false);
  const intakeErrorMessage = ref<string>('');
  const errorMessage = ref<string>('');
  const errorCode = ref<PdfCompressErrorCode | ''>('');
  const wasmUnavailableOffline = ref<boolean>(false);
  const showDiagnostics = ref<boolean>(false);
  const toast = useToast('success');

  let itemSeq = 0;
  let activeAbort: AbortController | null = null;
  let previewAbort: AbortController | null = null;
  let sliderDebounceTimer: ReturnType<typeof setTimeout> | null = null;

  function cleanupWorkersAndTimers(): void {
    if (sliderDebounceTimer) {
      clearTimeout(sliderDebounceTimer);
      sliderDebounceTimer = null;
    }
    activeAbort?.abort();
    activeAbort = null;
    previewAbort?.abort();
    previewAbort = null;
    qpdfRunner.cancel();
  }

  session.onDispose(() => {
    cleanupWorkersAndTimers();
  });

  const currentSettings = computed<CompressionSettings>(() => ({
    mode: mode.value,
    dpi: dpi.value,
    jpegQuality: jpegQuality.value,
    grayscale: grayscale.value,
    stripMetadata: stripMetadata.value,
    targetPreset: targetPreset.value,
  }));

  const activeItem = computed<PdfQueueItem | null>(() => items.value[activeIndex.value] ?? null);
  const completedItems = computed<readonly PdfQueueItem[]>(() =>
    items.value.filter((it) => it.status === 'done' && it.outputBytes !== null),
  );

  const totalPages = computed<number>(() =>
    items.value.reduce((sum, it) => sum + it.inspection.pageCount, 0),
  );
  const totalOriginalBytes = computed<number>(() =>
    items.value.reduce((sum, it) => sum + it.inputBytes.byteLength, 0),
  );
  const totalOutputBytes = computed<number>(() =>
    completedItems.value.reduce((sum, it) => sum + (it.telemetry?.finalBytes ?? 0), 0),
  );

  const totalTelemetry = computed<CompressionTelemetry | null>(() => {
    if (items.value.length === 0 || completedItems.value.length !== items.value.length) return null;
    return computeCompressionTelemetry(totalOriginalBytes.value, totalOutputBytes.value, {
      targetBytes: getTargetSizeBytes(targetPreset.value),
    });
  });

  const signedItems = computed<readonly PdfQueueItem[]>(() =>
    items.value.filter((it) => it.inspection.hasSignatures),
  );

  const blockedByGuardrail = computed<boolean>(
    () => guardrailWarnings.value.length > 0 && !guardrailAccepted.value,
  );

  const headerSummary = computed<string>(() => {
    const count = items.value.length;
    if (count === 0) return '';
    const filesPart = count === 1 ? '1 PDF' : `${count} PDFs`;
    const pagesPart = totalPages.value === 1 ? '1 page' : `${totalPages.value} pages`;
    const total = totalTelemetry.value;
    if (total) {
      return `${filesPart} · ${pagesPart} · ${formatByteSize(total.originalBytes)} → ${formatByteSize(total.finalBytes)} (${total.percentLabel})`;
    }
    return `${filesPart} · ${pagesPart} · ${formatByteSize(totalOriginalBytes.value)}`;
  });

  function revokeItemOutput(item: PdfQueueItem): void {
    if (item.outputUrl) {
      session.urls.revoke(item.outputUrl);
      item.outputUrl = '';
    }
    if (item.compressedPreviewUrl) {
      session.urls.revoke(item.compressedPreviewUrl);
      item.compressedPreviewUrl = '';
    }
    item.outputBytes = null;
    item.outputFile = null;
    item.telemetry = null;
    item.imagesOptimized = 0;
  }

  function revokeAllItems(): void {
    for (const item of items.value) {
      if (item.originalPreviewUrl) {
        session.urls.revoke(item.originalPreviewUrl);
      }
      revokeItemOutput(item);
    }
    items.value = [];
    activeIndex.value = 0;
  }

  function evaluateCurrentGuardrails(): void {
    const maxFileBytes = items.value.reduce(
      (max, it) => Math.max(max, it.inputBytes.byteLength),
      0,
    );
    const maxPages = items.value.reduce((max, it) => Math.max(max, it.inspection.pageCount), 0);
    const check = evaluateGuardrails(PDF_COMPRESS_GUARDRAIL_POLICY, {
      device: detectDeviceProfile(),
      totalBytes: maxFileBytes,
      pageCount: Math.max(maxPages, totalPages.value),
      fileCount: items.value.length,
    });
    guardrailWarnings.value = check.softWarnings;
    guardrailAccepted.value = !check.hasSoftWarning;
  }

  async function renderPreviewsForActiveItem(): Promise<void> {
    const item = activeItem.value;
    if (!item) return;

    previewAbort?.abort();
    previewAbort = new AbortController();
    const signal = previewAbort.signal;
    const isMobile = detectDeviceProfile().isMobile;

    try {
      if (!item.originalPreviewUrl) {
        const origBlob = await renderPdfFirstPagePreview(item.inputBytes, { isMobile, signal });
        if (origBlob && !signal.aborted) {
          item.originalPreviewUrl = session.urls.create(origBlob);
        }
      }
      if (item.outputBytes && !item.compressedPreviewUrl && !isAborted(signal)) {
        const compBlob = await renderPdfFirstPagePreview(item.outputBytes, { isMobile, signal });
        if (compBlob && !isAborted(signal)) {
          item.compressedPreviewUrl = session.urls.create(compBlob);
        }
      }
    } catch {
      // Preview rendering is best-effort and never blocks compression/export
    }
  }

  async function compressAllItems(): Promise<void> {
    if (items.value.length === 0 || blockedByGuardrail.value) return;

    if (sliderDebounceTimer) {
      clearTimeout(sliderDebounceTimer);
      sliderDebounceTimer = null;
    }

    activeAbort?.abort();
    qpdfRunner.cancel();
    const controller = new AbortController();
    activeAbort = controller;

    processing.value = true;
    processingProgress.value = 0;
    errorMessage.value = '';
    errorCode.value = '';
    wasmUnavailableOffline.value = false;

    const settings = currentSettings.value;
    const device = detectDeviceProfile();
    const total = items.value.length;

    try {
      for (let i = 0; i < total; i += 1) {
        if (controller.signal.aborted) break;
        const item = items.value[i];
        if (!item) continue;

        revokeItemOutput(item);
        item.status = 'processing';
        item.errorMessage = '';
        statusLabel.value =
          total === 1
            ? `Compressing (${settings.mode}) locally…`
            : `Compressing PDF ${i + 1} of ${total}…`;

        try {
          const result = await compressPdfDocument(item.inputBytes, settings, {
            compactPdf: (bytes, opts) => qpdfRunner.compact(bytes, opts),
            device,
            signal: controller.signal,
            onProgress: (pct) => {
              const overall = Math.round(((i + pct / 100) / total) * 100);
              processingProgress.value = Math.min(99, overall);
            },
          });

          if (isAborted(controller.signal)) break;

          const blob = new Blob([toExactArrayBuffer(result.outputBytes)], {
            type: 'application/pdf',
          });
          item.outputBytes = result.outputBytes;
          item.outputUrl = session.urls.create(blob);
          item.outputFile = new File([blob], item.outputName, { type: 'application/pdf' });
          item.telemetry = result.telemetry;
          item.imagesOptimized = result.imagesOptimized;
          item.status = 'done';
        } catch (error: unknown) {
          if (isAborted(controller.signal)) break;
          if (error instanceof PdfCompressError && error.code === 'CANCELLED') {
            item.status = 'pending';
            break;
          }
          if (error instanceof PdfCompressError && error.code === 'WASM_UNAVAILABLE') {
            item.status = 'error';
            item.errorMessage = error.message;
            wasmUnavailableOffline.value = true;
            errorCode.value = error.code;
            break;
          }

          const message =
            error instanceof Error ? error.message : 'Could not compress this PDF locally.';
          item.status = 'error';
          item.errorMessage = message;
          errorMessage.value = message;
          errorCode.value = error instanceof PdfCompressError ? error.code : 'PROCESSING_FAILED';
        }
      }
    } finally {
      if (activeAbort === controller) {
        activeAbort = null;
        processing.value = false;
        processingProgress.value = null;
      }
    }

    if (!controller.signal.aborted && activeItem.value?.status === 'done') {
      void renderPreviewsForActiveItem();
    }
  }

  function scheduleRecompress(): void {
    if (items.value.length === 0) return;
    if (sliderDebounceTimer) {
      clearTimeout(sliderDebounceTimer);
    }
    sliderDebounceTimer = setTimeout(() => {
      sliderDebounceTimer = null;
      void compressAllItems();
    }, 180);
  }

  function onModeChange(next: CompressionMode): void {
    mode.value = next;
    const preset = getDefaultModeSettings(next);
    dpi.value = preset.dpi;
    jpegQuality.value = preset.jpegQuality;
    if (next === 'lossless') {
      grayscale.value = false;
    }
    void compressAllItems();
  }

  function onTargetPresetChange(next: TargetSizePreset): void {
    targetPreset.value = next;
    if (next !== 'none' && mode.value === 'lossless') {
      mode.value = 'balanced';
      const balanced = getDefaultModeSettings('balanced');
      dpi.value = balanced.dpi;
      jpegQuality.value = balanced.jpegQuality;
    }
    void compressAllItems();
  }

  function onDpiChange(next: number): void {
    dpi.value = next;
    scheduleRecompress();
  }

  function onQualityChange(next: number): void {
    jpegQuality.value = next;
    scheduleRecompress();
  }

  function onGrayscaleChange(next: boolean): void {
    grayscale.value = next;
    void compressAllItems();
  }

  function onStripMetadataChange(next: boolean): void {
    stripMetadata.value = next;
    void compressAllItems();
  }

  async function handleFilesPicked(files: File[]): Promise<void> {
    if (files.length === 0) return;

    intakeErrorMessage.value = '';
    errorMessage.value = '';
    errorCode.value = '';
    wasmUnavailableOffline.value = false;

    const added: PdfQueueItem[] = [];
    const rejectedMessages: string[] = [];
    for (const file of files) {
      const raw = new Uint8Array(await file.arrayBuffer());
      try {
        const inspection = await inspectPdfForCompression(raw);
        itemSeq += 1;
        added.push({
          id: `pdf-${itemSeq}`,
          file,
          inputBytes: raw,
          inspection,
          outputName: buildCompressedPdfName(file.name),
          originalPreviewUrl: '',
          compressedPreviewUrl: '',
          outputBytes: null,
          outputUrl: '',
          outputFile: null,
          telemetry: null,
          imagesOptimized: 0,
          status: 'pending',
          errorMessage: '',
        });
      } catch (error: unknown) {
        if (error instanceof PdfCompressError) {
          errorCode.value = error.code;
          rejectedMessages.push(`${file.name}: ${error.message}`);
        } else {
          errorCode.value = 'INVALID_PDF';
          rejectedMessages.push(`${file.name}: Could not read this PDF file.`);
        }
      }
    }

    if (rejectedMessages.length > 0) {
      intakeErrorMessage.value = rejectedMessages[0] ?? 'Some dropped files were skipped.';
      if (added.length === 0) {
        errorMessage.value = intakeErrorMessage.value;
      }
    }

    if (added.length === 0) return;

    const hadItems = items.value.length > 0;
    items.value = [...items.value, ...added];
    if (!hadItems) {
      activeIndex.value = 0;
    }
    session.markDirty();
    evaluateCurrentGuardrails();

    if (!blockedByGuardrail.value) {
      await compressAllItems();
    }
  }

  function onAddInputChange(event: Event): void {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || !input.files) return;
    const picked = Array.from(input.files);
    input.value = '';
    void handleFilesPicked(picked);
  }

  function selectItem(index: number): void {
    if (index < 0 || index >= items.value.length) return;
    activeIndex.value = index;
    void renderPreviewsForActiveItem();
  }

  function removeItem(index: number): void {
    const target = items.value[index];
    if (!target) return;
    if (target.originalPreviewUrl) {
      session.urls.revoke(target.originalPreviewUrl);
    }
    revokeItemOutput(target);
    items.value = items.value.filter((_, i) => i !== index);
    if (items.value.length === 0) {
      resetAll();
      return;
    }
    if (activeIndex.value >= items.value.length) {
      activeIndex.value = items.value.length - 1;
    }
    evaluateCurrentGuardrails();
    void renderPreviewsForActiveItem();
  }

  function cancelActiveProcessing(): void {
    cleanupWorkersAndTimers();
    processing.value = false;
    processingProgress.value = null;
    toast.show('Compression cancelled', 'default');
  }

  function acceptGuardrailOverride(): void {
    guardrailAccepted.value = true;
    void compressAllItems();
  }

  async function downloadBatchZip(): Promise<void> {
    const ready = completedItems.value;
    if (ready.length === 0 || zipBuilding.value) return;

    zipBuilding.value = true;
    try {
      const entries = ready
        .filter((it): it is PdfQueueItem & { outputBytes: Uint8Array } => it.outputBytes !== null)
        .map((it) => ({ name: it.outputName, bytes: it.outputBytes }));
      const zipBlob = await buildCompressedBatchZip(entries);
      const url = session.urls.create(zipBlob);
      triggerBrowserDownload(url, 'compressed-pdfs.zip');
      session.markClean();
      toast.show(`Downloaded ${entries.length} PDFs (.zip)`, 'success');
    } catch {
      errorCode.value = 'PROCESSING_FAILED';
      errorMessage.value = 'Could not package compressed PDFs into a ZIP archive.';
    } finally {
      zipBuilding.value = false;
    }
  }

  function markExportDownloaded(): void {
    session.markClean();
    toast.show('Compressed PDF downloaded', 'success');
  }

  function markExportShared(): void {
    session.markClean();
    toast.show('Compressed PDF shared', 'success');
  }

  function triggerPrimaryExport(): void {
    if (completedItems.value.length > 1) {
      void downloadBatchZip();
      return;
    }
    const item = activeItem.value;
    if (item?.outputUrl) {
      triggerBrowserDownload(item.outputUrl, item.outputName);
      markExportDownloaded();
    }
  }

  function resetAll(): void {
    cleanupWorkersAndTimers();
    revokeAllItems();
    processing.value = false;
    processingProgress.value = null;
    guardrailWarnings.value = [];
    guardrailAccepted.value = false;
    intakeErrorMessage.value = '';
    errorMessage.value = '';
    errorCode.value = '';
    wasmUnavailableOffline.value = false;
    showDiagnostics.value = false;
    mobileInspectorOpen.value = false;
    session.reset();
  }

  useKeyboardShortcuts(() => [
    {
      id: 'mode-lossless',
      keys: '1',
      label: 'Lossless mode',
      match: (event) =>
        items.value.length > 0 &&
        !processing.value &&
        event.key === '1' &&
        !isPrimaryModifier(event) &&
        !event.altKey,
      handler: () => onModeChange('lossless'),
    },
    {
      id: 'mode-balanced',
      keys: '2',
      label: 'Balanced mode',
      match: (event) =>
        items.value.length > 0 &&
        !processing.value &&
        event.key === '2' &&
        !isPrimaryModifier(event) &&
        !event.altKey,
      handler: () => onModeChange('balanced'),
    },
    {
      id: 'mode-smallest',
      keys: '3',
      label: 'Smallest mode',
      match: (event) =>
        items.value.length > 0 &&
        !processing.value &&
        event.key === '3' &&
        !isPrimaryModifier(event) &&
        !event.altKey,
      handler: () => onModeChange('smallest'),
    },
    {
      id: 'export',
      keys: '⌘/Ctrl + S',
      label: 'Download compressed PDF or ZIP',
      allowInInput: true,
      match: (event) =>
        completedItems.value.length > 0 &&
        isPrimaryModifier(event) &&
        event.key.toLowerCase() === 's',
      handler: () => triggerPrimaryExport(),
    },
    {
      id: 'escape',
      keys: 'Esc',
      label: 'Cancel / close sheet',
      allowInInput: true,
      match: (event) =>
        event.key === 'Escape' &&
        (processing.value || mobileInspectorOpen.value || showShortcuts.value),
      handler: () => {
        if (processing.value) {
          cancelActiveProcessing();
        } else {
          mobileInspectorOpen.value = false;
          showShortcuts.value = false;
        }
      },
    },
    {
      id: 'shortcuts',
      keys: '?',
      label: 'Toggle shortcuts',
      match: (event) => event.key === '?',
      handler: () => {
        showShortcuts.value = !showShortcuts.value;
      },
    },
  ]);

  useWindowFileIntake({
    canDropFiles: () => items.value.length === 0 && !processing.value,
    onDropFiles: (files) => {
      void handleFilesPicked(files);
    },
  });

  onBeforeUnmount(() => {
    cleanupWorkersAndTimers();
  });

  return {
    tool,
    shortcutsList: PDF_COMPRESS_SHORTCUTS,
    items,
    activeIndex,
    mode,
    dpi,
    jpegQuality,
    grayscale,
    stripMetadata,
    targetPreset,
    mobileInspectorOpen,
    showShortcuts,
    processing,
    processingProgress,
    statusLabel,
    zipBuilding,
    guardrailWarnings,
    guardrailAccepted,
    intakeErrorMessage,
    errorMessage,
    errorCode,
    wasmUnavailableOffline,
    showDiagnostics,
    toast,
    activeItem,
    completedItems,
    totalOriginalBytes,
    signedItems,
    blockedByGuardrail,
    headerSummary,
    compressAllItems,
    onModeChange,
    onTargetPresetChange,
    onDpiChange,
    onQualityChange,
    onGrayscaleChange,
    onStripMetadataChange,
    handleFilesPicked,
    onAddInputChange,
    selectItem,
    removeItem,
    cancelActiveProcessing,
    acceptGuardrailOverride,
    downloadBatchZip,
    markExportDownloaded,
    markExportShared,
    resetAll,
  };
}
