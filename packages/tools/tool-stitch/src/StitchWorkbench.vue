<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import {
  detectDeviceProfile,
  evaluateGuardrails,
  formatByteSize,
  getToolById,
  loadHtmlImage,
  rotateClockwise90,
  toExactArrayBuffer,
  type GuardrailWarning,
} from '@suite/core';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  isPrimaryModifier,
  ProcessingGuardrailStrip,
  ShortcutsPopover,
  SuiteButton,
  SuiteToast,
  useKeyboardShortcuts,
  useToolSession,
  type ShortcutDisplayItem,
} from '@suite/ui';
import StitchImageStrip, { type StitchLoadedItem } from './StitchImageStrip.vue';
import StitchInspector from './StitchInspector.vue';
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
  type StitchLayoutMode,
} from './stitch-layout.ts';

const tool = getToolById('stitch');
const session = useToolSession();
const overlapRunner = createOverlapDetectorRunner();

const shortcutsList: readonly ShortcutDisplayItem[] = [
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

const items = ref<StitchLoadedItem[]>([]);
const imagesById = shallowRef<Map<string, HTMLImageElement>>(new Map());
const seamTrims = ref<SeamTrim[]>([]);
const activeSeamIndex = ref(0);

const mode = ref<StitchLayoutMode>('vertical');
const gridColumns = ref<GridColumns>(2);
const idSheetPaper = ref<IdSheetPaper>('a4');
const idSheetSizing = ref<IdSheetSizing>('iso-id1');
const gapPx = ref(0);
const marginPx = ref(0);
const background = ref<StitchBackground>('white');
const exportFormat = ref<StitchExportFormat>('png');
const jpegQuality = ref(92);
const pdfPageSize = ref<PdfPageSize>('a4');
const zoomLevel = ref<'fit' | 'actual'>('fit');

const previewCanvasRef = ref<HTMLCanvasElement | null>(null);
const mobileInspectorOpen = ref(false);
const showShortcuts = ref(false);

const processing = ref(false);
const processingLabel = ref('Processing locally…');
const detectingOverlap = ref(false);
const guardrailWarnings = ref<readonly GuardrailWarning[]>([]);
const guardrailAccepted = ref(false);
const errorMessage = ref('');
const errorCode = ref('STITCH_EXPORT_FAILED');
const showDiagnostics = ref(false);
const toastMessage = ref('');
const copiedImage = ref(false);
const lastExportedFile = shallowRef<File | null>(null);
const lastExportedUrl = ref('');

let nextItemSeq = 0;
let copiedResetTimer: ReturnType<typeof setTimeout> | null = null;

const device = computed(() => detectDeviceProfile());

const totalInputBytes = computed<number>(() =>
  items.value.reduce((sum, item) => sum + item.byteSize, 0),
);

const layoutOptions = computed(() => ({
  mode: mode.value,
  gapPx: gapPx.value,
  marginPx: marginPx.value,
  gridColumns: gridColumns.value,
  idSheetPaper: idSheetPaper.value,
  idSheetSizing: idSheetSizing.value,
  seamTrims: seamTrims.value,
  isMobile: device.value.isMobile,
  isIosSafari: device.value.isIosSafari,
}));

const layoutPlan = computed(() => computeStitchLayout(items.value, layoutOptions.value));

const pixelBudgetLabel = computed<string>(() => {
  const usedMp = (layoutPlan.value.pixelCount / 1_000_000).toFixed(2);
  const capMp = (layoutPlan.value.maxPixels / 1_000_000).toFixed(1);
  return `${usedMp} / ${capMp} MP`;
});

const activeSeam = computed<SeamTrim>(
  () => seamTrims.value[activeSeamIndex.value] ?? EMPTY_SEAM_TRIM,
);

const maxSeamOverlapPx = computed<number>(() => {
  const upper = items.value[activeSeamIndex.value];
  const lower = items.value[activeSeamIndex.value + 1];
  if (!upper || !lower) return 240;
  const targetW = Math.max(
    ...items.value.map(
      (item) => getRotatedDimensions(item.naturalWidth, item.naturalHeight, item.rotation).width,
    ),
  );
  const lowerDims = getRotatedDimensions(lower.naturalWidth, lower.naturalHeight, lower.rotation);
  const normLowerH = Math.round(lowerDims.height * (targetW / Math.max(1, lowerDims.width)));
  return Math.max(40, Math.floor(normLowerH * 0.5));
});

const blockedByGuardrail = computed<boolean>(
  () => guardrailWarnings.value.length > 0 && !guardrailAccepted.value,
);

const primaryExportLabel = computed<string>(() => {
  if (processing.value) return 'Exporting…';
  if (exportFormat.value === 'pdf') return 'Export PDF';
  if (exportFormat.value === 'jpeg') return 'Export JPEG';
  return 'Export PNG';
});

function syncSeamTrimsLength(): void {
  const needed = Math.max(0, items.value.length - 1);
  const next: SeamTrim[] = [];
  for (let i = 0; i < needed; i++) {
    next.push(seamTrims.value[i] ?? { ...EMPTY_SEAM_TRIM });
  }
  seamTrims.value = next;
  if (activeSeamIndex.value >= needed) {
    activeSeamIndex.value = Math.max(0, needed - 1);
  }
}

function updateGuardrails(): void {
  const check = evaluateGuardrails({
    toolId: 'stitch',
    device: device.value,
    fileCount: items.value.length,
    totalBytes: totalInputBytes.value,
  });
  guardrailWarnings.value = check.softWarnings;
  if (!check.hasSoftWarning) {
    guardrailAccepted.value = true;
  } else if (guardrailWarnings.value.length > 0 && items.value.length > 0) {
    guardrailAccepted.value = false;
  }
}

function clearLastExport(): void {
  if (lastExportedUrl.value) {
    session.urls.revoke(lastExportedUrl.value);
    lastExportedUrl.value = '';
  }
  lastExportedFile.value = null;
}

function redrawPreview(): void {
  const canvas = previewCanvasRef.value;
  if (!canvas) return;
  if (items.value.length === 0) {
    canvas.width = 0;
    canvas.height = 0;
    return;
  }
  try {
    renderStitchedCanvas(canvas, items.value, imagesById.value, {
      ...layoutOptions.value,
      background: background.value,
      exportFormat: exportFormat.value,
      maxPreviewEdgePx: zoomLevel.value === 'actual' ? 2400 : 1280,
    });
  } catch {
    errorCode.value = 'PREVIEW_RENDER_FAILED';
    errorMessage.value = 'Could not render stitched preview canvas.';
    showDiagnostics.value = true;
  }
}

async function handleFilesPicked(files: File[]): Promise<void> {
  const imageFiles = files.filter((file) => !file.type || file.type.startsWith('image/'));
  if (imageFiles.length === 0) return;

  errorMessage.value = '';
  showDiagnostics.value = false;
  clearLastExport();

  const nextItems = [...items.value];
  const nextImages = new Map(imagesById.value);
  let loadedCount = 0;

  for (const file of imageFiles) {
    const thumbUrl = session.urls.create(file);
    const img = await loadHtmlImage(thumbUrl);
    if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
      session.urls.revoke(thumbUrl);
      continue;
    }
    const id = `img-${++nextItemSeq}`;
    nextImages.set(id, img);
    nextItems.push({
      id,
      name: file.name || `image-${nextItemSeq}.png`,
      byteSize: file.size,
      naturalWidth: img.naturalWidth,
      naturalHeight: img.naturalHeight,
      rotation: 0,
      thumbUrl,
    });
    loadedCount += 1;
  }

  if (loadedCount === 0) {
    errorCode.value = 'IMAGE_DECODE_FAILED';
    errorMessage.value = 'Could not decode the selected image file(s).';
    showDiagnostics.value = true;
    return;
  }

  imagesById.value = nextImages;
  items.value = nextItems;
  syncSeamTrimsLength();
  updateGuardrails();
  session.markDirty();

  await nextTick();
  redrawPreview();
}

function handleMoveItem(fromIndex: number, toIndex: number): void {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.value.length ||
    toIndex >= items.value.length ||
    fromIndex === toIndex
  ) {
    return;
  }
  const next = [...items.value];
  const [moved] = next.splice(fromIndex, 1);
  if (!moved) return;
  next.splice(toIndex, 0, moved);
  items.value = next;
  seamTrims.value = Array.from({ length: Math.max(0, next.length - 1) }, () => ({
    ...EMPTY_SEAM_TRIM,
  }));
  clearLastExport();
  session.markDirty();
}

function handleRotateItem(id: string): void {
  items.value = items.value.map((item) =>
    item.id === id ? { ...item, rotation: rotateClockwise90(item.rotation) } : item,
  );
  clearLastExport();
  session.markDirty();
}

function handleRemoveItem(id: string): void {
  const target = items.value.find((item) => item.id === id);
  if (!target) return;
  session.urls.revoke(target.thumbUrl);
  const nextImages = new Map(imagesById.value);
  nextImages.delete(id);
  imagesById.value = nextImages;
  items.value = items.value.filter((item) => item.id !== id);
  syncSeamTrimsLength();
  updateGuardrails();
  clearLastExport();

  if (items.value.length === 0) {
    handleWipe();
  } else {
    session.markDirty();
  }
}

function handleModeChange(nextMode: StitchLayoutMode): void {
  mode.value = nextMode;
  if (nextMode === 'id-sheet') {
    pdfPageSize.value = idSheetPaper.value;
    if (background.value === 'transparent') {
      background.value = 'white';
    }
  } else if (nextMode === 'grid' && gapPx.value === 0) {
    gapPx.value = 12;
  }
  clearLastExport();
}

function handleIdPaperChange(nextPaper: IdSheetPaper): void {
  idSheetPaper.value = nextPaper;
  if (mode.value === 'id-sheet') {
    pdfPageSize.value = nextPaper;
  }
  clearLastExport();
}

function handleExportFormatChange(nextFormat: StitchExportFormat): void {
  exportFormat.value = nextFormat;
  if (nextFormat !== 'png' && background.value === 'transparent') {
    background.value = 'white';
  }
  clearLastExport();
}

function handleUpdateSeam(patch: Partial<SeamTrim>): void {
  const idx = activeSeamIndex.value;
  if (idx < 0 || idx >= seamTrims.value.length) return;
  const current = seamTrims.value[idx] ?? EMPTY_SEAM_TRIM;
  const next = [...seamTrims.value];
  next[idx] = { ...current, ...patch };
  seamTrims.value = next;
  clearLastExport();
  session.markDirty();
}

function handleResetSeam(): void {
  handleUpdateSeam({ ...EMPTY_SEAM_TRIM });
}

async function handleAutoDetectOverlap(): Promise<void> {
  const idx = activeSeamIndex.value;
  const upperItem = items.value[idx];
  const lowerItem = items.value[idx + 1];
  if (!upperItem || !lowerItem) return;
  const upperImg = imagesById.value.get(upperItem.id);
  const lowerImg = imagesById.value.get(lowerItem.id);
  if (!upperImg || !lowerImg) return;

  detectingOverlap.value = true;
  processing.value = true;
  processingLabel.value = `Detecting scroll overlap on seam ${idx + 1}–${idx + 2}…`;
  errorMessage.value = '';
  showDiagnostics.value = false;

  try {
    const sampleWidth = 128;
    const [upperStrip, lowerStrip] = await Promise.all([
      extractNormalizedStripForOverlap(
        upperImg,
        upperItem.naturalWidth,
        upperItem.naturalHeight,
        upperItem.rotation,
        sampleWidth,
      ),
      extractNormalizedStripForOverlap(
        lowerImg,
        lowerItem.naturalWidth,
        lowerItem.naturalHeight,
        lowerItem.rotation,
        sampleWidth,
      ),
    ]);

    const detected = await overlapRunner.detect(upperStrip, lowerStrip);
    if (detected.overlapPx > 0) {
      const targetW = Math.max(
        ...items.value.map(
          (item) =>
            getRotatedDimensions(item.naturalWidth, item.naturalHeight, item.rotation).width,
        ),
      );
      const scaleToOutput = targetW / Math.max(1, upperStrip.width);
      const overlapOutputPx = Math.round(detected.overlapPx * scaleToOutput);
      handleUpdateSeam({ overlapPx: overlapOutputPx });
      toastMessage.value = `Detected ${overlapOutputPx} px scroll overlap on seam ${idx + 1}–${idx + 2}.`;
    } else {
      toastMessage.value = 'No matching scroll overlap detected — adjust manually with the slider.';
    }
  } catch {
    errorCode.value = 'OVERLAP_DETECT_FAILED';
    errorMessage.value = 'Overlap detection was cancelled or could not complete.';
  } finally {
    detectingOverlap.value = false;
    processing.value = false;
  }
}

function handleCancelProcessing(): void {
  overlapRunner.cancel();
  detectingOverlap.value = false;
  processing.value = false;
}

function triggerBrowserDownload(url: string, filename: string): void {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}

async function handleExport(): Promise<void> {
  if (items.value.length === 0 || processing.value || blockedByGuardrail.value) return;

  processing.value = true;
  processingLabel.value =
    exportFormat.value === 'pdf'
      ? 'Building metadata-free PDF locally…'
      : `Rendering EXIF-free ${exportFormat.value.toUpperCase()} locally…`;
  errorMessage.value = '';
  showDiagnostics.value = false;
  clearLastExport();

  try {
    const filename = buildStitchFilename(mode.value, exportFormat.value);
    if (exportFormat.value === 'pdf') {
      const rasterFormat: 'png' | 'jpeg' = mode.value === 'id-sheet' ? 'jpeg' : 'png';
      const raster = await exportStitchedImage(
        items.value,
        imagesById.value,
        {
          ...layoutOptions.value,
          background: background.value,
          exportFormat: 'pdf',
        },
        rasterFormat,
        92,
      );
      const pdf = await exportStitchedPdf({
        imageBytes: raster.bytes,
        mime: raster.mime,
        canvasWidth: raster.width,
        canvasHeight: raster.height,
        pageSize: pdfPageSize.value,
        layoutMode: mode.value,
      });
      const blob = new Blob([toExactArrayBuffer(pdf.bytes)], { type: 'application/pdf' });
      const url = session.urls.create(blob);
      lastExportedUrl.value = url;
      lastExportedFile.value = new File([blob], filename, { type: 'application/pdf' });
      triggerBrowserDownload(url, filename);
      session.markClean();
      toastMessage.value = `Downloaded ${filename} (${formatByteSize(blob.size)}, metadata stripped).`;
    } else {
      const exported = await exportStitchedImage(
        items.value,
        imagesById.value,
        {
          ...layoutOptions.value,
          background: background.value,
          exportFormat: exportFormat.value,
        },
        exportFormat.value,
        jpegQuality.value,
      );
      const url = session.urls.create(exported.blob);
      lastExportedUrl.value = url;
      lastExportedFile.value = new File([exported.blob], filename, { type: exported.mime });
      triggerBrowserDownload(url, filename);
      session.markClean();
      toastMessage.value = `Downloaded ${filename} (${exported.width}×${exported.height} px, ${formatByteSize(exported.blob.size)}).`;
    }
  } catch {
    errorCode.value = exportFormat.value === 'pdf' ? 'PDF_EXPORT_FAILED' : 'IMAGE_EXPORT_FAILED';
    errorMessage.value = 'Could not export stitched output locally.';
    showDiagnostics.value = true;
  } finally {
    processing.value = false;
  }
}

async function handleCopyImage(): Promise<void> {
  if (items.value.length === 0 || processing.value || blockedByGuardrail.value) return;
  try {
    const exported = await exportStitchedImage(
      items.value,
      imagesById.value,
      {
        ...layoutOptions.value,
        background: background.value,
        exportFormat: 'png',
      },
      'png',
    );
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.write === 'function' &&
      typeof ClipboardItem !== 'undefined'
    ) {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': exported.blob })]);
      copiedImage.value = true;
      toastMessage.value = 'Copied stitched PNG to clipboard.';
      if (copiedResetTimer !== null) clearTimeout(copiedResetTimer);
      copiedResetTimer = setTimeout(() => {
        copiedImage.value = false;
      }, 1800);
      return;
    }
    toastMessage.value = 'Image clipboard copy is unavailable in this browser — use Export PNG.';
  } catch {
    toastMessage.value = 'Could not copy image to clipboard — use Export PNG.';
  }
}

function handleWipe(): void {
  overlapRunner.cancel();
  if (previewCanvasRef.value) {
    previewCanvasRef.value.width = 0;
    previewCanvasRef.value.height = 0;
  }
  clearLastExport();
  session.cleanup();
  items.value = [];
  imagesById.value = new Map();
  seamTrims.value = [];
  activeSeamIndex.value = 0;
  guardrailWarnings.value = [];
  guardrailAccepted.value = false;
  errorMessage.value = '';
  showDiagnostics.value = false;
  mobileInspectorOpen.value = false;
  showShortcuts.value = false;
  processing.value = false;
  detectingOverlap.value = false;
  session.markClean();
}

function onStagePaste(event: ClipboardEvent): void {
  if (items.value.length === 0) return;
  const files = event.clipboardData?.files;
  if (files && files.length > 0) {
    void handleFilesPicked(Array.from(files));
  }
}

session.onCleanup(() => {
  overlapRunner.dispose();
  if (previewCanvasRef.value) {
    previewCanvasRef.value.width = 0;
    previewCanvasRef.value.height = 0;
  }
});

watch(
  [
    items,
    mode,
    gridColumns,
    idSheetPaper,
    idSheetSizing,
    gapPx,
    marginPx,
    background,
    exportFormat,
    seamTrims,
    zoomLevel,
  ],
  () => {
    void nextTick().then(() => {
      redrawPreview();
    });
  },
  { deep: true },
);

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
    id: 'mode-vertical',
    keys: '1',
    label: 'Vertical Stitch',
    match: (e) => !e.metaKey && !e.ctrlKey && !e.altKey && e.key === '1',
    handler: () => {
      if (items.value.length > 0) handleModeChange('vertical');
    },
  },
  {
    id: 'mode-horizontal',
    keys: '2',
    label: 'Horizontal Side-by-Side',
    match: (e) => !e.metaKey && !e.ctrlKey && !e.altKey && e.key === '2',
    handler: () => {
      if (items.value.length > 0) handleModeChange('horizontal');
    },
  },
  {
    id: 'mode-grid',
    keys: '3',
    label: 'Clean Grid',
    match: (e) => !e.metaKey && !e.ctrlKey && !e.altKey && e.key === '3',
    handler: () => {
      if (items.value.length > 0) handleModeChange('grid');
    },
  },
  {
    id: 'mode-id-sheet',
    keys: '4',
    label: 'ID Card Sheet',
    match: (e) => !e.metaKey && !e.ctrlKey && !e.altKey && e.key === '4',
    handler: () => {
      if (items.value.length > 0) handleModeChange('id-sheet');
    },
  },
  {
    id: 'save-export',
    keys: '⌘S',
    label: 'Export stitched file',
    allowInInput: true,
    match: (e) => isPrimaryModifier(e) && e.key.toLowerCase() === 's',
    handler: () => {
      void handleExport();
    },
  },
  {
    id: 'copy-image',
    keys: '⌘C',
    label: 'Copy image to clipboard',
    requireEmptySelection: true,
    match: (e) => isPrimaryModifier(e) && e.key.toLowerCase() === 'c',
    handler: () => {
      void handleCopyImage();
    },
  },
  {
    id: 'escape',
    keys: 'Esc',
    label: 'Close popover or sheet',
    allowInInput: true,
    match: (e) => e.key === 'Escape',
    handler: () => {
      if (showShortcuts.value) showShortcuts.value = false;
      else if (mobileInspectorOpen.value) mobileInspectorOpen.value = false;
    },
  },
]);

onMounted(() => {
  if (typeof window !== 'undefined') {
    window.addEventListener('paste', onStagePaste);
  }
});

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('paste', onStagePaste);
  }
  if (copiedResetTimer !== null) clearTimeout(copiedResetTimer);
  overlapRunner.dispose();
  if (previewCanvasRef.value) {
    previewCanvasRef.value.width = 0;
    previewCanvasRef.value.height = 0;
  }
});
</script>

<template>
  <!-- STAGE 1: Centered focal dropzone + multi-image paste -->
  <section
    v-if="items.length === 0"
    class="mx-auto flex w-full max-w-lg flex-1 flex-col items-center justify-center py-8"
  >
    <header class="mb-6 text-center">
      <h1 class="text-xl font-medium tracking-tight text-ink">
        {{ tool.name }}
      </h1>
      <p class="mt-1.5 text-sm leading-relaxed text-ink-secondary">
        Stitch screenshots with seam overlap trim, build clean photo grids, or center front &amp;
        back ID cards on a print-ready sheet.
      </p>
    </header>

    <FileDropzone
      title="Drop, pick, or paste (⌘/Ctrl+V) 2+ images"
      formats="PNG · JPEG · WebP"
      accept="image/png,image/jpeg,image/webp"
      multiple
      enable-paste
      button-label="Choose images"
      @files="handleFilesPicked"
    />

    <p v-if="errorMessage" role="alert" class="mt-3 text-xs text-danger">
      {{ errorMessage }}
    </p>
  </section>

  <!-- STAGE 2: Active stitch & layout workbench -->
  <section v-else class="flex w-full flex-1 flex-col gap-3.5 py-1">
    <header class="flex items-start justify-between gap-3 sm:items-center">
      <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
        <h1 class="shrink-0 text-sm font-medium tracking-tight text-ink">
          {{ tool.name }}
        </h1>
        <span class="hidden h-3.5 w-px shrink-0 bg-border sm:inline-block" aria-hidden="true" />
        <p class="w-full truncate font-mono text-xs text-ink-secondary tabular-nums sm:w-auto">
          {{ items.length }} {{ items.length === 1 ? 'image' : 'images' }} ·
          {{ layoutPlan.width }}×{{ layoutPlan.height }} px · {{ pixelBudgetLabel }}
          <span v-if="layoutPlan.wasClamped" class="text-warning">
            · Scaled to fit browser canvas limit
          </span>
        </p>
      </div>

      <div class="flex shrink-0 items-center gap-1.5">
        <SuiteButton
          variant="outline"
          compact
          class="md:hidden"
          @click="mobileInspectorOpen = true"
        >
          Settings
        </SuiteButton>
        <ShortcutsPopover
          :open="showShortcuts"
          :shortcuts="shortcutsList"
          @toggle="showShortcuts = !showShortcuts"
          @close="showShortcuts = false"
        />
      </div>
    </header>

    <ProcessingGuardrailStrip
      :active="processing"
      :status-label="processingLabel"
      :warnings="guardrailWarnings"
      :override-accepted="guardrailAccepted"
      @cancel="handleCancelProcessing"
      @override="guardrailAccepted = true"
    />

    <DiagnosticsBanner
      v-if="showDiagnostics"
      :input="{
        toolId: 'stitch',
        errorCode,
        message: errorMessage,
        fileSizeBytes: totalInputBytes,
      }"
      variant="error"
      @dismiss="showDiagnostics = false"
    />

    <div class="flex min-h-0 flex-1 flex-col gap-4 md:flex-row md:items-start">
      <!-- Main Stage: Preview Canvas + Reorder Strip -->
      <div class="flex min-w-0 flex-1 flex-col gap-3">
        <div class="flex flex-1 flex-col rounded-lg border border-border bg-surface">
          <div
            class="flex items-center justify-between gap-2 border-b border-border px-3 py-2 text-xs"
          >
            <span class="font-medium text-ink"> Live preview </span>
            <button
              type="button"
              class="rounded border border-border px-2 py-1 font-mono text-xs text-ink-secondary hover:bg-surface-subtle hover:text-ink cursor-pointer"
              @click="zoomLevel = zoomLevel === 'fit' ? 'actual' : 'fit'"
            >
              {{ zoomLevel === 'fit' ? 'Fit' : '100%' }}
            </button>
          </div>

          <div
            class="suite-checker-backdrop flex min-h-64 flex-1 items-center justify-center overflow-auto p-4"
          >
            <canvas
              ref="previewCanvasRef"
              role="img"
              :aria-label="`Stitched preview canvas (${layoutPlan.width} by ${layoutPlan.height} pixels)`"
              class="rounded border border-border/60 bg-transparent shadow-xs"
              :class="
                zoomLevel === 'fit' ? 'max-h-[58dvh] max-w-full object-contain' : 'max-w-none'
              "
            />
          </div>
        </div>

        <StitchImageStrip
          :items
          :mode
          :active-seam-index
          :disabled="processing"
          @move="handleMoveItem"
          @rotate="handleRotateItem"
          @remove="handleRemoveItem"
          @select-seam="activeSeamIndex = $event"
        />
      </div>

      <!-- Collapsible Inspector / Mobile Bottom Sheet -->
      <StitchInspector
        :mobile-open="mobileInspectorOpen"
        :mode
        :grid-columns
        :id-sheet-paper
        :id-sheet-sizing
        :gap-px
        :margin-px
        :background
        :export-format
        :jpeg-quality
        :pdf-page-size
        :image-count="items.length"
        :active-seam-index
        :active-seam
        :max-seam-overlap-px
        :detecting-overlap
        :disabled="processing"
        @update:mobile-open="mobileInspectorOpen = $event"
        @update:mode="handleModeChange"
        @update:grid-columns="gridColumns = $event"
        @update:id-sheet-paper="handleIdPaperChange"
        @update:id-sheet-sizing="idSheetSizing = $event"
        @update:gap-px="gapPx = $event"
        @update:margin-px="marginPx = $event"
        @update:background="background = $event"
        @update:export-format="handleExportFormatChange"
        @update:jpeg-quality="jpegQuality = $event"
        @update:pdf-page-size="pdfPageSize = $event"
        @update-seam="handleUpdateSeam"
        @auto-detect-overlap="handleAutoDetectOverlap"
        @reset-seam="handleResetSeam"
        @add-files="handleFilesPicked"
      />
    </div>

    <!-- Pinned Bottom Action / Export Bar -->
    <div
      class="sticky bottom-0 -mx-4 border-t border-border bg-surface/95 px-4 py-2.5 backdrop-blur-xs md:static md:mx-0 md:rounded-lg md:border md:bg-surface md:px-3.5"
    >
      <ActionExportBar
        :share-file="lastExportedFile"
        clear-label="Wipe"
        :disabled="processing"
        @clear="handleWipe"
      >
        <SuiteButton
          variant="primary"
          shortcut="⌘S"
          :disabled="processing || blockedByGuardrail"
          @click="handleExport"
        >
          {{ primaryExportLabel }}
        </SuiteButton>
        <SuiteButton
          variant="outline"
          shortcut="⌘C"
          :disabled="processing || blockedByGuardrail"
          @click="handleCopyImage"
        >
          <span :class="copiedImage ? 'text-success' : ''">
            {{ copiedImage ? 'Copied ✓' : 'Copy image' }}
          </span>
        </SuiteButton>
      </ActionExportBar>
    </div>

    <SuiteToast :message="toastMessage" tone="success" @dismiss="toastMessage = ''" />
  </section>
</template>
