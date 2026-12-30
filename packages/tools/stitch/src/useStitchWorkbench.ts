import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch, type Ref } from 'vue';
import {
  BYTES_PER_MB,
  detectDeviceProfile,
  formatByteSize,
  isImageFile,
  loadHtmlImage,
  moveArrayItem,
  nextLocalId,
  releaseCanvas,
  rotateClockwise90,
  toExactArrayBuffer,
  type GuardrailPolicy,
} from '@tools/core';
import {
  cmdKeyShortcut,
  escapeKeyShortcut,
  plainKeyShortcut,
  useKeyboardShortcuts,
  useWorkbenchBase,
  type ShortcutDisplayItem,
  type WorkbenchBaseController,
} from '@tools/ui';
import { createOverlapDetectorRunner } from './overlap-detector.ts';
import {
  buildStitchFilename,
  exportStitchedImage,
  exportStitchedPdf,
  extractNormalizedStripForOverlap,
  renderStitchedCanvas,
} from './stitch-engine.ts';
import {
  EMPTY_SEAM_TRIM,
  computeStitchLayout,
  getRotatedDimensions,
  type GridColumns,
  type IdSheetPaper,
  type IdSheetSizing,
  type PdfPageSize,
  type SeamTrim,
  type StitchBackground,
  type StitchExportFormat,
  type StitchImageDescriptor,
  type StitchLayoutMode,
} from './stitch-layout.ts';

export interface StitchLoadedItem extends StitchImageDescriptor {
  readonly name: string;
  readonly byteSize: number;
  readonly thumbUrl: string;
}

export interface StitchSettings {
  readonly mode: StitchLayoutMode;
  readonly gridColumns: GridColumns;
  readonly idSheetPaper: IdSheetPaper;
  readonly idSheetSizing: IdSheetSizing;
  readonly gapPx: number;
  readonly marginPx: number;
  readonly background: StitchBackground;
  readonly exportFormat: StitchExportFormat;
  readonly jpegQuality: number;
  readonly pdfPageSize: PdfPageSize;
}

export const STITCH_SHORTCUTS: readonly ShortcutDisplayItem[] = [
  { keys: '1', label: 'Vertical Stitch mode' },
  { keys: '2', label: 'Horizontal Side-by-Side mode' },
  { keys: '3', label: 'Clean Grid mode' },
  { keys: '4', label: 'ID Card Sheet mode' },
  { keys: '⌘/Ctrl + V', label: 'Append pasted image' },
  { keys: '⌘/Ctrl + S', label: 'Export stitched file' },
  { keys: '⌘/Ctrl + C', label: 'Copy image to clipboard' },
  { keys: 'Esc', label: 'Close sheet / popover' },
  { keys: '?', label: 'Toggle shortcuts' },
];

export const STITCH_GUARDRAIL_POLICY: GuardrailPolicy = {
  rules: [
    {
      code: 'STITCH_COUNT',
      metric: 'fileCount',
      mobileLimit: 8,
      desktopLimit: 20,
      formatMessage: (limit) =>
        `Large stitch batch (> ${limit} images) may be slow or scaled down to stay within browser size limits.`,
    },
    {
      code: 'STITCH_TOTAL_SIZE',
      metric: 'totalBytes',
      mobileLimit: 30 * BYTES_PER_MB,
      desktopLimit: 100 * BYTES_PER_MB,
      formatMessage: (_limit, isMobile) =>
        `Large total image size (> ${isMobile ? '30 MB' : '100 MB'}) may pressure browser memory.`,
    },
  ],
};

const DEFAULT_SETTINGS: StitchSettings = {
  mode: 'vertical',
  gridColumns: 2,
  idSheetPaper: 'a4',
  idSheetSizing: 'iso-id1',
  gapPx: 0,
  marginPx: 0,
  background: 'white',
  exportFormat: 'png',
  jpegQuality: 92,
  pdfPageSize: 'a4',
};

const MODE_SHORTCUTS: readonly (readonly [string, StitchLayoutMode, string])[] = [
  ['1', 'vertical', 'Vertical Stitch'],
  ['2', 'horizontal', 'Horizontal Side-by-Side'],
  ['3', 'grid', 'Clean Grid'],
  ['4', 'id-sheet', 'ID Card Sheet'],
];

const maxRotatedWidth = (items: readonly StitchLoadedItem[]): number =>
  Math.max(
    ...items.map(
      (it) => getRotatedDimensions(it.naturalWidth, it.naturalHeight, it.rotation).width,
    ),
  );

export function useStitchWorkbench(
  previewCanvasRef: Ref<HTMLCanvasElement | null> = ref<HTMLCanvasElement | null>(null),
) {
  const wb: WorkbenchBaseController = useWorkbenchBase({
    toolId: 'stitch',
    guardrailPolicy: STITCH_GUARDRAIL_POLICY,
    defaultStatus: 'Processing locally…',
    defaultErrorCode: 'STITCH_EXPORT_FAILED',
    toastTone: 'default',
    intake: {
      canDropFiles: () => !wb.processing.value,
      onDropFiles: (f) => void handleFilesPicked(f),
      canPaste: () => !wb.processing.value,
      onPasteFiles: (f) => void handleFilesPicked(f),
    },
  });

  const overlapRunner = wb.session.manageWorker(createOverlapDetectorRunner());
  const items = ref<StitchLoadedItem[]>([]);
  const imagesById = shallowRef<Map<string, HTMLImageElement>>(new Map());
  const seamTrims = ref<SeamTrim[]>([]);
  const activeSeamIndex = ref(0);
  const settings = shallowRef<StitchSettings>(DEFAULT_SETTINGS);
  const zoomLevel = ref<'fit' | 'actual'>('fit');
  const detectingOverlap = ref(false);
  const copiedImage = ref(false);

  let copiedTimer: ReturnType<typeof setTimeout> | null = null;
  const device = computed(() => detectDeviceProfile());
  const totalInputBytes = computed(() => items.value.reduce((s, it) => s + it.byteSize, 0));
  const layoutOptions = computed(() => ({
    ...settings.value,
    seamTrims: seamTrims.value,
    isMobile: device.value.isMobile,
    isIosSafari: device.value.isIosSafari,
  }));
  const layoutPlan = computed(() => computeStitchLayout(items.value, layoutOptions.value));
  const pixelBudgetLabel = computed(
    () =>
      `${(layoutPlan.value.pixelCount / 1_000_000).toFixed(2)} / ${(layoutPlan.value.maxPixels / 1_000_000).toFixed(1)} MP`,
  );
  const activeSeam = computed(() => seamTrims.value[activeSeamIndex.value] ?? EMPTY_SEAM_TRIM);
  const maxSeamOverlapPx = computed(() => {
    const upper = items.value[activeSeamIndex.value];
    const lower = items.value[activeSeamIndex.value + 1];
    if (!upper || !lower) return 240;
    const dims = getRotatedDimensions(lower.naturalWidth, lower.naturalHeight, lower.rotation);
    const normH = Math.round(
      dims.height * (maxRotatedWidth(items.value) / Math.max(1, dims.width)),
    );
    return Math.max(40, Math.floor(normH * 0.5));
  });
  const primaryExportLabel = computed(() =>
    wb.processing.value ? 'Exporting…' : `Export ${settings.value.exportFormat.toUpperCase()}`,
  );

  function syncSeamTrims(resetAll = false): void {
    const needed = Math.max(0, items.value.length - 1);
    seamTrims.value = Array.from({ length: needed }, (_, i) =>
      resetAll ? { ...EMPTY_SEAM_TRIM } : (seamTrims.value[i] ?? { ...EMPTY_SEAM_TRIM }),
    );
    if (activeSeamIndex.value >= needed) activeSeamIndex.value = Math.max(0, needed - 1);
  }

  function redrawPreview(): void {
    const canvas = previewCanvasRef.value;
    if (!canvas) return;
    if (items.value.length === 0) {
      releaseCanvas(canvas);
      return;
    }
    try {
      renderStitchedCanvas(canvas, items.value, imagesById.value, {
        ...layoutOptions.value,
        maxPreviewEdgePx: zoomLevel.value === 'actual' ? 2400 : 1280,
      });
    } catch {
      wb.setError('Could not render stitched preview canvas.', 'PREVIEW_RENDER_FAILED', true);
    }
  }

  async function handleFilesPicked(files: File[]): Promise<void> {
    const imageFiles = files.filter((f) => !f.type || isImageFile(f));
    if (imageFiles.length === 0) return;
    wb.clearError();
    wb.clearExport();

    const nextItems = [...items.value];
    const nextImages = new Map(imagesById.value);
    let loaded = 0;

    for (const file of imageFiles) {
      const thumbUrl = wb.session.urls.create(file);
      const img = await loadHtmlImage(thumbUrl);
      if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
        wb.session.urls.revoke(thumbUrl);
        continue;
      }
      const id = nextLocalId('img');
      nextImages.set(id, img);
      nextItems.push({
        id,
        name: file.name || `${id}.png`,
        byteSize: file.size,
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
        rotation: 0,
        thumbUrl,
      });
      loaded += 1;
    }

    if (loaded === 0) {
      wb.setError('Could not decode the selected image file(s).', 'IMAGE_DECODE_FAILED', true);
      return;
    }

    imagesById.value = nextImages;
    items.value = nextItems;
    syncSeamTrims();
    wb.guardrails.evaluate({ fileCount: items.value.length, totalBytes: totalInputBytes.value });
    wb.session.markDirty();
    await nextTick();
    redrawPreview();
  }

  function handleMoveItem(from: number, to: number): void {
    const next = moveArrayItem(items.value, from, to);
    if (next.every((it, i) => it === items.value[i])) return;
    items.value = next;
    syncSeamTrims(true);
    wb.clearExport();
    wb.session.markDirty();
  }

  function handleRotateItem(id: string): void {
    items.value = items.value.map((it) =>
      it.id === id ? { ...it, rotation: rotateClockwise90(it.rotation) } : it,
    );
    wb.clearExport();
    wb.session.markDirty();
  }

  function handleRemoveItem(id: string): void {
    const target = items.value.find((it) => it.id === id);
    if (!target) return;
    wb.session.urls.revoke(target.thumbUrl);
    const nextImages = new Map(imagesById.value);
    nextImages.delete(id);
    imagesById.value = nextImages;
    items.value = items.value.filter((it) => it.id !== id);
    syncSeamTrims();
    wb.guardrails.evaluate({ fileCount: items.value.length, totalBytes: totalInputBytes.value });
    wb.clearExport();
    if (items.value.length === 0) handleWipe();
    else wb.session.markDirty();
  }

  function patchSettings(patch: Partial<StitchSettings>): void {
    const next: StitchSettings = { ...settings.value, ...patch };
    let { pdfPageSize, background, gapPx } = next;
    if (patch.mode === 'id-sheet') {
      pdfPageSize = next.idSheetPaper;
      if (background === 'transparent') background = 'white';
    } else if (patch.mode === 'grid' && next.gapPx === 0) {
      gapPx = 12;
    }
    if (patch.idSheetPaper && next.mode === 'id-sheet') pdfPageSize = patch.idSheetPaper;
    if (patch.exportFormat && patch.exportFormat !== 'png' && background === 'transparent') {
      background = 'white';
    }
    settings.value = { ...next, pdfPageSize, background, gapPx };
    wb.clearExport();
  }

  function handleUpdateSeam(patch: Partial<SeamTrim>): void {
    const idx = activeSeamIndex.value;
    if (idx < 0 || idx >= seamTrims.value.length) return;
    const next = [...seamTrims.value];
    next[idx] = { ...(seamTrims.value[idx] ?? EMPTY_SEAM_TRIM), ...patch };
    seamTrims.value = next;
    wb.clearExport();
    wb.session.markDirty();
  }

  async function handleAutoDetectOverlap(): Promise<void> {
    const idx = activeSeamIndex.value;
    const upper = items.value[idx];
    const lower = items.value[idx + 1];
    const upperImg = upper ? imagesById.value.get(upper.id) : undefined;
    const lowerImg = lower ? imagesById.value.get(lower.id) : undefined;
    if (!upper || !lower || !upperImg || !lowerImg) return;

    detectingOverlap.value = true;
    wb.processing.value = true;
    wb.statusLabel.value = `Detecting scroll overlap on seam ${idx + 1}–${idx + 2}…`;
    wb.clearError();

    try {
      const [upperStrip, lowerStrip] = await Promise.all([
        extractNormalizedStripForOverlap(
          upperImg,
          upper.naturalWidth,
          upper.naturalHeight,
          upper.rotation,
          128,
        ),
        extractNormalizedStripForOverlap(
          lowerImg,
          lower.naturalWidth,
          lower.naturalHeight,
          lower.rotation,
          128,
        ),
      ]);
      const detected = await overlapRunner.detect(upperStrip, lowerStrip);
      if (detected.overlapPx > 0) {
        const px = Math.round(
          detected.overlapPx * (maxRotatedWidth(items.value) / Math.max(1, upperStrip.width)),
        );
        handleUpdateSeam({ overlapPx: px });
        wb.toast.show(`Detected ${px} px scroll overlap on seam ${idx + 1}–${idx + 2}.`, 'success');
      } else {
        wb.toast.show(
          'No matching scroll overlap detected — adjust manually with the slider.',
          'warning',
        );
      }
    } catch {
      wb.setError(
        'Overlap detection was cancelled or could not complete.',
        'OVERLAP_DETECT_FAILED',
      );
    } finally {
      detectingOverlap.value = false;
      wb.processing.value = false;
    }
  }

  function handleCancelProcessing(): void {
    overlapRunner.cancel();
    detectingOverlap.value = false;
    wb.processing.value = false;
  }

  async function handleExport(): Promise<void> {
    if (items.value.length === 0 || wb.processing.value || wb.guardrails.isBlocked.value) return;
    const s = settings.value;
    wb.processing.value = true;
    wb.statusLabel.value =
      s.exportFormat === 'pdf'
        ? 'Building metadata-free PDF locally…'
        : `Rendering EXIF-free ${s.exportFormat.toUpperCase()} locally…`;
    wb.clearError();
    wb.clearExport();

    try {
      const filename = buildStitchFilename(s.mode, s.exportFormat);
      if (s.exportFormat === 'pdf') {
        const raster = await exportStitchedImage(
          items.value,
          imagesById.value,
          layoutOptions.value,
          s.mode === 'id-sheet' ? 'jpeg' : 'png',
          92,
        );
        const pdf = await exportStitchedPdf({
          imageBytes: raster.bytes,
          mime: raster.mime,
          canvasWidth: raster.width,
          canvasHeight: raster.height,
          pageSize: s.pdfPageSize,
          layoutMode: s.mode,
        });
        const blob = new Blob([toExactArrayBuffer(pdf.bytes)], { type: 'application/pdf' });
        wb.setExport(blob, filename);
        wb.toast.show(
          `Downloaded ${filename} (${formatByteSize(blob.size)}, metadata stripped).`,
          'success',
        );
      } else {
        const exp = await exportStitchedImage(
          items.value,
          imagesById.value,
          layoutOptions.value,
          s.exportFormat,
          s.jpegQuality,
        );
        wb.setExport(exp.blob, filename);
        wb.toast.show(
          `Downloaded ${filename} (${exp.width}×${exp.height} px, ${formatByteSize(exp.blob.size)}).`,
          'success',
        );
      }
      wb.session.markClean();
    } catch {
      wb.setError(
        'Could not export stitched output locally.',
        s.exportFormat === 'pdf' ? 'PDF_EXPORT_FAILED' : 'IMAGE_EXPORT_FAILED',
        true,
      );
    } finally {
      wb.processing.value = false;
    }
  }

  async function handleCopyImage(): Promise<void> {
    if (items.value.length === 0 || wb.processing.value || wb.guardrails.isBlocked.value) return;
    if (
      typeof navigator === 'undefined' ||
      typeof navigator.clipboard.write !== 'function' ||
      typeof ClipboardItem === 'undefined'
    ) {
      wb.toast.show(
        'Image clipboard copy is unavailable in this browser — use Export PNG.',
        'warning',
      );
      return;
    }
    try {
      const blobPromise = exportStitchedImage(
        items.value,
        imagesById.value,
        { ...layoutOptions.value, exportFormat: 'png' },
        'png',
      ).then((e) => e.blob);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blobPromise })]);
      copiedImage.value = true;
      wb.toast.show('Copied stitched PNG to clipboard.', 'success');
      if (copiedTimer !== null) clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => {
        copiedImage.value = false;
      }, 1800);
    } catch {
      wb.toast.show('Could not copy image to clipboard — use Export PNG.', 'danger');
    }
  }

  function handleWipe(): void {
    if (previewCanvasRef.value) releaseCanvas(previewCanvasRef.value);
    items.value = [];
    imagesById.value = new Map();
    seamTrims.value = [];
    activeSeamIndex.value = 0;
    detectingOverlap.value = false;
    wb.resetBase();
  }

  wb.session.onDispose(() => {
    if (previewCanvasRef.value) releaseCanvas(previewCanvasRef.value);
  });

  watch([items, settings, seamTrims, zoomLevel], () => void nextTick().then(redrawPreview), {
    deep: true,
  });

  useKeyboardShortcuts(() => [
    wb.shortcutsToggleDef(),
    ...MODE_SHORTCUTS.map(([key, mode, label]) =>
      plainKeyShortcut(`mode-${mode}`, key, label, () => {
        if (items.value.length > 0) patchSettings({ mode });
      }),
    ),
    cmdKeyShortcut('save-export', 's', 'Export stitched file', () => void handleExport()),
    {
      ...cmdKeyShortcut('copy-image', 'c', 'Copy image to clipboard', () => void handleCopyImage()),
      requireEmptySelection: true,
    },
    escapeKeyShortcut(() => {
      if (wb.showShortcuts.value) wb.showShortcuts.value = false;
      else if (wb.mobileInspectorOpen.value) wb.mobileInspectorOpen.value = false;
    }, 'Close popover or sheet'),
  ]);

  onBeforeUnmount(() => {
    if (copiedTimer !== null) clearTimeout(copiedTimer);
  });

  return {
    ...wb,
    shortcutsList: STITCH_SHORTCUTS,
    items,
    activeSeamIndex,
    settings,
    zoomLevel,
    detectingOverlap,
    copiedImage,
    totalInputBytes,
    layoutPlan,
    pixelBudgetLabel,
    activeSeam,
    maxSeamOverlapPx,
    primaryExportLabel,
    handleFilesPicked,
    handleMoveItem,
    handleRotateItem,
    handleRemoveItem,
    patchSettings,
    handleUpdateSeam,
    handleResetSeam: () => handleUpdateSeam({ ...EMPTY_SEAM_TRIM }),
    handleAutoDetectOverlap,
    handleCancelProcessing,
    handleExport,
    handleCopyImage,
    handleWipe,
  };
}
