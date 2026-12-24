<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import {
  detectDeviceProfile,
  evaluateGuardrails,
  formatByteSize,
  getToolById,
  toExactArrayBuffer,
  type GuardrailWarning,
} from '@suite/core';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  InspectorPanel,
  isPrimaryModifier,
  ProcessingGuardrailStrip,
  SegmentedControl,
  ShortcutsPopover,
  SuiteButton,
  SuiteInput,
  SuiteToast,
  useKeyboardShortcuts,
  useToolSession,
  type SegmentedOption,
  type ShortcutDisplayItem,
} from '@suite/ui';
import {
  CURATED_MARKUP_COLORS,
  CURATED_THICKNESSES,
  createHistory,
  hasAnyVisualEdits,
  INITIAL_EDITOR_STATE,
  normalizeRectFromPoints,
  pushHistory,
  redoHistory,
  remapOperationsForCrop,
  remapOperationsForFlipH,
  remapOperationsForFlipV,
  remapOperationsForRotate90,
  renderEditedCanvas,
  rotateClockwise,
  undoHistory,
  type CanvasOperation,
  type EditorStateSnapshot,
  type EditToolMode,
  type NormalizedPoint,
  type NormalizedRect,
} from './editor-engine.ts';
import { inspectImageMetadata, type InspectedMetadata } from './exif-inspector.ts';
import { stripImageMetadataLossless } from './metadata-stripper.ts';

const tool = getToolById('edit');
const session = useToolSession();

const exportFormatOptions: readonly SegmentedOption[] = [
  { value: 'png', label: 'PNG' },
  { value: 'jpeg', label: 'JPEG' },
];

const shortcutsList: readonly ShortcutDisplayItem[] = [
  { keys: 'B', label: 'Redact box' },
  { keys: 'C', label: 'Crop' },
  { keys: 'A', label: 'Arrow' },
  { keys: 'T', label: 'Text label' },
  { keys: 'R', label: 'Rotate 90°' },
  { keys: '⌘/Ctrl + Z', label: 'Undo' },
  { keys: '⌘/Ctrl + ⇧ + Z', label: 'Redo' },
  { keys: '⌘/Ctrl + S', label: 'Export image' },
  { keys: '⌘/Ctrl + C', label: 'Copy image to clipboard' },
  { keys: 'Esc', label: 'Cancel / close' },
  { keys: '?', label: 'Toggle shortcuts' },
];

const sourceFile = shallowRef<File | null>(null);
const sourceImage = shallowRef<HTMLImageElement | null>(null);
const previewUrl = ref('');
const naturalWidth = ref(0);
const naturalHeight = ref(0);
const canvasWidth = ref(0);
const canvasHeight = ref(0);
const scaledForMobile = ref(false);
const metadata = ref<InspectedMetadata | null>(null);
const inspecting = ref(false);

const canvasRef = ref<HTMLCanvasElement | null>(null);
const canvasActivated = ref(false);
const history = ref(createHistory<EditorStateSnapshot>(INITIAL_EDITOR_STATE));
const activeTool = ref<EditToolMode>('redact-box');
const markupColor = ref<string>(CURATED_MARKUP_COLORS[0]?.hex ?? '#dc2626');
const markupThickness = ref<number>(4);
const textDraft = ref('');
const pendingTextPoint = ref<NormalizedPoint | null>(null);
const exportFormat = ref<'png' | 'jpeg'>('png');

// Pointer drag state
let dragStart: NormalizedPoint | null = null;
const draftOp = ref<CanvasOperation | null>(null);
const draftCropRect = ref<NormalizedRect | null>(null);

// Export state
const exportedUrl = ref('');
const exportedName = ref('');
const exportedFile = shallowRef<File | null>(null);
const exportSummary = ref('');

// Shell / Guardrail state
const mobileInspectorOpen = ref(false);
const showShortcuts = ref(false);
const guardrailWarnings = ref<readonly GuardrailWarning[]>([]);
const guardrailAccepted = ref(false);
const fatalGuardrailMessage = ref('');
const errorMessage = ref('');
const showDiagnostics = ref(false);
const toastMessage = ref('');

const downloadAnchorRef = shallowRef<HTMLAnchorElement | null>(null);

const editorState = computed(() => history.value.present);
const hasVisualEdits = computed(() => hasAnyVisualEdits(editorState.value));
const canUndo = computed(() => history.value.past.length > 0);
const canRedo = computed(() => history.value.future.length > 0);

const blockedByGuardrail = computed(
  () =>
    Boolean(fatalGuardrailMessage.value) ||
    (guardrailWarnings.value.length > 0 && !guardrailAccepted.value),
);

function buildOutputFilename(original: string, extOverride?: 'png' | 'jpg'): string {
  const dot = original.lastIndexOf('.');
  const base = dot > 0 ? original.slice(0, dot) : original || 'image';
  if (extOverride) {
    return `${base}-edited.${extOverride}`;
  }
  const ext = dot > 0 ? original.slice(dot) : '';
  return `${base}-clean${ext}`;
}

function clearExport(): void {
  if (exportedUrl.value) {
    session.urls.revoke(exportedUrl.value);
    exportedUrl.value = '';
  }
  exportedName.value = '';
  exportedFile.value = null;
  exportSummary.value = '';
}

function redrawCanvas(): void {
  const canvas = canvasRef.value;
  const img = sourceImage.value;
  if (!canvas || !img) return;
  const device = detectDeviceProfile();
  const rendered = renderEditedCanvas(canvas, img, editorState.value, {
    isMobile: device.isMobile,
    draftOp: draftOp.value,
    draftCropRect: draftCropRect.value,
  });
  canvasWidth.value = rendered.width;
  canvasHeight.value = rendered.height;
  scaledForMobile.value = rendered.scaledForMobile;
}

function commitState(next: EditorStateSnapshot): void {
  history.value = pushHistory(history.value, next);
  clearExport();
  if (hasAnyVisualEdits(next)) {
    session.markDirty();
  } else {
    session.markClean();
  }
}

function handleUndo(): void {
  if (!canUndo.value) return;
  history.value = undoHistory(history.value);
  clearExport();
  if (!hasVisualEdits.value) session.markClean();
}

function handleRedo(): void {
  if (!canRedo.value) return;
  history.value = redoHistory(history.value);
  clearExport();
  if (hasVisualEdits.value) session.markDirty();
}

function handleRotate90(): void {
  if (!sourceImage.value) return;
  canvasActivated.value = true;
  commitState({
    ...editorState.value,
    rotation: rotateClockwise(editorState.value.rotation),
    operations: remapOperationsForRotate90(editorState.value.operations),
  });
}

function handleFlipH(): void {
  if (!sourceImage.value) return;
  canvasActivated.value = true;
  commitState({
    ...editorState.value,
    flipH: !editorState.value.flipH,
    operations: remapOperationsForFlipH(editorState.value.operations),
  });
}

function handleFlipV(): void {
  if (!sourceImage.value) return;
  canvasActivated.value = true;
  commitState({
    ...editorState.value,
    flipV: !editorState.value.flipV,
    operations: remapOperationsForFlipV(editorState.value.operations),
  });
}

function handleApplyCrop(): void {
  const rect = draftCropRect.value;
  if (!rect || rect.width < 0.02 || rect.height < 0.02) {
    draftCropRect.value = null;
    return;
  }
  const existing = editorState.value.crop;
  const combined: NormalizedRect = existing
    ? {
        x: existing.x + rect.x * existing.width,
        y: existing.y + rect.y * existing.height,
        width: rect.width * existing.width,
        height: rect.height * existing.height,
      }
    : rect;
  draftCropRect.value = null;
  commitState({
    ...editorState.value,
    crop: combined,
    operations: remapOperationsForCrop(editorState.value.operations, rect),
  });
  activeTool.value = 'redact-box';
  toastMessage.value = 'Crop applied.';
}

function handleCommitText(): void {
  const at = pendingTextPoint.value;
  const text = textDraft.value.trim();
  pendingTextPoint.value = null;
  textDraft.value = '';
  if (!at || !text) return;
  commitState({
    ...editorState.value,
    operations: [
      ...editorState.value.operations,
      {
        kind: 'text',
        at,
        text,
        color: markupColor.value,
        thickness: markupThickness.value,
      },
    ],
  });
}

function getNormalizedPoint(event: PointerEvent): NormalizedPoint | null {
  const canvas = canvasRef.value;
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return {
    x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
    y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
  };
}

function buildDraftFromPoints(
  start: NormalizedPoint,
  current: NormalizedPoint,
): CanvasOperation | null {
  const mode = activeTool.value;
  if (mode === 'crop' || mode === 'text') return null;
  if (mode === 'arrow' || mode === 'line') {
    return {
      kind: mode,
      from: start,
      to: current,
      color: markupColor.value,
      thickness: markupThickness.value,
    };
  }
  const rect = normalizeRectFromPoints(start, current);
  if (mode === 'redact-box' || mode === 'redact-blur' || mode === 'redact-pixelate') {
    return { kind: mode, rect };
  }
  return {
    kind: mode,
    rect,
    color: markupColor.value,
    thickness: markupThickness.value,
  };
}

function onStagePointerDown(event: PointerEvent): void {
  if (blockedByGuardrail.value || !sourceImage.value) return;
  if (!canvasActivated.value) {
    const target = event.currentTarget;
    const rect = target instanceof HTMLElement ? target.getBoundingClientRect() : null;
    const initialPt =
      rect && rect.width > 0 && rect.height > 0
        ? {
            x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
            y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
          }
        : null;
    canvasActivated.value = true;
    void nextTick().then(() => {
      redrawCanvas();
      if (!initialPt) return;
      if (activeTool.value === 'text') {
        pendingTextPoint.value = initialPt;
        return;
      }
      dragStart = initialPt;
      if (activeTool.value === 'crop') {
        draftCropRect.value = normalizeRectFromPoints(initialPt, initialPt);
      }
    });
    return;
  }
  onCanvasPointerDown(event);
}

function onCanvasPointerDown(event: PointerEvent): void {
  if (blockedByGuardrail.value || !sourceImage.value) return;
  const pt = getNormalizedPoint(event);
  if (!pt) return;

  if (activeTool.value === 'text') {
    pendingTextPoint.value = pt;
    return;
  }

  dragStart = pt;
  draftOp.value = null;
  if (activeTool.value === 'crop') {
    draftCropRect.value = normalizeRectFromPoints(pt, pt);
  }
  canvasRef.value?.setPointerCapture(event.pointerId);
}

function onCanvasPointerMove(event: PointerEvent): void {
  if (!dragStart) return;
  const pt = getNormalizedPoint(event);
  if (!pt) return;

  if (activeTool.value === 'crop') {
    draftCropRect.value = normalizeRectFromPoints(dragStart, pt);
  } else {
    draftOp.value = buildDraftFromPoints(dragStart, pt);
  }
  redrawCanvas();
}

function onCanvasPointerUp(event: PointerEvent): void {
  if (!dragStart) return;
  const pt = getNormalizedPoint(event);
  const start = dragStart;
  dragStart = null;

  if (!pt) {
    draftOp.value = null;
    redrawCanvas();
    return;
  }

  if (activeTool.value === 'crop') {
    draftCropRect.value = normalizeRectFromPoints(start, pt);
    redrawCanvas();
    return;
  }

  const finalOp = buildDraftFromPoints(start, pt);
  draftOp.value = null;
  if (!finalOp) {
    redrawCanvas();
    return;
  }

  const isTiny =
    'from' in finalOp
      ? Math.hypot(finalOp.to.x - finalOp.from.x, finalOp.to.y - finalOp.from.y) < 0.01
      : 'at' in finalOp
        ? false
        : finalOp.rect.width < 0.01 && finalOp.rect.height < 0.01;

  if (!isTiny) {
    commitState({
      ...editorState.value,
      operations: [...editorState.value.operations, finalOp],
    });
  }
  redrawCanvas();
}

function loadImageElement(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.addEventListener('load', () => resolve(img), { once: true });
    img.addEventListener('error', () => resolve(null), { once: true });
    img.src = url;
  });
}

async function handleFilesPicked(files: File[]): Promise<void> {
  const file = files[0];
  if (!file) return;

  handleReset();
  sourceFile.value = file;
  previewUrl.value = session.urls.create(file);

  const img = await loadImageElement(previewUrl.value);
  if (!img || img.naturalWidth === 0) {
    errorMessage.value = 'Could not decode image file.';
    return;
  }
  sourceImage.value = img;
  naturalWidth.value = img.naturalWidth;
  naturalHeight.value = img.naturalHeight;
  canvasWidth.value = img.naturalWidth;
  canvasHeight.value = img.naturalHeight;

  const device = detectDeviceProfile();
  const check = evaluateGuardrails({
    toolId: 'edit',
    device,
    totalBytes: file.size,
    imageWidth: img.naturalWidth,
    imageHeight: img.naturalHeight,
    isLosslessMetadataOnly: true,
  });
  guardrailWarnings.value = check.softWarnings;
  guardrailAccepted.value = !check.hasSoftWarning;
  if (check.fatalFlags.exceedsLosslessBypassLimit) {
    fatalGuardrailMessage.value = 'Image exceeds the 50 MB limit.';
  }

  inspecting.value = true;
  try {
    metadata.value = await inspectImageMetadata(file);
  } catch {
    metadata.value = { hasMetadata: false, hasGps: false, entries: [] };
  } finally {
    inspecting.value = false;
  }
}

async function renderCanvasToBlob(format: 'png' | 'jpeg'): Promise<Blob> {
  if (!canvasActivated.value) {
    canvasActivated.value = true;
    await nextTick();
  }
  const canvas = canvasRef.value;
  if (!canvas) {
    throw new Error('Canvas is empty.');
  }
  // Ensure crop overlay is NOT baked into export
  const savedDraftCrop = draftCropRect.value;
  draftCropRect.value = null;
  redrawCanvas();
  if (canvas.width <= 0 || canvas.height <= 0) {
    throw new Error('Canvas is empty.');
  }
  try {
    const mime = format === 'jpeg' ? 'image/jpeg' : 'image/png';
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error('Canvas export failed.'));
        },
        mime,
        format === 'jpeg' ? 0.92 : undefined,
      );
    });
  } finally {
    draftCropRect.value = savedDraftCrop;
    redrawCanvas();
  }
}

async function handleExport(): Promise<void> {
  const file = sourceFile.value;
  if (!file || blockedByGuardrail.value) return;

  errorMessage.value = '';
  showDiagnostics.value = false;
  clearExport();

  try {
    if (!hasVisualEdits.value) {
      // Zero visual edits: bypass Canvas completely and run lossless binary metadata stripper!
      const raw = new Uint8Array(await file.arrayBuffer());
      const stripped = stripImageMetadataLossless(raw);
      const mime = file.type || 'application/octet-stream';
      const blob = new Blob([toExactArrayBuffer(stripped.bytes)], { type: mime });
      const outName = buildOutputFilename(file.name);

      exportedUrl.value = session.urls.create(blob);
      exportedName.value = outName;
      exportedFile.value = new File([blob], outName, { type: mime });
      exportSummary.value =
        stripped.strippedBytes > 0
          ? `Losslessly removed ${formatByteSize(stripped.strippedBytes)} (${stripped.strippedSegments.join(', ')}) — pixels untouched.`
          : 'No removable EXIF/XMP/text chunks detected — verified clean without re-encoding.';
      toastMessage.value = 'Metadata stripped losslessly.';
      return;
    }

    const blob = await renderCanvasToBlob(exportFormat.value);
    const ext = exportFormat.value === 'jpeg' ? 'jpg' : 'png';
    const outName = buildOutputFilename(file.name, ext);
    exportedUrl.value = session.urls.create(blob);
    exportedName.value = outName;
    exportedFile.value = new File([blob], outName, { type: blob.type });
    exportSummary.value = `Exported ${exportFormat.value.toUpperCase()} (${canvasWidth.value}×${canvasHeight.value} px, ${formatByteSize(blob.size)}) with all metadata stripped.`;
    session.markClean();
    toastMessage.value = `Export ready (${outName}).`;
  } catch {
    errorMessage.value = 'Could not export edited image locally.';
    showDiagnostics.value = true;
  }
}

async function handleCopyImage(): Promise<void> {
  if (!sourceImage.value || blockedByGuardrail.value) return;
  try {
    const pngBlob = await renderCanvasToBlob('png');
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.write === 'function' &&
      typeof ClipboardItem !== 'undefined'
    ) {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
      toastMessage.value = 'Image copied to clipboard.';
    } else {
      toastMessage.value = 'Image clipboard copy is not supported in this browser; use Download.';
    }
  } catch {
    toastMessage.value = 'Clipboard copy blocked by browser; use Download.';
  }
}

function setExportFormat(next: string): void {
  if (next === 'png' || next === 'jpeg') {
    exportFormat.value = next;
  }
}

function handleReset(): void {
  clearExport();
  if (previewUrl.value) {
    session.urls.revoke(previewUrl.value);
    previewUrl.value = '';
  }
  const canvas = canvasRef.value;
  if (canvas) {
    canvas.width = 0;
    canvas.height = 0;
  }
  sourceFile.value = null;
  sourceImage.value = null;
  canvasActivated.value = false;
  naturalWidth.value = 0;
  naturalHeight.value = 0;
  canvasWidth.value = 0;
  canvasHeight.value = 0;
  scaledForMobile.value = false;
  metadata.value = null;
  history.value = createHistory<EditorStateSnapshot>(INITIAL_EDITOR_STATE);
  activeTool.value = 'redact-box';
  draftOp.value = null;
  draftCropRect.value = null;
  pendingTextPoint.value = null;
  textDraft.value = '';
  guardrailWarnings.value = [];
  guardrailAccepted.value = false;
  fatalGuardrailMessage.value = '';
  errorMessage.value = '';
  showDiagnostics.value = false;
  session.urls.revokeAll();
  session.markClean();
}

watch([editorState, canvasActivated], () => {
  if (canvasActivated.value) {
    void nextTick().then(() => redrawCanvas());
  }
});

onBeforeUnmount(() => {
  const canvas = canvasRef.value;
  if (canvas) {
    canvas.width = 0;
    canvas.height = 0;
  }
  sourceImage.value = null;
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
    id: 'tool-redact-box',
    keys: 'B',
    label: 'Redact box',
    match: (e) => !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'b',
    handler: () => {
      if (sourceImage.value) activeTool.value = 'redact-box';
    },
  },
  {
    id: 'tool-crop',
    keys: 'C',
    label: 'Crop',
    match: (e) => !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'c',
    handler: () => {
      if (sourceImage.value) activeTool.value = 'crop';
    },
  },
  {
    id: 'tool-arrow',
    keys: 'A',
    label: 'Arrow',
    match: (e) => !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'a',
    handler: () => {
      if (sourceImage.value) activeTool.value = 'arrow';
    },
  },
  {
    id: 'tool-text',
    keys: 'T',
    label: 'Text label',
    match: (e) => !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 't',
    handler: () => {
      if (sourceImage.value) activeTool.value = 'text';
    },
  },
  {
    id: 'rotate-90',
    keys: 'R',
    label: 'Rotate 90°',
    match: (e) => !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'r',
    handler: () => {
      handleRotate90();
    },
  },
  {
    id: 'undo',
    keys: '⌘Z',
    label: 'Undo',
    match: (e) => isPrimaryModifier(e) && !e.shiftKey && e.key.toLowerCase() === 'z',
    handler: () => {
      handleUndo();
    },
  },
  {
    id: 'redo',
    keys: '⌘⇧Z',
    label: 'Redo',
    match: (e) => isPrimaryModifier(e) && e.shiftKey && e.key.toLowerCase() === 'z',
    handler: () => {
      handleRedo();
    },
  },
  {
    id: 'save-export',
    keys: '⌘S',
    label: 'Export image',
    allowInInput: true,
    match: (e) => isPrimaryModifier(e) && e.key.toLowerCase() === 's',
    handler: () => {
      if (exportedUrl.value && downloadAnchorRef.value) {
        downloadAnchorRef.value.click();
      } else {
        void handleExport();
      }
    },
  },
  {
    id: 'copy-image',
    keys: '⌘C',
    label: 'Copy image',
    requireEmptySelection: true,
    match: (e) => isPrimaryModifier(e) && e.key.toLowerCase() === 'c',
    handler: () => {
      void handleCopyImage();
    },
  },
  {
    id: 'escape',
    keys: 'Esc',
    label: 'Cancel / close',
    allowInInput: true,
    match: (e) => e.key === 'Escape',
    handler: () => {
      if (pendingTextPoint.value) {
        pendingTextPoint.value = null;
        textDraft.value = '';
      } else if (draftCropRect.value) {
        draftCropRect.value = null;
        redrawCanvas();
      } else if (showShortcuts.value) {
        showShortcuts.value = false;
      } else if (mobileInspectorOpen.value) {
        mobileInspectorOpen.value = false;
      }
    },
  },
]);
</script>

<template>
  <!-- STAGE 1: Centered focal dropzone + clipboard paste -->
  <section
    v-if="!sourceFile"
    class="mx-auto flex w-full max-w-lg flex-1 flex-col items-center justify-center py-8"
  >
    <header class="mb-6 text-center">
      <h1 class="text-xl font-medium tracking-tight text-ink">
        {{ tool.name }}
      </h1>
      <p class="mt-2 text-sm leading-relaxed text-ink-secondary">
        {{ tool.summary }}
      </p>
    </header>

    <FileDropzone
      title="Drop, pick, or paste (⌘/Ctrl+V) an image"
      description="Redact screenshots, add quick callouts, crop, or strip EXIF metadata losslessly."
      formats="PNG, JPEG, WebP"
      accept="image/png,image/jpeg,image/webp"
      enable-paste
      button-label="Choose image"
      @files="handleFilesPicked"
    />
  </section>

  <!-- STAGE 2: Live single-image editor workbench -->
  <section v-else class="flex w-full flex-1 flex-col gap-4 py-2">
    <header class="flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0">
        <h1 class="text-lg font-medium tracking-tight text-ink">
          {{ tool.name }}
        </h1>
        <p class="mt-0.5 font-mono text-xs text-ink-secondary">
          {{ sourceFile.name }} · {{ formatByteSize(sourceFile.size) }}
          <span v-if="canvasWidth > 0"> · {{ canvasWidth }}×{{ canvasHeight }} px</span>
          <span v-if="scaledForMobile && hasVisualEdits" class="text-warning">
            · Scaled for mobile memory
          </span>
        </p>
      </div>

      <div class="flex items-center gap-2">
        <SuiteButton
          variant="outline"
          compact
          :disabled="!canUndo"
          shortcut="⌘Z"
          @click="handleUndo"
        >
          Undo
        </SuiteButton>
        <SuiteButton
          variant="outline"
          compact
          :disabled="!canRedo"
          shortcut="⌘⇧Z"
          @click="handleRedo"
        >
          Redo
        </SuiteButton>
        <SuiteButton
          variant="outline"
          compact
          class="md:hidden"
          @click="mobileInspectorOpen = true"
        >
          Tools &amp; EXIF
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
      :warnings="guardrailWarnings"
      :override-accepted="guardrailAccepted"
      :fatal-message="fatalGuardrailMessage"
      @override="guardrailAccepted = true"
    />

    <!-- Minimal contextual toolbar -->
    <div
      role="toolbar"
      aria-label="Editor tools"
      class="flex flex-wrap items-center gap-1.5 rounded-lg border border-border bg-surface p-2"
    >
      <SuiteButton
        :variant="activeTool === 'redact-box' ? 'primary' : 'ghost'"
        compact
        shortcut="B"
        @click="activeTool = 'redact-box'"
      >
        Box
      </SuiteButton>
      <SuiteButton
        :variant="activeTool === 'redact-blur' ? 'primary' : 'ghost'"
        compact
        @click="activeTool = 'redact-blur'"
      >
        Blur
      </SuiteButton>
      <SuiteButton
        :variant="activeTool === 'redact-pixelate' ? 'primary' : 'ghost'"
        compact
        @click="activeTool = 'redact-pixelate'"
      >
        Pixelate
      </SuiteButton>

      <span class="mx-1 h-5 w-px bg-border" aria-hidden="true" />

      <SuiteButton
        :variant="activeTool === 'rect' ? 'primary' : 'ghost'"
        compact
        @click="activeTool = 'rect'"
      >
        Rect
      </SuiteButton>
      <SuiteButton
        :variant="activeTool === 'ellipse' ? 'primary' : 'ghost'"
        compact
        @click="activeTool = 'ellipse'"
      >
        Ellipse
      </SuiteButton>
      <SuiteButton
        :variant="activeTool === 'arrow' ? 'primary' : 'ghost'"
        compact
        shortcut="A"
        @click="activeTool = 'arrow'"
      >
        Arrow
      </SuiteButton>
      <SuiteButton
        :variant="activeTool === 'line' ? 'primary' : 'ghost'"
        compact
        @click="activeTool = 'line'"
      >
        Line
      </SuiteButton>
      <SuiteButton
        :variant="activeTool === 'text' ? 'primary' : 'ghost'"
        compact
        shortcut="T"
        @click="activeTool = 'text'"
      >
        Text
      </SuiteButton>

      <span class="mx-1 h-5 w-px bg-border" aria-hidden="true" />

      <SuiteButton
        :variant="activeTool === 'crop' ? 'primary' : 'ghost'"
        compact
        shortcut="C"
        @click="activeTool = 'crop'"
      >
        Crop
      </SuiteButton>
      <SuiteButton variant="ghost" compact shortcut="R" @click="handleRotate90">
        Rotate 90°
      </SuiteButton>
      <SuiteButton variant="ghost" compact @click="handleFlipH"> Flip H </SuiteButton>
      <SuiteButton variant="ghost" compact @click="handleFlipV"> Flip V </SuiteButton>
    </div>

    <!-- Inline crop confirmation bar -->
    <div
      v-if="activeTool === 'crop' && draftCropRect && draftCropRect.width > 0.02"
      class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-strong bg-surface-subtle px-3.5 py-2 text-xs"
    >
      <span class="text-ink-secondary">Crop selection ready.</span>
      <div class="flex items-center gap-2">
        <SuiteButton variant="primary" compact @click="handleApplyCrop"> Apply crop </SuiteButton>
        <SuiteButton
          variant="ghost"
          compact
          @click="
            draftCropRect = null;
            redrawCanvas();
          "
        >
          Cancel
        </SuiteButton>
      </div>
    </div>

    <!-- Inline text annotation prompt -->
    <form
      v-if="pendingTextPoint"
      class="flex flex-wrap items-end gap-2 rounded-md border border-border-strong bg-surface p-3"
      @submit.prevent="handleCommitText"
    >
      <div class="min-w-0 flex-1">
        <SuiteInput v-model="textDraft" label="Text label" placeholder="Type annotation text…" />
      </div>
      <SuiteButton type="submit" variant="primary" compact> Place text </SuiteButton>
      <SuiteButton variant="ghost" compact @click="pendingTextPoint = null"> Cancel </SuiteButton>
    </form>

    <div
      v-if="errorMessage"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-danger bg-surface-subtle px-3.5 py-2.5 text-xs text-ink"
    >
      <p class="font-medium text-danger">{{ errorMessage }}</p>
      <SuiteButton variant="outline" compact @click="handleExport"> Retry </SuiteButton>
    </div>

    <div v-if="showDiagnostics">
      <DiagnosticsBanner
        variant="error"
        :input="{
          toolId: 'edit',
          errorCode: 'EDIT_FAILED',
          message: errorMessage,
          fileMime: sourceFile.type,
          fileSizeBytes: sourceFile.size,
        }"
        @dismiss="showDiagnostics = false"
      />
    </div>

    <div class="flex flex-1 flex-col gap-4 md:flex-row">
      <!-- Live editable canvas stage -->
      <div class="flex min-w-0 flex-1 flex-col gap-3">
        <div
          class="suite-checker-backdrop flex min-h-72 flex-1 items-center justify-center overflow-auto rounded-lg border border-border p-4"
        >
          <canvas
            v-if="canvasActivated"
            ref="canvasRef"
            role="img"
            :aria-label="`Editable canvas for ${sourceFile.name}`"
            class="max-h-[58dvh] max-w-full cursor-crosshair touch-none rounded border border-border/60 bg-transparent"
            @pointerdown="onCanvasPointerDown"
            @pointermove="onCanvasPointerMove"
            @pointerup="onCanvasPointerUp"
          />
          <img
            v-else
            :src="previewUrl"
            :alt="`Editable canvas for ${sourceFile.name}`"
            draggable="false"
            class="max-h-[58dvh] max-w-full cursor-crosshair touch-none rounded border border-border/60 object-contain select-none"
            @pointerdown="onStagePointerDown"
            @pointermove="onCanvasPointerMove"
            @pointerup="onCanvasPointerUp"
          />
        </div>

        <div
          v-if="exportSummary"
          role="status"
          class="rounded-md border border-success bg-surface px-3.5 py-2.5 text-xs text-ink"
        >
          <p class="font-medium text-success">{{ exportSummary }}</p>
        </div>

        <div class="sticky bottom-0 z-20 rounded-lg border border-border bg-surface p-3">
          <ActionExportBar
            :download-url="exportedUrl"
            :download-name="exportedName"
            :download-label="exportedName ? `Download ${exportedName}` : 'Download'"
            :share-file="exportedFile"
            clear-label="Clear"
            @clear="handleReset"
          >
            <SuiteButton
              variant="primary"
              :disabled="blockedByGuardrail"
              shortcut="⌘S"
              @click="handleExport"
            >
              {{
                hasVisualEdits
                  ? `Export ${exportFormat.toUpperCase()}`
                  : 'Strip metadata losslessly'
              }}
            </SuiteButton>
            <SuiteButton
              variant="outline"
              :disabled="blockedByGuardrail"
              shortcut="⌘C"
              @click="handleCopyImage"
            >
              Copy image
            </SuiteButton>
          </ActionExportBar>
          <a
            v-if="exportedUrl"
            ref="downloadAnchorRef"
            :href="exportedUrl"
            :download="exportedName"
            class="sr-only"
            tabindex="-1"
            aria-hidden="true"
          >
            Hidden export download
          </a>
        </div>
      </div>

      <!-- Inspector: Markup Style, Export Format & EXIF Privacy -->
      <InspectorPanel
        v-model:mobile-open="mobileInspectorOpen"
        title="Inspector & EXIF"
        collapsible
      >
        <div class="space-y-3">
          <span class="block text-xs font-medium text-ink">Markup color</span>
          <div class="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Markup color">
            <button
              v-for="swatch in CURATED_MARKUP_COLORS"
              :key="swatch.hex"
              type="button"
              role="radio"
              :aria-checked="markupColor === swatch.hex"
              class="rounded border px-2.5 py-1.5 text-xs cursor-pointer"
              :class="
                markupColor === swatch.hex
                  ? 'border-accent bg-accent text-accent-ink font-medium'
                  : 'border-border bg-surface text-ink-secondary hover:text-ink'
              "
              @click="markupColor = swatch.hex"
            >
              {{ swatch.label }}
            </button>
          </div>

          <span class="block text-xs font-medium text-ink">Stroke thickness</span>
          <div class="flex gap-1.5" role="radiogroup" aria-label="Stroke thickness">
            <button
              v-for="item in CURATED_THICKNESSES"
              :key="item.value"
              type="button"
              role="radio"
              :aria-checked="markupThickness === item.value"
              class="flex-1 rounded border px-2 py-1.5 text-xs cursor-pointer"
              :class="
                markupThickness === item.value
                  ? 'border-accent bg-surface-subtle font-medium text-ink'
                  : 'border-border bg-surface text-ink-secondary hover:text-ink'
              "
              @click="markupThickness = item.value"
            >
              {{ item.label }}
            </button>
          </div>
        </div>

        <div class="space-y-2 border-t border-border pt-3">
          <span class="block text-xs font-medium text-ink">Edited export format</span>
          <SegmentedControl
            :model-value="exportFormat"
            :options="exportFormatOptions"
            label="Edited export format"
            @update:model-value="setExportFormat"
          />
          <p class="text-xs text-ink-muted">
            {{
              hasVisualEdits
                ? 'Visual edits export via Canvas (100% metadata stripped).'
                : 'Zero visual edits: export strips EXIF/XMP/PNG metadata losslessly.'
            }}
          </p>
        </div>

        <div class="space-y-2.5 border-t border-border pt-3">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-medium text-ink">Detected EXIF / GPS</span>
            <span
              v-if="metadata?.hasGps"
              class="rounded border border-warning px-1.5 py-0.5 font-mono text-[10px] font-medium text-warning"
            >
              GPS FOUND
            </span>
          </div>

          <p v-if="inspecting" class="text-xs text-ink-secondary">Inspecting EXIF &amp; XMP…</p>

          <dl
            v-else-if="metadata && metadata.entries.length > 0"
            class="divide-y divide-border rounded-md border border-border bg-surface-subtle text-xs"
          >
            <div
              v-for="entry in metadata.entries"
              :key="entry.label"
              class="flex items-baseline justify-between gap-2 px-3 py-2"
            >
              <dt class="shrink-0 text-ink-secondary">{{ entry.label }}</dt>
              <dd
                class="truncate text-right font-mono"
                :class="entry.sensitive ? 'font-medium text-warning' : 'text-ink'"
              >
                {{ entry.value }}
              </dd>
            </div>
          </dl>

          <p
            v-else
            class="rounded-md border border-border bg-surface-subtle p-3 text-xs text-ink-secondary"
          >
            No EXIF or GPS metadata detected in this image.
          </p>
        </div>
      </InspectorPanel>
    </div>

    <SuiteToast :message="toastMessage" tone="success" @dismiss="toastMessage = ''" />
  </section>
</template>
