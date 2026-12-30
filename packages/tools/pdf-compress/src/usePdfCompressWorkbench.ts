import { computed, ref, shallowRef } from 'vue';
import {
  PDF_SIZE_GUARDRAIL_RULE,
  createAbortableOp,
  createPdfPagesGuardrailRule,
  detectDeviceProfile,
  formatByteSize,
  nextLocalId,
  toExactArrayBuffer,
  triggerBrowserDownload,
  type GuardrailPolicy,
} from '@tools/core';
import {
  cmdKeyShortcut,
  escapeKeyShortcut,
  plainKeyShortcut,
  useKeyboardShortcuts,
  useWorkbenchBase,
  type ShortcutDisplayItem,
} from '@tools/ui';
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
import { createQpdfCompactorRunner, PdfCompressError } from './qpdf-adapter.ts';

export type PdfQueueItem = {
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
};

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

export function usePdfCompressWorkbench() {
  const items = ref<PdfQueueItem[]>([]);
  const activeIndex = ref(0);
  const settings = shallowRef<CompressionSettings>(getDefaultModeSettings('lossless'));
  const zipBuilding = ref(false);
  const intakeErrorMessage = ref('');
  const wasmUnavailableOffline = ref(false);

  const base = useWorkbenchBase({
    toolId: 'pdf-compress',
    guardrailPolicy: PDF_COMPRESS_GUARDRAIL_POLICY,
    defaultStatus: 'Compacting PDF locally…',
    intake: {
      canDropFiles: () => items.value.length === 0 && !base.processing.value,
      onDropFiles: (files) => void handleFilesPicked(files),
    },
  });

  const qpdf = base.session.manageWorker(createQpdfCompactorRunner());
  const previewOp = createAbortableOp();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clearTimer = (): void => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const stopWork = (): void => {
    clearTimer();
    base.requestCancel();
    previewOp.abort();
    qpdf.cancel();
  };
  base.session.onDispose(stopWork);

  const activeItem = computed(() => items.value[activeIndex.value] ?? null);
  const completedItems = computed(() =>
    items.value.filter((it) => it.status === 'done' && it.outputBytes !== null),
  );
  const totalPages = computed(() => items.value.reduce((s, it) => s + it.inspection.pageCount, 0));
  const totalOriginalBytes = computed(() =>
    items.value.reduce((s, it) => s + it.inputBytes.byteLength, 0),
  );
  const signedItems = computed(() => items.value.filter((it) => it.inspection.hasSignatures));

  const headerSummary = computed(() => {
    const n = items.value.length;
    if (n === 0) return '';
    const head = `${n === 1 ? '1 PDF' : `${n} PDFs`} · ${totalPages.value === 1 ? '1 page' : `${totalPages.value} pages`}`;
    if (completedItems.value.length !== n)
      return `${head} · ${formatByteSize(totalOriginalBytes.value)}`;
    const out = completedItems.value.reduce((s, it) => s + (it.telemetry?.finalBytes ?? 0), 0);
    const t = computeCompressionTelemetry(totalOriginalBytes.value, out, {
      targetBytes: getTargetSizeBytes(settings.value.targetPreset),
    });
    return `${head} · ${formatByteSize(t.originalBytes)} → ${formatByteSize(t.finalBytes)} (${t.percentLabel})`;
  });

  function revokeOutput(it: PdfQueueItem): void {
    if (it.outputUrl) base.session.urls.revoke(it.outputUrl);
    if (it.compressedPreviewUrl) base.session.urls.revoke(it.compressedPreviewUrl);
    Object.assign(it, {
      outputUrl: '',
      compressedPreviewUrl: '',
      outputBytes: null,
      outputFile: null,
      telemetry: null,
      imagesOptimized: 0,
    });
  }

  function evaluateGuardrails(): void {
    base.guardrails.evaluate({
      totalBytes: items.value.reduce((m, it) => Math.max(m, it.inputBytes.byteLength), 0),
      pageCount: Math.max(
        items.value.reduce((m, it) => Math.max(m, it.inspection.pageCount), 0),
        totalPages.value,
      ),
      fileCount: items.value.length,
    });
  }

  async function renderActivePreviews(): Promise<void> {
    const it = activeItem.value;
    if (!it) return;
    const signal = previewOp.begin();
    const isMobile = detectDeviceProfile().isMobile;
    const stale = (): boolean => previewOp.signal() !== signal || signal.aborted;
    try {
      if (!it.originalPreviewUrl) {
        const b = await renderPdfFirstPagePreview(it.inputBytes, { isMobile, signal });
        if (b && !stale()) it.originalPreviewUrl = base.session.urls.create(b);
      }
      if (it.outputBytes && !it.compressedPreviewUrl && !stale()) {
        const b = await renderPdfFirstPagePreview(it.outputBytes, { isMobile, signal });
        if (b && !stale()) it.compressedPreviewUrl = base.session.urls.create(b);
      }
    } catch {
      // best-effort preview
    }
  }

  async function compressAllItems(): Promise<void> {
    if (items.value.length === 0 || base.guardrails.isBlocked.value) return;
    clearTimer();
    qpdf.cancel();
    const signal = base.beginOp();
    base.processing.value = true;
    base.processingProgress.value = 0;
    base.clearError();
    wasmUnavailableOffline.value = false;

    const activeSettings = settings.value;
    const device = detectDeviceProfile();
    const total = items.value.length;

    try {
      for (const [i, it] of items.value.entries()) {
        if (base.isAborted(signal)) break;
        revokeOutput(it);
        it.status = 'processing';
        it.errorMessage = '';
        base.statusLabel.value =
          total === 1
            ? `Compressing (${activeSettings.mode}) locally…`
            : `Compressing PDF ${i + 1} of ${total}…`;
        try {
          const res = await compressPdfDocument(it.inputBytes, activeSettings, {
            compactPdf: (bytes, opts) => qpdf.compact(bytes, opts),
            device,
            signal,
            onProgress: (p) => {
              base.processingProgress.value = Math.min(
                99,
                Math.round(((i + p / 100) / total) * 100),
              );
            },
          });
          if (base.isAborted(signal)) break;
          const blob = new Blob([toExactArrayBuffer(res.outputBytes)], { type: 'application/pdf' });
          Object.assign(it, {
            outputBytes: res.outputBytes,
            outputUrl: base.session.urls.create(blob),
            outputFile: new File([blob], it.outputName, { type: 'application/pdf' }),
            telemetry: res.telemetry,
            imagesOptimized: res.imagesOptimized,
            status: 'done' as const,
          });
        } catch (err: unknown) {
          if (base.isAborted(signal)) break;
          if (err instanceof PdfCompressError && err.code === 'CANCELLED') {
            it.status = 'pending';
            break;
          }
          if (err instanceof PdfCompressError && err.code === 'WASM_UNAVAILABLE') {
            Object.assign(it, { status: 'error' as const, errorMessage: err.message });
            wasmUnavailableOffline.value = true;
            base.errorCode.value = err.code;
            break;
          }
          const msg = err instanceof Error ? err.message : 'Could not compress this PDF locally.';
          Object.assign(it, { status: 'error' as const, errorMessage: msg });
          base.setError(msg, err instanceof PdfCompressError ? err.code : 'PROCESSING_FAILED');
        }
      }
    } finally {
      if (!signal.aborted) {
        base.processing.value = false;
        base.processingProgress.value = null;
      }
    }
    if (!base.isAborted(signal) && activeItem.value?.status === 'done') void renderActivePreviews();
  }

  function patchSettings(patch: Partial<CompressionSettings>, debounce = false): void {
    settings.value = { ...settings.value, ...patch };
    if (!debounce) {
      void compressAllItems();
      return;
    }
    if (items.value.length === 0) return;
    clearTimer();
    timer = setTimeout(() => {
      timer = null;
      void compressAllItems();
    }, 180);
  }

  function onModeChange(next: CompressionMode): void {
    const p = getDefaultModeSettings(next);
    patchSettings({
      mode: next,
      dpi: p.dpi,
      jpegQuality: p.jpegQuality,
      grayscale: next === 'lossless' ? false : settings.value.grayscale,
    });
  }

  function onTargetPresetChange(next: TargetSizePreset): void {
    const b = getDefaultModeSettings('balanced');
    patchSettings(
      next !== 'none' && settings.value.mode === 'lossless'
        ? { targetPreset: next, mode: 'balanced', dpi: b.dpi, jpegQuality: b.jpegQuality }
        : { targetPreset: next },
    );
  }

  async function handleFilesPicked(files: File[]): Promise<void> {
    if (files.length === 0) return;
    intakeErrorMessage.value = '';
    base.clearError();
    wasmUnavailableOffline.value = false;

    const added: PdfQueueItem[] = [];
    const rejected: string[] = [];
    for (const file of files) {
      const raw = new Uint8Array(await file.arrayBuffer());
      try {
        added.push({
          id: nextLocalId('pdf'),
          file,
          inputBytes: raw,
          inspection: await inspectPdfForCompression(raw),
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
      } catch (err: unknown) {
        base.errorCode.value = err instanceof PdfCompressError ? err.code : 'INVALID_PDF';
        rejected.push(
          `${file.name}: ${err instanceof PdfCompressError ? err.message : 'Could not read this PDF file.'}`,
        );
      }
    }
    if (rejected.length > 0) {
      intakeErrorMessage.value = rejected[0] ?? 'Some dropped files were skipped.';
      if (added.length === 0) base.errorMessage.value = intakeErrorMessage.value;
    }
    if (added.length === 0) return;
    const wasEmpty = items.value.length === 0;
    items.value = [...items.value, ...added];
    if (wasEmpty) activeIndex.value = 0;
    base.session.markDirty();
    evaluateGuardrails();
    if (!base.guardrails.isBlocked.value) await compressAllItems();
  }

  function onAddInputChange(event: Event): void {
    const inp = event.target;
    if (!(inp instanceof HTMLInputElement) || !inp.files) return;
    const picked = Array.from(inp.files);
    inp.value = '';
    void handleFilesPicked(picked);
  }

  function selectItem(idx: number): void {
    if (idx < 0 || idx >= items.value.length) return;
    activeIndex.value = idx;
    void renderActivePreviews();
  }

  function removeItem(idx: number): void {
    const target = items.value[idx];
    if (!target) return;
    if (target.originalPreviewUrl) base.session.urls.revoke(target.originalPreviewUrl);
    revokeOutput(target);
    items.value = items.value.filter((_, i) => i !== idx);
    if (items.value.length === 0) {
      resetAll();
      return;
    }
    activeIndex.value = Math.min(activeIndex.value, items.value.length - 1);
    evaluateGuardrails();
    void renderActivePreviews();
  }

  function cancelActiveProcessing(): void {
    stopWork();
    base.processing.value = false;
    base.processingProgress.value = null;
    base.toast.show('Compression cancelled', 'default');
  }

  function markExported(verb: 'downloaded' | 'shared'): void {
    base.session.markClean();
    base.toast.show(`Compressed PDF ${verb}`, 'success');
  }

  async function downloadBatchZip(): Promise<void> {
    const ready = completedItems.value;
    if (ready.length === 0 || zipBuilding.value) return;
    zipBuilding.value = true;
    try {
      const entries = ready
        .filter((it): it is PdfQueueItem & { outputBytes: Uint8Array } => it.outputBytes !== null)
        .map((it) => ({ name: it.outputName, bytes: it.outputBytes }));
      triggerBrowserDownload(
        base.session.urls.create(await buildCompressedBatchZip(entries)),
        'compressed-pdfs.zip',
      );
      base.session.markClean();
      base.toast.show(`Downloaded ${entries.length} PDFs (.zip)`, 'success');
    } catch {
      base.setError('Could not package compressed PDFs into a ZIP archive.', 'PROCESSING_FAILED');
    } finally {
      zipBuilding.value = false;
    }
  }

  function resetAll(): void {
    stopWork();
    for (const it of items.value) {
      if (it.originalPreviewUrl) base.session.urls.revoke(it.originalPreviewUrl);
      revokeOutput(it);
    }
    items.value = [];
    activeIndex.value = 0;
    intakeErrorMessage.value = '';
    wasmUnavailableOffline.value = false;
    base.resetBase();
  }

  useKeyboardShortcuts(() => [
    ...(items.value.length > 0 && !base.processing.value
      ? (
          [
            ['1', 'lossless', 'Lossless mode'],
            ['2', 'balanced', 'Balanced mode'],
            ['3', 'smallest', 'Smallest mode'],
          ] as const
        ).map(([k, m, l]) => plainKeyShortcut(`mode-${m}`, k, l, () => onModeChange(m)))
      : []),
    ...(completedItems.value.length > 0
      ? [
          cmdKeyShortcut('export', 's', 'Download compressed PDF or ZIP', () => {
            if (completedItems.value.length > 1) void downloadBatchZip();
            else if (activeItem.value?.outputUrl) {
              triggerBrowserDownload(activeItem.value.outputUrl, activeItem.value.outputName);
              markExported('downloaded');
            }
          }),
        ]
      : []),
    ...(base.processing.value || base.mobileInspectorOpen.value || base.showShortcuts.value
      ? [
          escapeKeyShortcut(() => {
            if (base.processing.value) cancelActiveProcessing();
            else [base.mobileInspectorOpen.value, base.showShortcuts.value] = [false, false];
          }, 'Cancel / close sheet'),
        ]
      : []),
    base.shortcutsToggleDef(() => items.value.length > 0),
  ]);

  return {
    ...base,
    shortcutsList: PDF_COMPRESS_SHORTCUTS,
    items,
    activeIndex,
    settings,
    zipBuilding,
    intakeErrorMessage,
    wasmUnavailableOffline,
    activeItem,
    completedItems,
    totalOriginalBytes,
    signedItems,
    headerSummary,
    compressAllItems,
    patchSettings,
    onModeChange,
    onTargetPresetChange,
    handleFilesPicked,
    onAddInputChange,
    selectItem,
    removeItem,
    cancelActiveProcessing,
    acceptGuardrailOverride: () => {
      base.guardrails.acceptOverride();
      void compressAllItems();
    },
    downloadBatchZip,
    markExported,
    resetAll,
  };
}
