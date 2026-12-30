import { computed, onBeforeUnmount, ref, shallowRef, watch, type ShallowRef } from 'vue';
import {
  BYTES_PER_MB,
  detectDeviceProfile,
  evaluateGuardrails,
  getToolById,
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
  type SegmentedOption,
  type ShortcutDisplayItem,
} from '@suite/ui';
import type { ImageCodecRunner } from '@suite/engine-image';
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

function parseOptionalPositiveInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function useCompressWorkbench(options: UseCompressWorkbenchOptions = {}) {
  const tool = getToolById('compress');
  const session = useToolSession();
  const toast = useToast();
  const downloadAnchorRef = options.downloadAnchorRef ?? shallowRef<HTMLAnchorElement | null>(null);

  let codecRunner: ImageCodecRunner | null = null;
  session.onDispose(() => {
    codecRunner = null;
  });

  const items = ref<CompressQueueItem[]>([]);
  const activeIndex = ref(0);
  const formatChoice = ref<OutputFormatChoice>('keep');
  const quality = ref(QUALITY_PRESET_VALUES.balanced);
  const maxWidthStr = ref('');
  const maxHeightStr = ref('');

  const mobileInspectorOpen = ref(false);
  const showAdvanced = ref(false);
  const showShortcuts = ref(false);
  const processing = ref(false);
  const processingProgress = ref<number | null>(null);
  const statusLabel = ref('Optimizing locally…');
  const errorMessage = ref('');
  const errorCode = ref('');
  const showDiagnostics = ref(false);

  const guardrailWarnings = ref<readonly GuardrailWarning[]>([]);
  const guardrailAccepted = ref(false);
  const fatalGuardrailMessage = ref('');
  const unavailableOfflineFormats = ref<string[]>([]);
  const nativeFallbackNotice = ref(false);
  const zipBuilding = ref(false);
  const zipDownloadUrl = ref('');

  let currentRunId = 0;
  let itemSeq = 0;
  let qualityDebounceTimer: ReturnType<typeof setTimeout> | null = null;

  const activeItem = computed(() => items.value[activeIndex.value] ?? null);
  const completedItems = computed(() =>
    items.value.filter((it) => it.status === 'done' && it.outputBlob !== null),
  );
  const totalOriginalBytes = computed(() => items.value.reduce((sum, it) => sum + it.file.size, 0));
  const totalOutputBytes = computed(() =>
    completedItems.value.reduce((sum, it) => sum + it.outputBytes, 0),
  );
  const totalSavings = computed(() => {
    if (items.value.length <= 1 || totalOutputBytes.value <= 0) return null;
    return formatByteSavings(totalOriginalBytes.value, totalOutputBytes.value);
  });

  const activePreset = computed<QualityPreset>(() => {
    if (quality.value <= 66) return 'small';
    if (quality.value <= 84) return 'balanced';
    return 'high';
  });

  const activeSavings = computed(() => {
    const item = activeItem.value;
    if (!item || item.outputBytes <= 0) return null;
    return formatByteSavings(item.file.size, item.outputBytes);
  });

  const blockedByGuardrail = computed(
    () =>
      Boolean(fatalGuardrailMessage.value) ||
      (guardrailWarnings.value.length > 0 && !guardrailAccepted.value),
  );

  function setFormatChoice(next: string): void {
    if (next === 'keep' || next === 'jpeg' || next === 'png' || next === 'webp') {
      formatChoice.value = next;
      void compressAllItems();
    }
  }

  function clearQualityTimer(): void {
    if (qualityDebounceTimer !== null) {
      clearTimeout(qualityDebounceTimer);
      qualityDebounceTimer = null;
    }
  }

  function setPreset(next: string): void {
    if (next === 'small' || next === 'balanced' || next === 'high') {
      clearQualityTimer();
      quality.value = QUALITY_PRESET_VALUES[next];
    }
  }

  function revokeZipUrl(): void {
    if (zipDownloadUrl.value) {
      session.urls.revoke(zipDownloadUrl.value);
      zipDownloadUrl.value = '';
    }
  }

  function revokeAllItems(): void {
    revokeZipUrl();
    for (const item of items.value) {
      session.urls.revoke(item.originalUrl);
      if (item.outputUrl) {
        session.urls.revoke(item.outputUrl);
      }
    }
    items.value = [];
    activeIndex.value = 0;
  }

  async function handleFilesPicked(files: File[]): Promise<void> {
    if (files.length === 0) return;

    errorMessage.value = '';
    fatalGuardrailMessage.value = '';
    unavailableOfflineFormats.value = [];

    const totalBytes =
      items.value.reduce((acc, it) => acc + it.file.size, 0) +
      files.reduce((acc, f) => acc + f.size, 0);
    const totalCount = items.value.length + files.length;
    const device = detectDeviceProfile();

    const check = evaluateGuardrails(COMPRESS_GUARDRAIL_POLICY, {
      device,
      fileCount: totalCount,
      totalBytes,
    });
    guardrailWarnings.value = check.softWarnings;
    guardrailAccepted.value = !check.hasSoftWarning;

    for (const file of files) {
      const originalUrl = session.urls.create(file);
      items.value.push(createPendingCompressItem(`img-${++itemSeq}`, file, originalUrl));
    }

    if (activeIndex.value >= items.value.length) {
      activeIndex.value = 0;
    }

    if (!blockedByGuardrail.value) {
      await compressAllItems();
    }
  }

  async function compressAllItems(): Promise<void> {
    if (items.value.length === 0 || blockedByGuardrail.value) return;

    clearQualityTimer();

    const runId = ++currentRunId;
    codecRunner?.cancel();
    revokeZipUrl();
    processing.value = true;
    processingProgress.value = 0;
    errorMessage.value = '';
    errorCode.value = '';
    showDiagnostics.value = false;
    nativeFallbackNotice.value = false;

    const maxWidth = parseOptionalPositiveInt(maxWidthStr.value);
    const maxHeight = parseOptionalPositiveInt(maxHeightStr.value);
    const device = detectDeviceProfile();
    const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
    const total = items.value.length;
    let failedCount = 0;

    try {
      const { ImageEngineError, createImageCodecRunner, decodeImageToRgba } =
        await import('@suite/engine-image');
      if (runId !== currentRunId) return;
      codecRunner ??= session.manageWorker(createImageCodecRunner());

      for (let i = 0; i < total; i++) {
        if (runId !== currentRunId) return;
        const item = items.value[i];
        if (!item) continue;

        item.status = 'processing';
        item.errorMessage = '';
        statusLabel.value = `Optimizing ${i + 1} of ${total}…`;

        const targetFormat = resolveOutputFormat(
          formatChoice.value,
          item.file.type,
          item.file.name,
        );
        const currentFormatLabel = targetFormat.toUpperCase();

        try {
          const decoded = await decodeImageToRgba(item.file, {
            maxWidth,
            maxHeight,
            device,
            autoClampMobile: false,
            rejectOverIosCanvasLimit: true,
          });
          if (runId !== currentRunId) return;

          const encoded = await codecRunner.encode({
            rgba: decoded.rgba,
            width: decoded.width,
            height: decoded.height,
            format: targetFormat,
            quality: quality.value,
            allowNativeFallback: isOffline,
          });
          if (runId !== currentRunId) return;

          if (item.outputUrl) session.urls.revoke(item.outputUrl);
          const outputName = buildCompressedFilename(item.file.name, targetFormat);
          item.outputUrl = session.urls.create(encoded.blob);
          item.outputBlob = encoded.blob;
          item.outputFile = new File([encoded.blob], outputName, { type: encoded.mime });
          item.outputName = outputName;
          item.outputBytes = encoded.bytes.byteLength;
          item.outputWidth = encoded.width;
          item.outputHeight = encoded.height;
          item.outputMime = encoded.mime;
          item.usedNativeFallback = encoded.usedNativeFallback;
          if (encoded.usedNativeFallback) nativeFallbackNotice.value = true;
          item.status = 'done';
        } catch (itemError: unknown) {
          if (runId !== currentRunId) return;
          if (itemError instanceof ImageEngineError) {
            if (itemError.code === 'CANCELLED') return;
            if (itemError.code === 'CANVAS_LIMIT_EXCEEDED') {
              item.status = 'error';
              item.errorMessage = itemError.message;
              fatalGuardrailMessage.value = itemError.message;
              return;
            }
            if (
              itemError.code === 'WASM_UNAVAILABLE' &&
              !unavailableOfflineFormats.value.includes(currentFormatLabel)
            ) {
              unavailableOfflineFormats.value = [
                ...unavailableOfflineFormats.value,
                currentFormatLabel,
              ];
            }
            item.status = 'error';
            item.errorMessage = itemError.message;
            errorMessage.value = itemError.message;
            errorCode.value = itemError.code;
          } else {
            item.status = 'error';
            item.errorMessage = 'Could not decode or optimize this image locally.';
            errorMessage.value = 'Could not decode or optimize this image locally.';
            errorCode.value = 'COMPRESS_FAILED';
            showDiagnostics.value = true;
          }
          failedCount += 1;
        }

        if (runId !== currentRunId) return;
        processingProgress.value = Math.round(((i + 1) / total) * 100);
      }

      if (runId !== currentRunId) return;
      if (failedCount > 0 && completedItems.value.length > 0 && total > 1) {
        errorMessage.value = `${failedCount} of ${total} images failed to optimize; the remaining ${completedItems.value.length} are ready.`;
      }
      if (items.value.some((it) => it.status === 'done')) {
        session.markDirty();
      }
    } finally {
      if (runId === currentRunId) {
        processing.value = false;
        processingProgress.value = null;
      }
    }
  }

  function handleCancel(): void {
    clearQualityTimer();
    currentRunId += 1;
    codecRunner?.cancel();
    processing.value = false;
    processingProgress.value = null;
    toast.show('Compression cancelled.');
  }

  function handleAcceptGuardrail(): void {
    guardrailAccepted.value = true;
    void compressAllItems();
  }

  function handleClearAll(): void {
    clearQualityTimer();
    currentRunId += 1;
    processing.value = false;
    processingProgress.value = null;
    revokeAllItems();
    guardrailWarnings.value = [];
    guardrailAccepted.value = false;
    fatalGuardrailMessage.value = '';
    unavailableOfflineFormats.value = [];
    nativeFallbackNotice.value = false;
    errorMessage.value = '';
    showDiagnostics.value = false;
    session.reset();
  }

  async function handleDownloadAllZip(): Promise<void> {
    const ready = completedItems.value;
    if (ready.length < 2 || zipBuilding.value) return;

    zipBuilding.value = true;
    try {
      const { downloadZip } = await import('client-zip');
      const uniqueNames = makeUniqueZipNames(ready.map((it) => it.outputName));
      const entries = ready.map((item, idx) => ({
        name: uniqueNames[idx] ?? item.outputName,
        input: item.outputBlob ?? new Blob(),
      }));
      const response = downloadZip(entries);
      const zipBlob = await response.blob();
      revokeZipUrl();
      const url = session.urls.create(zipBlob);
      zipDownloadUrl.value = url;

      triggerBrowserDownload(url, 'compressed-images.zip');
      session.markClean();
      toast.show(`Downloaded ${ready.length} images as ZIP.`, 'success');
    } catch {
      errorMessage.value = 'Could not assemble ZIP archive. Retry or download images individually.';
    } finally {
      zipBuilding.value = false;
    }
  }

  function triggerActiveDownload(): void {
    const item = activeItem.value;
    if (!item?.outputUrl || !downloadAnchorRef.value) return;
    downloadAnchorRef.value.click();
    session.markClean();
  }

  watch(quality, () => {
    if (items.value.length === 0 || blockedByGuardrail.value) return;
    if (qualityDebounceTimer !== null) clearTimeout(qualityDebounceTimer);
    qualityDebounceTimer = setTimeout(() => {
      void compressAllItems();
    }, 180);
  });

  onBeforeUnmount(() => {
    if (qualityDebounceTimer !== null) clearTimeout(qualityDebounceTimer);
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
      id: 'save-active',
      keys: '⌘/Ctrl + S',
      label: 'Download active image',
      allowInInput: true,
      match: (e) => isPrimaryModifier(e) && e.key.toLowerCase() === 's',
      handler: () => {
        triggerActiveDownload();
      },
    },
    {
      id: 'escape',
      keys: 'Esc',
      label: 'Close sheet / cancel',
      allowInInput: true,
      match: (e) => e.key === 'Escape',
      handler: () => {
        if (processing.value) {
          handleCancel();
        } else if (showShortcuts.value) {
          showShortcuts.value = false;
        } else if (mobileInspectorOpen.value) {
          mobileInspectorOpen.value = false;
        }
      },
    },
  ]);

  useWindowFileIntake({
    canDropFiles: () => !processing.value,
    onDropFiles: (files) => {
      void handleFilesPicked(files);
    },
    canPaste: () => !processing.value,
    pasteMimePrefix: 'image/',
    onPasteFiles: (files) => {
      void handleFilesPicked(files);
    },
  });

  return {
    tool,
    session,
    formatOptions: COMPRESS_FORMAT_OPTIONS,
    presetOptions: COMPRESS_PRESET_OPTIONS,
    shortcutsList: COMPRESS_SHORTCUTS,
    items,
    activeIndex,
    formatChoice,
    quality,
    maxWidthStr,
    maxHeightStr,
    mobileInspectorOpen,
    showAdvanced,
    showShortcuts,
    processing,
    processingProgress,
    statusLabel,
    errorMessage,
    errorCode,
    showDiagnostics,
    toast,
    guardrailWarnings,
    guardrailAccepted,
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
    handleAcceptGuardrail,
    handleClearAll,
    handleDownloadAllZip,
  };
}
