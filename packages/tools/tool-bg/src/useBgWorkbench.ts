import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import {
  detectDeviceProfile,
  ensureHeavyAssetsCached,
  evaluateGuardrails,
  formatByteSize,
  getHeavyAssetsTotalBytes,
  getToolById,
  HeavyAssetLoadError,
  isHeavyAssetSetCached,
  triggerBrowserDownload,
  type DeviceProfile,
  type GuardrailWarning,
  type HeavyAssetDescriptor,
  type HeavyAssetLoadState,
} from '@suite/core';
import {
  isEditableTarget,
  isPrimaryModifier,
  useKeyboardShortcuts,
  useToolSession,
  type ShortcutDisplayItem,
} from '@suite/ui';
import { getBgHeavyAssetDescriptors } from './bg-assets.ts';
import {
  decodeImageForBg,
  renderCutoutToBlob,
  type DecodedBgImage,
  type ExportedCutoutBlob,
  type RenderCutoutOptions,
} from './bg-export.ts';
import {
  BgInferenceError,
  createBgInferenceRunner,
  type BgInferenceRunner,
} from './bg-inference.ts';
import {
  buildCutoutFilename,
  compositeCutoutRgba,
  computeAutoTrimBounds,
  parseHexColor,
  PRESET_BACKDROP_COLORS,
  refineAlphaMatte,
  upscaleMaskBilinear,
  type BackdropConfig,
  type BgBackdropPreset,
  type BgOutputFormat,
  type CompositedCutout,
} from './matte-math.ts';

export interface BgWorkbenchOptions {
  readonly heavyAssets?: readonly HeavyAssetDescriptor[];
  readonly isOfflineFn?: () => boolean;
  readonly inferenceRunner?: BgInferenceRunner | null;
  readonly decodeImageFn?: (source: Blob, device: DeviceProfile) => Promise<DecodedBgImage>;
  readonly renderCutoutFn?: (
    cutout: CompositedCutout,
    options: RenderCutoutOptions,
  ) => Promise<ExportedCutoutBlob>;
}

export const BG_SHORTCUTS: readonly ShortcutDisplayItem[] = [
  { keys: 'Space', label: 'Hold to compare original' },
  { keys: 'T', label: 'Transparent backdrop' },
  { keys: 'W', label: 'White backdrop' },
  { keys: '⌘/Ctrl + C', label: 'Copy cutout PNG' },
  { keys: '⌘/Ctrl + S', label: 'Download cutout' },
  { keys: 'Esc', label: 'Cancel / close sheet' },
  { keys: '?', label: 'Toggle shortcuts' },
];

export function useBgWorkbench(options: BgWorkbenchOptions = {}) {
  const heavyAssets = options.heavyAssets ?? getBgHeavyAssetDescriptors();
  const isOfflineFn =
    options.isOfflineFn ?? (() => typeof navigator !== 'undefined' && !navigator.onLine);
  const decodeImageFn = options.decodeImageFn ?? decodeImageForBg;
  const renderCutoutFn = options.renderCutoutFn ?? renderCutoutToBlob;

  const tool = getToolById('bg');
  const device = detectDeviceProfile();
  const session = useToolSession();
  const runner = options.inferenceRunner ?? createBgInferenceRunner();

  const assetLoadState = ref<HeavyAssetLoadState>('idle');
  const assetDownloadProgress = ref<number | null>(null);
  const assetErrorMessage = ref('');
  const heavyAssetTotalBytes = computed(() => getHeavyAssetsTotalBytes(heavyAssets));
  let assetAbortCtrl: AbortController | null = null;

  const sourceFile = shallowRef<File | null>(null);
  const originalUrl = ref('');
  const decodedImage = shallowRef<DecodedBgImage | null>(null);
  const upscaledMask = shallowRef<Uint8ClampedArray | null>(null);

  const processedUrl = ref('');
  const previewWidth = ref(0);
  const previewHeight = ref(0);
  const previewBytes = ref(0);
  const previewBlob = shallowRef<Blob | null>(null);
  const shareFile = shallowRef<File | null>(null);
  const trimWasEmpty = ref(false);

  const backdrop = ref<BgBackdropPreset>('transparent');
  const customHex = ref('#3b82f6');
  const format = ref<BgOutputFormat>('png');
  const threshold = ref(50);
  const feather = ref(2);
  const autoTrim = ref(false);
  const trimPadding = ref(8);
  const exportQuality = ref(92);

  const processing = ref(false);
  const exporting = ref(false);
  const statusLabel = ref('Removing background locally…');
  const progressPct = ref<number | null>(null);
  const guardrailWarnings = ref<readonly GuardrailWarning[]>([]);
  const guardrailAccepted = ref(false);
  const errorMessage = ref('');
  const errorCode = ref('');
  const showDiagnostics = ref(false);
  const mobileInspectorOpen = ref(false);
  const showShortcuts = ref(false);
  const toastMessage = ref('');
  const toastTone = ref<'default' | 'success' | 'warning' | 'danger'>('default');

  let previewSeq = 0;
  let pickSeq = 0;
  let lastDownloadUrl = '';
  let previewDebounceTimer: ReturnType<typeof setTimeout> | null = null;

  const hasImage = computed(() => sourceFile.value !== null && decodedImage.value !== null);
  const hasMask = computed(() => upscaledMask.value !== null);
  const busy = computed(
    () => processing.value || exporting.value || assetLoadState.value === 'downloading',
  );
  const blockedByGuardrail = computed(
    () => guardrailWarnings.value.length > 0 && !guardrailAccepted.value,
  );

  const resolvedBackdrop = computed<BackdropConfig>(() => {
    if (backdrop.value === 'transparent') {
      return { kind: 'transparent' };
    }
    if (backdrop.value === 'custom') {
      const parsed = parseHexColor(customHex.value);
      return { kind: 'solid', color: parsed ?? PRESET_BACKDROP_COLORS.white };
    }
    return { kind: 'solid', color: PRESET_BACKDROP_COLORS[backdrop.value] };
  });

  const exportButtonLabel = computed(() => {
    if (exporting.value) return 'Exporting…';
    return `Download ${format.value.toUpperCase()}`;
  });

  function showToast(
    message: string,
    tone: 'default' | 'success' | 'warning' | 'danger' = 'default',
  ): void {
    toastTone.value = tone;
    toastMessage.value = message;
  }

  async function checkInitialAssetCache(): Promise<void> {
    try {
      const cached = await isHeavyAssetSetCached(heavyAssets);
      if (cached) {
        assetLoadState.value = 'ready';
      } else {
        assetLoadState.value = isOfflineFn() ? 'offline-uncached' : 'idle';
      }
    } catch {
      assetLoadState.value = isOfflineFn() ? 'offline-uncached' : 'idle';
    }
  }

  async function downloadHeavyAssets(
    opts: { readonly forceRefresh?: boolean } = {},
  ): Promise<boolean> {
    if (!opts.forceRefresh && assetLoadState.value === 'ready') return true;

    assetAbortCtrl?.abort();
    const ctrl = new AbortController();
    assetAbortCtrl = ctrl;
    assetLoadState.value = 'downloading';
    assetDownloadProgress.value = 0;
    assetErrorMessage.value = '';

    try {
      await ensureHeavyAssetsCached(heavyAssets, {
        isOffline: isOfflineFn,
        signal: ctrl.signal,
        forceRefresh: opts.forceRefresh,
        onProgress: (p) => {
          assetDownloadProgress.value = Math.round(p.ratio * 100);
        },
      });
      assetLoadState.value = 'ready';
      assetDownloadProgress.value = 100;
      return true;
    } catch (error: unknown) {
      if (error instanceof HeavyAssetLoadError) {
        if (error.code === 'ABORTED') {
          assetLoadState.value = isOfflineFn() ? 'offline-uncached' : 'idle';
        } else if (error.code === 'OFFLINE_UNCACHED') {
          assetLoadState.value = 'offline-uncached';
        } else {
          assetLoadState.value = 'error';
          assetErrorMessage.value = error.message;
        }
      } else {
        assetLoadState.value = 'error';
        assetErrorMessage.value = 'Could not download background removal model. Connect and retry.';
      }
      return false;
    } finally {
      if (assetAbortCtrl === ctrl) {
        assetAbortCtrl = null;
      }
    }
  }

  function cancelAssetDownload(): void {
    assetAbortCtrl?.abort();
  }

  async function handleDownloadAssets(): Promise<void> {
    const ready = await downloadHeavyAssets();
    if (ready && hasImage.value && !hasMask.value && !blockedByGuardrail.value) {
      await runSegmentationForCurrentImage();
    }
  }

  async function handleRetryAssets(): Promise<void> {
    const ready = await downloadHeavyAssets({ forceRefresh: true });
    if (ready && hasImage.value && !hasMask.value && !blockedByGuardrail.value) {
      await runSegmentationForCurrentImage();
    }
  }

  function computeCurrentCutout(): CompositedCutout | null {
    const img = decodedImage.value;
    const mask = upscaledMask.value;
    if (!img || !mask) return null;

    const refined = refineAlphaMatte(mask, img.width, img.height, {
      threshold: threshold.value,
      feather: feather.value,
    });

    let trim = null;
    if (autoTrim.value) {
      trim = computeAutoTrimBounds(refined, img.width, img.height, {
        alphaCutoff: 16,
        paddingPx: trimPadding.value,
      });
      trimWasEmpty.value = trim.isEmpty;
    } else {
      trimWasEmpty.value = false;
    }

    return compositeCutoutRgba(img.rgba, refined, img.width, img.height, {
      backdrop: resolvedBackdrop.value,
      trim,
    });
  }

  async function recomputePreview(): Promise<void> {
    const cutout = computeCurrentCutout();
    if (!cutout) return;

    const mySeq = ++previewSeq;
    try {
      const rendered = await renderCutoutFn(cutout, {
        format: 'png',
        quality: 92,
      });
      if (mySeq !== previewSeq) return;

      if (processedUrl.value) {
        session.urls.revoke(processedUrl.value);
      }
      processedUrl.value = session.urls.create(rendered.blob);
      previewWidth.value = rendered.width;
      previewHeight.value = rendered.height;
      previewBytes.value = rendered.bytes.byteLength;
      previewBlob.value = rendered.blob;

      const outputName = buildCutoutFilename(sourceFile.value?.name ?? 'image', 'png');
      shareFile.value = new File([rendered.blob], outputName, { type: rendered.mime });
    } catch (error: unknown) {
      if (mySeq !== previewSeq) return;
      errorMessage.value =
        error instanceof Error ? error.message : 'Failed to render cutout preview.';
      errorCode.value = 'PREVIEW_RENDER_FAILED';
    }
  }

  async function runSegmentationForCurrentImage(): Promise<void> {
    const img = decodedImage.value;
    if (!img || blockedByGuardrail.value) return;

    if (assetLoadState.value !== 'ready') {
      const ready = await downloadHeavyAssets();
      if (!ready) return;
    }

    processing.value = true;
    progressPct.value = 10;
    statusLabel.value = 'Removing background locally…';
    errorMessage.value = '';
    errorCode.value = '';
    showDiagnostics.value = false;

    try {
      const maskResult = await runner.segment({
        rgba: img.rgba,
        width: img.width,
        height: img.height,
        onProgress: (p) => {
          progressPct.value = Math.max(10, Math.min(98, Math.round(p * 100)));
        },
      });

      upscaledMask.value = upscaleMaskBilinear(
        maskResult.mask,
        maskResult.width,
        maskResult.height,
        img.width,
        img.height,
      );
      await recomputePreview();
      session.markDirty();
    } catch (error: unknown) {
      if (error instanceof BgInferenceError) {
        if (error.code === 'CANCELLED') {
          showToast('Background removal cancelled.');
          return;
        }
        if (error.code === 'OFFLINE_UNCACHED') {
          assetLoadState.value = 'offline-uncached';
          return;
        }
        errorMessage.value = error.message;
        errorCode.value = error.code;
        showDiagnostics.value = true;
      } else {
        errorMessage.value = 'Unexpected error removing background locally.';
        errorCode.value = 'BG_SEGMENT_FAILED';
        showDiagnostics.value = true;
      }
    } finally {
      processing.value = false;
      progressPct.value = null;
    }
  }

  async function handleFilesPicked(files: File[]): Promise<void> {
    const file = files[0];
    if (!file) return;

    const myPickSeq = ++pickSeq;
    errorMessage.value = '';
    errorCode.value = '';
    showDiagnostics.value = false;

    let decoded: DecodedBgImage;
    try {
      decoded = await decodeImageFn(file, device);
    } catch (error: unknown) {
      if (myPickSeq !== pickSeq) return;
      errorMessage.value =
        error instanceof Error ? error.message : 'Could not decode image. Use PNG, JPEG, or WebP.';
      errorCode.value = 'DECODE_FAILED';
      return;
    }

    if (myPickSeq !== pickSeq) return;

    // Decode succeeded — now cancel previous inference and atomically swap active Stage 2 state.
    runner.cancel();
    trimWasEmpty.value = false;
    upscaledMask.value = null;

    const prevOriginalUrl = originalUrl.value;
    const prevProcessedUrl = processedUrl.value;
    const nextOriginalUrl = session.urls.create(file);

    sourceFile.value = file;
    decodedImage.value = decoded;
    originalUrl.value = nextOriginalUrl;
    processedUrl.value = '';
    previewBlob.value = null;
    shareFile.value = null;

    if (prevOriginalUrl) session.urls.revoke(prevOriginalUrl);
    if (prevProcessedUrl) session.urls.revoke(prevProcessedUrl);

    const check = evaluateGuardrails({
      toolId: 'bg',
      device,
      totalBytes: file.size,
      imageWidth: decoded.naturalWidth,
      imageHeight: decoded.naturalHeight,
    });
    guardrailWarnings.value = check.softWarnings;
    guardrailAccepted.value = !check.hasSoftWarning;

    if (!blockedByGuardrail.value) {
      await runSegmentationForCurrentImage();
    }
  }

  function handleCancelProcessing(): void {
    runner.cancel();
    assetAbortCtrl?.abort();
    processing.value = false;
    progressPct.value = null;
  }

  function handleAcceptGuardrail(): void {
    guardrailAccepted.value = true;
    void runSegmentationForCurrentImage();
  }

  function handleBackdropUpdate(next: BgBackdropPreset): void {
    backdrop.value = next;
    if (next === 'transparent' && format.value === 'jpeg') {
      format.value = 'png';
    }
  }

  async function handleDownloadCutout(): Promise<void> {
    if (!hasMask.value || exporting.value) return;
    const cutout = computeCurrentCutout();
    if (!cutout) return;

    exporting.value = true;
    errorMessage.value = '';
    try {
      const targetFormat: BgOutputFormat =
        backdrop.value === 'transparent' && format.value === 'jpeg' ? 'png' : format.value;
      const exported = await renderCutoutFn(cutout, {
        format: targetFormat,
        quality: exportQuality.value,
      });
      const fileName = buildCutoutFilename(sourceFile.value?.name ?? 'image', targetFormat);
      if (lastDownloadUrl) {
        session.urls.revoke(lastDownloadUrl);
      }
      const url = session.urls.create(exported.blob);
      lastDownloadUrl = url;

      triggerBrowserDownload(url, fileName);

      shareFile.value = new File([exported.blob], fileName, { type: exported.mime });
      session.markClean();
      showToast(
        `Downloaded ${fileName} (${formatByteSize(exported.bytes.byteLength)}).`,
        'success',
      );
    } catch (error: unknown) {
      errorMessage.value =
        error instanceof Error ? error.message : 'Could not export cutout image.';
      errorCode.value = 'EXPORT_FAILED';
      showDiagnostics.value = true;
    } finally {
      exporting.value = false;
    }
  }

  async function handleCopyImage(): Promise<void> {
    if (!hasMask.value) return;
    if (
      typeof navigator === 'undefined' ||
      typeof navigator.clipboard.write !== 'function' ||
      typeof ClipboardItem === 'undefined'
    ) {
      showToast('Image clipboard copy is not supported in this browser.', 'warning');
      return;
    }

    // Pass Promise<Blob> synchronously inside the user gesture so Safari allows ClipboardItem write.
    const existingBlob = previewBlob.value;
    const blobPromise: Promise<Blob> = existingBlob
      ? Promise.resolve(existingBlob)
      : (async () => {
          const cutout = computeCurrentCutout();
          if (!cutout) {
            throw new Error('Cutout unavailable for copy.');
          }
          const rendered = await renderCutoutFn(cutout, { format: 'png', quality: 92 });
          return rendered.blob;
        })();

    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blobPromise })]);
      session.markClean();
      showToast('Cutout copied to clipboard.', 'success');
    } catch {
      showToast('Could not copy image to clipboard.', 'danger');
    }
  }

  function handleWindowPaste(event: ClipboardEvent): void {
    if (!hasImage.value || busy.value || isEditableTarget(event.target)) return;
    const files = event.clipboardData?.files;
    if (files && files.length > 0) {
      const first = files[0];
      if (first?.type.startsWith('image/')) {
        event.preventDefault();
        void handleFilesPicked([first]);
        return;
      }
    }
    const items = event.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const pasted = item.getAsFile();
        if (pasted) {
          event.preventDefault();
          void handleFilesPicked([pasted]);
          return;
        }
      }
    }
  }

  function handleWipe(): void {
    if (previewDebounceTimer !== null) {
      clearTimeout(previewDebounceTimer);
      previewDebounceTimer = null;
    }
    pickSeq++;
    previewSeq++;
    lastDownloadUrl = '';
    runner.cancel();
    assetAbortCtrl?.abort();
    processing.value = false;
    exporting.value = false;
    progressPct.value = null;

    sourceFile.value = null;
    decodedImage.value = null;
    upscaledMask.value = null;
    originalUrl.value = '';
    processedUrl.value = '';
    previewWidth.value = 0;
    previewHeight.value = 0;
    previewBytes.value = 0;
    previewBlob.value = null;
    shareFile.value = null;
    trimWasEmpty.value = false;
    guardrailWarnings.value = [];
    guardrailAccepted.value = false;
    errorMessage.value = '';
    errorCode.value = '';
    showDiagnostics.value = false;
    mobileInspectorOpen.value = false;

    session.urls.revokeAll();
    session.markClean();
  }

  watch([backdrop, customHex, threshold, feather, autoTrim, trimPadding], () => {
    if (!hasMask.value) return;
    if (previewDebounceTimer !== null) clearTimeout(previewDebounceTimer);
    previewDebounceTimer = setTimeout(() => {
      void recomputePreview();
    }, 30);
  });

  session.onCleanup(() => {
    if (previewDebounceTimer !== null) {
      clearTimeout(previewDebounceTimer);
      previewDebounceTimer = null;
    }
    assetAbortCtrl?.abort();
    runner.dispose();
  });

  onMounted(() => {
    void checkInitialAssetCache();
    if (typeof window !== 'undefined') {
      window.addEventListener('paste', handleWindowPaste);
    }
  });

  onBeforeUnmount(() => {
    pickSeq++;
    if (typeof window !== 'undefined') {
      window.removeEventListener('paste', handleWindowPaste);
    }
    if (previewDebounceTimer !== null) {
      clearTimeout(previewDebounceTimer);
    }
    assetAbortCtrl?.abort();
  });

  useKeyboardShortcuts(() => [
    {
      id: 'backdrop-transparent',
      keys: 'T',
      label: 'Transparent backdrop',
      match: (e) => e.key.toLowerCase() === 't' && !e.metaKey && !e.ctrlKey && !e.altKey,
      handler: () => {
        if (hasMask.value) handleBackdropUpdate('transparent');
      },
    },
    {
      id: 'backdrop-white',
      keys: 'W',
      label: 'White backdrop',
      match: (e) => e.key.toLowerCase() === 'w' && !e.metaKey && !e.ctrlKey && !e.altKey,
      handler: () => {
        if (hasMask.value) handleBackdropUpdate('white');
      },
    },
    {
      id: 'copy-cutout',
      keys: '⌘C',
      label: 'Copy cutout PNG',
      requireEmptySelection: true,
      match: (e) => isPrimaryModifier(e) && e.key.toLowerCase() === 'c',
      handler: () => {
        if (hasMask.value && !busy.value) void handleCopyImage();
      },
    },
    {
      id: 'download-cutout',
      keys: '⌘S',
      label: 'Download cutout',
      allowInInput: true,
      match: (e) => isPrimaryModifier(e) && e.key.toLowerCase() === 's',
      handler: () => {
        if (hasMask.value && !busy.value) void handleDownloadCutout();
      },
    },
    {
      id: 'escape',
      keys: 'Esc',
      label: 'Cancel / close sheet',
      allowInInput: true,
      match: (e) => e.key === 'Escape',
      handler: () => {
        if (processing.value || assetLoadState.value === 'downloading') {
          handleCancelProcessing();
        } else if (showShortcuts.value) {
          showShortcuts.value = false;
        } else if (mobileInspectorOpen.value) {
          mobileInspectorOpen.value = false;
        }
      },
    },
    {
      id: 'toggle-shortcuts',
      keys: '?',
      label: 'Toggle shortcuts',
      match: (e) => e.key === '?' && !e.metaKey && !e.ctrlKey && !e.altKey,
      handler: () => {
        if (hasImage.value) showShortcuts.value = !showShortcuts.value;
      },
    },
  ]);

  return {
    tool,
    session,
    shortcutsList: BG_SHORTCUTS,
    assetLoadState,
    assetDownloadProgress,
    assetErrorMessage,
    heavyAssetTotalBytes,
    sourceFile,
    originalUrl,
    decodedImage,
    processedUrl,
    previewWidth,
    previewHeight,
    previewBytes,
    shareFile,
    trimWasEmpty,
    backdrop,
    customHex,
    format,
    threshold,
    feather,
    autoTrim,
    trimPadding,
    exportQuality,
    processing,
    statusLabel,
    progressPct,
    guardrailWarnings,
    guardrailAccepted,
    errorMessage,
    errorCode,
    showDiagnostics,
    mobileInspectorOpen,
    showShortcuts,
    toastMessage,
    toastTone,
    hasImage,
    hasMask,
    busy,
    blockedByGuardrail,
    exportButtonLabel,
    cancelAssetDownload,
    handleDownloadAssets,
    handleRetryAssets,
    runSegmentationForCurrentImage,
    handleFilesPicked,
    handleCancelProcessing,
    handleAcceptGuardrail,
    handleBackdropUpdate,
    handleDownloadCutout,
    handleCopyImage,
    handleWipe,
  };
}
