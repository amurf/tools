import { computed, ref, shallowRef, watch } from 'vue';
import {
  clampNumber,
  createImageMegapixelGuardrailRule,
  createImageSizeGuardrailRule,
  formatByteSize,
  type DeviceProfile,
  type GuardrailPolicy,
  type HeavyAssetDescriptor,
} from '@tools/core';
import {
  cmdKeyShortcut,
  escapeKeyShortcut,
  plainKeyShortcut,
  useHeavyAssets,
  useKeyboardShortcuts,
  useWorkbenchBase,
  type ShortcutDisplayItem,
  type WorkbenchBaseController,
} from '@tools/ui';
import type { DecodedRgbaImage } from '@tools/engine-image';
import { getBgHeavyAssetDescriptors } from './bg-assets.ts';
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

export type DecodedBgImage = DecodedRgbaImage;
export interface RenderCutoutOptions {
  readonly format: BgOutputFormat;
  readonly quality: number;
}
export interface ExportedCutoutBlob {
  readonly blob: Blob;
  readonly bytes: Uint8Array;
  readonly mime: string;
  readonly width: number;
  readonly height: number;
}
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
interface BgSource {
  readonly file: File;
  readonly url: string;
  readonly decoded: DecodedBgImage;
}
interface BgPreview {
  readonly url: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly blob: Blob;
}

async function defaultDecodeBgImage(source: Blob, device: DeviceProfile): Promise<DecodedBgImage> {
  const { decodeImageToRgba } = await import('@tools/engine-image');
  return decodeImageToRgba(source, { device });
}

async function defaultRenderCutout(
  cutout: CompositedCutout,
  options: RenderCutoutOptions,
): Promise<ExportedCutoutBlob> {
  const { encodeCleanImage } = await import('@tools/engine-image');
  return encodeCleanImage({
    ...cutout,
    format: options.format,
    quality: clampNumber(Math.round(options.quality), 20, 100),
  });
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

export const BG_GUARDRAIL_POLICY: GuardrailPolicy = {
  rules: [
    createImageMegapixelGuardrailRule(
      'BG_MEGAPIXELS',
      'image',
      'may require scaling on this device.',
    ),
    createImageSizeGuardrailRule('BG_SIZE'),
  ],
  canvasFatal: 'mobile-clamp-edge-or-pixels',
};

export function useBgWorkbench(options: BgWorkbenchOptions = {}) {
  const decodeImageFn = options.decodeImageFn ?? defaultDecodeBgImage;
  const renderCutoutFn = options.renderCutoutFn ?? defaultRenderCutout;

  const base: WorkbenchBaseController = useWorkbenchBase({
    toolId: 'bg',
    guardrailPolicy: BG_GUARDRAIL_POLICY,
    defaultStatus: 'Removing background locally…',
    intake: {
      multiple: false,
      canDropFiles: () => !busy.value,
      onDropFiles: (files) => void handleFilesPicked(files),
      canPaste: () => !busy.value,
      pasteMimePrefix: 'image/',
      onPasteFiles: (files) => void handleFilesPicked(files),
    },
  });

  const runner = base.session.manageWorker(options.inferenceRunner ?? createBgInferenceRunner());
  const heavyAssets = useHeavyAssets(options.heavyAssets ?? getBgHeavyAssetDescriptors(), {
    isOffline: options.isOfflineFn ?? (() => typeof navigator !== 'undefined' && !navigator.onLine),
    fallbackErrorMessage: 'Could not download background removal model. Connect and retry.',
  });

  const source = shallowRef<BgSource | null>(null);
  const preview = shallowRef<BgPreview | null>(null);
  const upscaledMask = shallowRef<Uint8ClampedArray | null>(null);
  const shareFile = shallowRef<File | null>(null);
  const trimWasEmpty = ref(false);
  const exporting = ref(false);

  const backdrop = ref<BgBackdropPreset>('transparent');
  const customHex = ref('#3b82f6');
  const format = ref<BgOutputFormat>('png');
  const threshold = ref(50);
  const feather = ref(2);
  const autoTrim = ref(false);
  const trimPadding = ref(8);
  const exportQuality = ref(92);

  let previewSeq = 0;
  let pickSeq = 0;
  let segSeq = 0;
  let previewDebounceTimer: ReturnType<typeof setTimeout> | null = null;

  const BG_ERROR_MESSAGES: Readonly<Record<'INFERENCE_FAILED' | 'INVALID_IMAGE', string>> = {
    INFERENCE_FAILED: 'Could not remove background locally. Please try again.',
    INVALID_IMAGE: 'Could not decode this image for background removal.',
  };

  const hasMask = computed(() => upscaledMask.value !== null);
  const busy = computed(
    () => base.processing.value || exporting.value || heavyAssets.state.value === 'downloading',
  );
  const resolvedBackdrop = computed<BackdropConfig>(() => {
    if (backdrop.value === 'transparent') return { kind: 'transparent' };
    return {
      kind: 'solid',
      color:
        backdrop.value === 'custom'
          ? (parseHexColor(customHex.value) ?? PRESET_BACKDROP_COLORS.white)
          : PRESET_BACKDROP_COLORS[backdrop.value],
    };
  });
  const exportButtonLabel = computed(() =>
    exporting.value ? 'Exporting…' : `Download ${format.value.toUpperCase()}`,
  );

  const clearDebounce = (): void => {
    if (previewDebounceTimer !== null) {
      clearTimeout(previewDebounceTimer);
      previewDebounceTimer = null;
    }
  };

  async function downloadAssets(forceRefresh = false): Promise<void> {
    const ready = await heavyAssets.download(forceRefresh ? { forceRefresh: true } : undefined);
    if (ready && source.value && !hasMask.value && !base.guardrails.isBlocked.value) {
      await runSegmentationForCurrentImage();
    }
  }

  function computeCurrentCutout(): CompositedCutout | null {
    const img = source.value?.decoded;
    const mask = upscaledMask.value;
    if (!img || !mask) return null;

    const refined = refineAlphaMatte(mask, img.width, img.height, {
      threshold: threshold.value,
      feather: feather.value,
    });
    const trim = autoTrim.value
      ? computeAutoTrimBounds(refined, img.width, img.height, {
          alphaCutoff: 16,
          paddingPx: trimPadding.value,
        })
      : null;
    trimWasEmpty.value = trim?.isEmpty ?? false;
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
      const r = await renderCutoutFn(cutout, { format: 'png', quality: 92 });
      if (mySeq !== previewSeq) return;
      if (preview.value) base.session.urls.revoke(preview.value.url);
      preview.value = {
        url: base.session.urls.create(r.blob),
        width: r.width,
        height: r.height,
        bytes: r.bytes.byteLength,
        blob: r.blob,
      };
      shareFile.value = new File(
        [r.blob],
        buildCutoutFilename(source.value?.file.name ?? 'image', 'png'),
        { type: r.mime },
      );
    } catch (err: unknown) {
      if (mySeq === previewSeq) {
        base.setError(
          err instanceof Error ? err.message : 'Failed to render cutout preview.',
          'PREVIEW_RENDER_FAILED',
        );
      }
    }
  }

  async function runSegmentationForCurrentImage(): Promise<void> {
    const img = source.value?.decoded;
    if (!img || base.guardrails.isBlocked.value) return;
    const myPickSeq = pickSeq;
    const mySegSeq = ++segSeq;
    if (!(await heavyAssets.ensureReady())) return;
    if (myPickSeq !== pickSeq || mySegSeq !== segSeq || source.value?.decoded !== img) return;

    base.processing.value = true;
    base.processingProgress.value = 10;
    base.statusLabel.value = 'Removing background locally…';
    base.clearError();

    try {
      const res = await runner.segment({
        rgba: img.rgba,
        width: img.width,
        height: img.height,
        onProgress: (p) => {
          if (mySegSeq === segSeq) {
            base.processingProgress.value = clampNumber(Math.round(p * 100), 10, 98);
          }
        },
      });
      if (myPickSeq !== pickSeq || mySegSeq !== segSeq) return;
      upscaledMask.value = upscaleMaskBilinear(
        res.mask,
        res.width,
        res.height,
        img.width,
        img.height,
      );
      await recomputePreview();
      if (myPickSeq === pickSeq && mySegSeq === segSeq) base.session.markDirty();
    } catch (err: unknown) {
      if (mySegSeq !== segSeq && !(err instanceof BgInferenceError && err.code === 'CANCELLED')) {
        return;
      }
      if (err instanceof BgInferenceError) {
        if (err.code === 'CANCELLED') base.toast.show('Background removal cancelled.', 'default');
        else if (err.code === 'OFFLINE_UNCACHED' || heavyAssets.handleError(err)) {
          if (err.code === 'OFFLINE_UNCACHED') heavyAssets.markOfflineUncached();
        } else {
          base.setError(BG_ERROR_MESSAGES[err.code], err.code, true);
        }
      } else {
        base.setError('Unexpected error removing background locally.', 'BG_SEGMENT_FAILED', true);
      }
    } finally {
      if (mySegSeq === segSeq) {
        base.processing.value = false;
        base.processingProgress.value = null;
      }
    }
  }

  async function handleFilesPicked(files: File[]): Promise<void> {
    const file = files[0];
    if (!file) return;

    const myPickSeq = ++pickSeq;
    base.clearError();
    let decoded: DecodedBgImage;
    try {
      decoded = await decodeImageFn(file, base.guardrails.device);
    } catch (err: unknown) {
      if (myPickSeq === pickSeq) {
        base.setError(
          err instanceof Error ? err.message : 'Could not decode image. Use PNG, JPEG, or WebP.',
          'DECODE_FAILED',
        );
      }
      return;
    }
    if (myPickSeq !== pickSeq) return;

    // Decode succeeded — cancel previous inference and atomically swap Stage 2 state.
    runner.cancel();
    trimWasEmpty.value = false;
    upscaledMask.value = null;

    const prevSourceUrl = source.value?.url;
    const prevPreviewUrl = preview.value?.url;
    source.value = { file, url: base.session.urls.create(file), decoded };
    preview.value = null;
    shareFile.value = null;
    if (prevSourceUrl) base.session.urls.revoke(prevSourceUrl);
    if (prevPreviewUrl) base.session.urls.revoke(prevPreviewUrl);

    base.guardrails.evaluate({
      totalBytes: file.size,
      imageWidth: decoded.naturalWidth,
      imageHeight: decoded.naturalHeight,
    });
    if (!base.guardrails.isBlocked.value) await runSegmentationForCurrentImage();
  }

  function handleCancelProcessing(): void {
    segSeq++;
    runner.cancel();
    heavyAssets.cancel();
    base.processing.value = false;
    base.processingProgress.value = null;
  }

  function handleAcceptGuardrail(): void {
    base.guardrails.acceptOverride();
    void runSegmentationForCurrentImage();
  }

  function handleBackdropUpdate(next: BgBackdropPreset): void {
    backdrop.value = next;
    if (next === 'transparent' && format.value === 'jpeg') format.value = 'png';
  }

  async function handleDownloadCutout(): Promise<void> {
    if (!hasMask.value || exporting.value) return;
    const cutout = computeCurrentCutout();
    if (!cutout) return;

    exporting.value = true;
    base.errorMessage.value = '';
    try {
      const target: BgOutputFormat =
        backdrop.value === 'transparent' && format.value === 'jpeg' ? 'png' : format.value;
      const exported = await renderCutoutFn(cutout, {
        format: target,
        quality: exportQuality.value,
      });
      const fileName = buildCutoutFilename(source.value?.file.name ?? 'image', target);
      base.setExport(exported.blob, fileName);
      shareFile.value = base.exportedFile.value;
      base.session.markClean();
      base.toast.show(
        `Downloaded ${fileName} (${formatByteSize(exported.bytes.byteLength)}).`,
        'success',
      );
    } catch (err: unknown) {
      base.setError(
        err instanceof Error ? err.message : 'Could not export cutout image.',
        'EXPORT_FAILED',
        true,
      );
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
      base.toast.show('Image clipboard copy is not supported in this browser.', 'warning');
      return;
    }

    // Pass Promise<Blob> synchronously inside user gesture so Safari allows ClipboardItem write.
    const existing = preview.value?.blob;
    const blobPromise: Promise<Blob> = existing
      ? Promise.resolve(existing)
      : (async () => {
          const cutout = computeCurrentCutout();
          if (!cutout) throw new Error('Cutout unavailable for copy.');
          return (await renderCutoutFn(cutout, { format: 'png', quality: 92 })).blob;
        })();

    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blobPromise })]);
      base.session.markClean();
      base.toast.show('Cutout copied to clipboard.', 'success');
    } catch {
      base.toast.show('Could not copy image to clipboard.', 'danger');
    }
  }

  function handleWipe(): void {
    clearDebounce();
    pickSeq++;
    segSeq++;
    previewSeq++;
    heavyAssets.cancel();
    exporting.value = false;
    source.value = null;
    preview.value = null;
    upscaledMask.value = null;
    shareFile.value = null;
    trimWasEmpty.value = false;
    base.resetBase();
  }

  watch([backdrop, customHex, threshold, feather, autoTrim, trimPadding], () => {
    if (!hasMask.value) return;
    clearDebounce();
    previewDebounceTimer = setTimeout(() => void recomputePreview(), 30);
  });

  base.session.onDispose(() => {
    pickSeq++;
    segSeq++;
    clearDebounce();
    heavyAssets.cancel();
  });

  useKeyboardShortcuts(() => [
    plainKeyShortcut('backdrop-transparent', 't', 'Transparent backdrop', () => {
      if (hasMask.value) handleBackdropUpdate('transparent');
    }),
    plainKeyShortcut('backdrop-white', 'w', 'White backdrop', () => {
      if (hasMask.value) handleBackdropUpdate('white');
    }),
    {
      ...cmdKeyShortcut('copy-cutout', 'c', 'Copy cutout PNG', () => {
        if (hasMask.value && !busy.value) void handleCopyImage();
      }),
      requireEmptySelection: true,
    },
    cmdKeyShortcut('download-cutout', 's', 'Download cutout', () => {
      if (hasMask.value && !busy.value) void handleDownloadCutout();
    }),
    escapeKeyShortcut(() => {
      if (base.processing.value || heavyAssets.state.value === 'downloading') {
        handleCancelProcessing();
      } else if (base.showShortcuts.value) base.showShortcuts.value = false;
      else if (base.mobileInspectorOpen.value) base.mobileInspectorOpen.value = false;
    }, 'Cancel / close sheet'),
    plainKeyShortcut(
      'toggle-shortcuts',
      '?',
      'Toggle shortcuts',
      () => {
        if (source.value) base.showShortcuts.value = !base.showShortcuts.value;
      },
      { keys: '?' },
    ),
  ]);

  return {
    ...base,
    shortcutsList: BG_SHORTCUTS,
    heavyAssets,
    source,
    preview,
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
    hasMask,
    busy,
    exportButtonLabel,
    downloadAssets,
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

export type BgWorkbenchController = ReturnType<typeof useBgWorkbench>;
