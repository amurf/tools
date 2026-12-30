import { computed, onBeforeUnmount, ref, shallowRef, watch, type ShallowRef } from 'vue';
import { BYTES_PER_MB, detectDeviceProfile, nextLocalId, type GuardrailPolicy } from '@tools/core';
import {
  cmdKeyShortcut,
  escapeKeyShortcut,
  useKeyboardShortcuts,
  useWorkbenchBase,
  type SegmentedOption,
  type ShortcutDisplayItem,
  type WorkbenchBaseController,
} from '@tools/ui';
import type { ImageCodecRunner } from '@tools/engine-image';
import {
  buildCompressedFilename,
  createPendingCompressItem,
  formatByteSavings,
  makeUniqueZipNames,
  QUALITY_PRESET_VALUES,
  resolveOutputFormat,
  type CompressQueueItem,
  type OutputFormatChoice,
  type QualityPreset,
} from './compress-utils.ts';

export const COMPRESS_GUARDRAIL_POLICY: GuardrailPolicy = {
  rules: [
    {
      code: 'COMPRESS_COUNT',
      metric: 'fileCount',
      mobileLimit: 20,
      desktopLimit: 50,
      formatMessage: (limit) =>
        `Large batch (> ${limit} images) will process one at a time and may take a moment.`,
    },
    {
      code: 'COMPRESS_TOTAL_SIZE',
      metric: 'totalBytes',
      mobileLimit: 50 * BYTES_PER_MB,
      desktopLimit: 250 * BYTES_PER_MB,
      formatMessage: (_limit, isMobile) =>
        `Large total batch size (> ${isMobile ? '50 MB' : '250 MB'}) may pressure browser memory.`,
    },
  ],
  canvasFatal: 'mobile-ios-pixel-limit',
};

export const COMPRESS_FORMAT_OPTIONS: readonly SegmentedOption[] = [
  { value: 'keep', label: 'Keep' },
  { value: 'jpeg', label: 'JPEG' },
  { value: 'png', label: 'PNG' },
  { value: 'webp', label: 'WebP' },
];

export const COMPRESS_PRESET_OPTIONS: readonly SegmentedOption[] = [
  { value: 'small', label: 'Small' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'high', label: 'High' },
];

export const COMPRESS_SHORTCUTS: readonly ShortcutDisplayItem[] = [
  { keys: 'Space', label: 'Hold to compare original' },
  { keys: '⌘/Ctrl + S', label: 'Download active image' },
  { keys: 'Esc', label: 'Close sheet / cancel' },
  { keys: '?', label: 'Toggle shortcuts' },
];

export interface UseCompressWorkbenchOptions {
  readonly downloadAnchorRef?: ShallowRef<HTMLAnchorElement | null>;
}

const parsePosInt = (raw: string): number | null => {
  const n = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
};

export function useCompressWorkbench(options: UseCompressWorkbenchOptions = {}) {
  const downloadAnchorRef = options.downloadAnchorRef ?? shallowRef<HTMLAnchorElement | null>(null);
  const wb: WorkbenchBaseController = useWorkbenchBase({
    toolId: 'compress',
    guardrailPolicy: COMPRESS_GUARDRAIL_POLICY,
    defaultStatus: 'Optimizing locally…',
    toastTone: 'default',
    intake: {
      canDropFiles: () => !wb.processing.value,
      onDropFiles: (files) => void handleFilesPicked(files),
      canPaste: () => !wb.processing.value,
      pasteMimePrefix: 'image/',
      onPasteFiles: (files) => void handleFilesPicked(files),
    },
  });

  let codecRunner: ImageCodecRunner | null = null;
  let qualityTimer: ReturnType<typeof setTimeout> | null = null;
  const clearQualityTimer = (): void => {
    if (qualityTimer !== null) clearTimeout(qualityTimer);
    qualityTimer = null;
  };
  wb.session.onDispose(() => {
    clearQualityTimer();
    codecRunner = null;
  });

  const items = ref<CompressQueueItem[]>([]);
  const activeIndex = ref(0);
  const formatChoice = ref<OutputFormatChoice>('keep');
  const quality = ref(QUALITY_PRESET_VALUES.balanced);
  const maxWidthStr = ref('');
  const maxHeightStr = ref('');
  const showAdvanced = ref(false);
  const fatalGuardrailMessage = ref('');
  const unavailableOfflineFormats = ref<string[]>([]);
  const nativeFallbackNotice = ref(false);
  const zipBuilding = ref(false);

  const activeItem = computed(() => items.value[activeIndex.value] ?? null);
  const completedItems = computed(() =>
    items.value.filter((it) => it.status === 'done' && it.outputBlob !== null),
  );
  const totalOriginalBytes = computed(() => items.value.reduce((s, it) => s + it.file.size, 0));
  const totalSavings = computed(() => {
    const out = completedItems.value.reduce((s, it) => s + it.outputBytes, 0);
    return items.value.length > 1 && out > 0
      ? formatByteSavings(totalOriginalBytes.value, out)
      : null;
  });
  const activePreset = computed<QualityPreset>(() =>
    quality.value <= 66 ? 'small' : quality.value <= 84 ? 'balanced' : 'high',
  );
  const activeSavings = computed(() => {
    const it = activeItem.value;
    return it && it.outputBytes > 0 ? formatByteSavings(it.file.size, it.outputBytes) : null;
  });
  const blockedByGuardrail = computed(
    () => Boolean(fatalGuardrailMessage.value) || wb.guardrails.isBlocked.value,
  );

  function setFormatChoice(next: string): void {
    if (next === 'keep' || next === 'jpeg' || next === 'png' || next === 'webp') {
      formatChoice.value = next;
      void compressAllItems();
    }
  }

  function setPreset(next: string): void {
    if (next === 'small' || next === 'balanced' || next === 'high') {
      clearQualityTimer();
      quality.value = QUALITY_PRESET_VALUES[next];
    }
  }

  async function handleFilesPicked(files: File[]): Promise<void> {
    if (files.length === 0) return;
    wb.clearError();
    fatalGuardrailMessage.value = '';
    unavailableOfflineFormats.value = [];

    wb.guardrails.evaluate({
      fileCount: items.value.length + files.length,
      totalBytes: totalOriginalBytes.value + files.reduce((s, f) => s + f.size, 0),
    });

    for (const file of files) {
      items.value.push(
        createPendingCompressItem(nextLocalId('img'), file, wb.session.urls.create(file)),
      );
    }
    if (activeIndex.value >= items.value.length) activeIndex.value = 0;
    if (!blockedByGuardrail.value) await compressAllItems();
  }

  async function compressAllItems(): Promise<void> {
    if (items.value.length === 0 || blockedByGuardrail.value) return;
    clearQualityTimer();
    codecRunner?.cancel();
    wb.clearExport();

    const signal = wb.beginOp();
    wb.processing.value = true;
    wb.processingProgress.value = 0;
    wb.clearError();
    nativeFallbackNotice.value = false;

    const maxWidth = parsePosInt(maxWidthStr.value);
    const maxHeight = parsePosInt(maxHeightStr.value);
    const device = detectDeviceProfile();
    const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
    const total = items.value.length;
    let failedCount = 0;

    try {
      const { ImageEngineError, createImageCodecRunner, decodeImageToRgba } =
        await import('@tools/engine-image');
      if (wb.isAborted(signal)) return;
      codecRunner ??= wb.session.manageWorker(createImageCodecRunner());

      for (const [i, item] of items.value.entries()) {
        if (wb.isAborted(signal)) return;
        item.status = 'processing';
        item.errorMessage = '';
        wb.statusLabel.value = `Optimizing ${i + 1} of ${total}…`;

        const format = resolveOutputFormat(formatChoice.value, item.file.type, item.file.name);
        const fmtLabel = format.toUpperCase();

        try {
          const decoded = await decodeImageToRgba(item.file, {
            maxWidth,
            maxHeight,
            device,
            autoClampMobile: false,
            rejectOverIosCanvasLimit: true,
          });
          if (wb.isAborted(signal)) return;

          const encoded = await codecRunner.encode({
            rgba: decoded.rgba,
            width: decoded.width,
            height: decoded.height,
            format,
            quality: quality.value,
            allowNativeFallback: isOffline,
          });
          if (wb.isAborted(signal)) return;

          if (item.outputUrl) wb.session.urls.revoke(item.outputUrl);
          const outputName = buildCompressedFilename(item.file.name, format);
          Object.assign(item, {
            outputUrl: wb.session.urls.create(encoded.blob),
            outputBlob: encoded.blob,
            outputFile: new File([encoded.blob], outputName, { type: encoded.mime }),
            outputName,
            outputBytes: encoded.bytes.byteLength,
            outputWidth: encoded.width,
            outputHeight: encoded.height,
            outputMime: encoded.mime,
            usedNativeFallback: encoded.usedNativeFallback,
            status: 'done' as const,
          });
          if (encoded.usedNativeFallback) nativeFallbackNotice.value = true;
        } catch (err: unknown) {
          if (wb.isAborted(signal)) return;
          if (err instanceof ImageEngineError) {
            if (err.code === 'CANCELLED') return;
            Object.assign(item, { status: 'error' as const, errorMessage: err.message });
            if (err.code === 'CANVAS_LIMIT_EXCEEDED') {
              fatalGuardrailMessage.value = err.message;
              return;
            }
            if (
              err.code === 'WASM_UNAVAILABLE' &&
              !unavailableOfflineFormats.value.includes(fmtLabel)
            ) {
              unavailableOfflineFormats.value = [...unavailableOfflineFormats.value, fmtLabel];
            }
            wb.setError(err.message, err.code);
          } else {
            const msg = 'Could not decode or optimize this image locally.';
            Object.assign(item, { status: 'error' as const, errorMessage: msg });
            wb.setError(msg, 'COMPRESS_FAILED', true);
          }
          failedCount += 1;
        }

        if (wb.isAborted(signal)) return;
        wb.processingProgress.value = Math.round(((i + 1) / total) * 100);
      }

      if (wb.isAborted(signal)) return;
      if (failedCount > 0 && completedItems.value.length > 0 && total > 1) {
        wb.errorMessage.value = `${failedCount} of ${total} images failed to optimize; the remaining ${completedItems.value.length} are ready.`;
      }
      if (items.value.some((it) => it.status === 'done')) wb.session.markDirty();
    } finally {
      if (!signal.aborted) {
        wb.processing.value = false;
        wb.processingProgress.value = null;
      }
    }
  }

  function handleCancel(): void {
    clearQualityTimer();
    wb.requestCancel();
    codecRunner?.cancel();
    wb.processing.value = false;
    wb.processingProgress.value = null;
    wb.toast.show('Compression cancelled.');
  }

  function handleClearAll(): void {
    clearQualityTimer();
    items.value = [];
    activeIndex.value = 0;
    fatalGuardrailMessage.value = '';
    unavailableOfflineFormats.value = [];
    nativeFallbackNotice.value = false;
    wb.resetBase();
  }

  async function handleDownloadAllZip(): Promise<void> {
    const ready = completedItems.value;
    if (ready.length < 2 || zipBuilding.value) return;
    zipBuilding.value = true;
    try {
      const { downloadZip } = await import('client-zip');
      const uniqueNames = makeUniqueZipNames(ready.map((it) => it.outputName));
      const zipBlob = await downloadZip(
        ready.map((it, i) => ({
          name: uniqueNames[i] ?? it.outputName,
          input: it.outputBlob ?? new Blob(),
        })),
      ).blob();
      wb.setExport(zipBlob, 'compressed-images.zip');
      wb.session.markClean();
      wb.toast.show(`Downloaded ${ready.length} images as ZIP.`, 'success');
    } catch {
      wb.errorMessage.value =
        'Could not assemble ZIP archive. Retry or download images individually.';
    } finally {
      zipBuilding.value = false;
    }
  }

  watch(quality, () => {
    if (items.value.length === 0 || blockedByGuardrail.value) return;
    clearQualityTimer();
    qualityTimer = setTimeout(() => void compressAllItems(), 180);
  });

  onBeforeUnmount(clearQualityTimer);

  useKeyboardShortcuts(() => [
    wb.shortcutsToggleDef(),
    cmdKeyShortcut('save-active', 's', 'Download active image', () => {
      if (!activeItem.value?.outputUrl || !downloadAnchorRef.value) return;
      downloadAnchorRef.value.click();
      wb.session.markClean();
    }),
    escapeKeyShortcut(() => {
      if (wb.processing.value) handleCancel();
      else if (wb.showShortcuts.value) wb.showShortcuts.value = false;
      else if (wb.mobileInspectorOpen.value) wb.mobileInspectorOpen.value = false;
    }, 'Close sheet / cancel'),
  ]);

  return {
    ...wb,
    formatOptions: COMPRESS_FORMAT_OPTIONS,
    presetOptions: COMPRESS_PRESET_OPTIONS,
    shortcutsList: COMPRESS_SHORTCUTS,
    items,
    activeIndex,
    formatChoice,
    quality,
    maxWidthStr,
    maxHeightStr,
    showAdvanced,
    fatalGuardrailMessage,
    unavailableOfflineFormats,
    nativeFallbackNotice,
    zipBuilding,
    activeItem,
    completedItems,
    totalSavings,
    activePreset,
    activeSavings,
    blockedByGuardrail,
    setFormatChoice,
    setPreset,
    handleFilesPicked,
    compressAllItems,
    handleCancel,
    handleAcceptGuardrail: () => {
      wb.guardrails.acceptOverride();
      void compressAllItems();
    },
    handleClearAll,
    handleDownloadAllZip,
  };
}
