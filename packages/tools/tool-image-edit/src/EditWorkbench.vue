<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import {
  detectDeviceProfile,
  evaluateGuardrails,
  formatByteSize,
  getToolById,
  loadHtmlImage,
  toExactArrayBuffer,
  triggerBrowserDownload,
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

type EditGroup = 'redact' | 'markup' | 'trim';

const editGroupOptions: readonly SegmentedOption[] = [
  { value: 'redact', label: 'Redact' },
  { value: 'markup', label: 'Markup' },
  { value: 'trim', label: 'Trim' },
];

const thicknessOptions: readonly SegmentedOption[] = CURATED_THICKNESSES.map((t) => ({
  value: String(t.value),
  label: t.label,
}));

const SWATCH_BG_CLASS: Record<string, string> = {
  '#dc2626': 'bg-red-600',
  '#09090b': 'bg-zinc-950',
  '#fafafa': 'bg-zinc-50',
  '#d97706': 'bg-amber-600',
  '#15803d': 'bg-green-700',
};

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
const losslessBypassAllowed = ref(true);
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
const activeGroup = ref<EditGroup>('redact');
const activeTool = ref<EditToolMode>('redact-box');
const markupColor = ref<string>(CURATED_MARKUP_COLORS[0]?.hex ?? '#dc2626');
const markupThickness = ref<number>(4);
const textDraft = ref('');
const pendingTextPoint = ref<NormalizedPoint | null>(null);
const exportFormat = ref<'png' | 'jpeg'>('png');
const showExif = ref(false);

// Pointer drag state
let dragStart: NormalizedPoint | null = null;
let cancelPendingPointerActivation: (() => void) | null = null;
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
const isSourceJpeg = computed(() => {
  const file = sourceFile.value;
  if (!file) return false;
  return file.type === 'image/jpeg' || /\.jpe?g$/i.test(file.name);
});
const needsOrientationBake = computed(
  () =>
    isSourceJpeg.value &&
    metadata.value?.orientation !== undefined &&
    metadata.value.orientation !== null &&
    metadata.value.orientation !== 1,
);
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
    flipH: editorState.value.flipV,
    flipV: editorState.value.flipH,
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
    cancelPendingPointerActivation?.();
    const target = event.currentTarget;
    const rect = target instanceof HTMLElement ? target.getBoundingClientRect() : null;
    const initialPt =
      rect && rect.width > 0 && rect.height > 0
        ? {
            x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
            y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
          }
        : null;
    const pointerId = event.pointerId;
    let pointerReleased = false;
    let aborted = false;

    const onEarlyRelease = (releaseEvent: PointerEvent): void => {
      if (releaseEvent.pointerId === pointerId) {
        pointerReleased = true;
      }
    };
    const cleanupListeners = (): void => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('pointerup', onEarlyRelease);
        window.removeEventListener('pointercancel', onEarlyRelease);
      }
      if (cancelPendingPointerActivation === abortActivation) {
        cancelPendingPointerActivation = null;
      }
    };
    const abortActivation = (): void => {
      aborted = true;
      cleanupListeners();
    };
    cancelPendingPointerActivation = abortActivation;

    if (typeof window !== 'undefined') {
      window.addEventListener('pointerup', onEarlyRelease);
      window.addEventListener('pointercancel', onEarlyRelease);
    }

    canvasActivated.value = true;
    void nextTick().then(() => {
      cleanupListeners();
      if (aborted) return;
      redrawCanvas();
      if (!initialPt) return;
      if (activeTool.value === 'text') {
        pendingTextPoint.value = initialPt;
        return;
      }
      if (pointerReleased) return;
      dragStart = initialPt;
      if (activeTool.value === 'crop') {
        draftCropRect.value = normalizeRectFromPoints(initialPt, initialPt);
      }
      try {
        canvasRef.value?.setPointerCapture(pointerId);
      } catch {
        // Synthetic pointer events in tests may not have an active pointerId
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
  try {
    canvasRef.value?.setPointerCapture(event.pointerId);
  } catch {
    // Synthetic pointer events in tests may not have an active pointerId
  }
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

async function handleFilesPicked(files: File[]): Promise<void> {
  const file = files[0];
  if (!file) return;

  handleReset();
  const nextPreviewUrl = session.urls.create(file);

  const img = await loadHtmlImage(nextPreviewUrl);
  if (!img || img.naturalWidth === 0) {
    session.urls.revoke(nextPreviewUrl);
    errorMessage.value = 'Could not decode image file.';
    return;
  }
  sourceFile.value = file;
  previewUrl.value = nextPreviewUrl;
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
  losslessBypassAllowed.value = !check.fatalFlags.exceedsLosslessBypassLimit;

  inspecting.value = true;
  try {
    metadata.value = await inspectImageMetadata(file);
  } catch {
    metadata.value = { hasMetadata: false, hasGps: false, orientation: null, entries: [] };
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

function setEditGroup(next: string): void {
  if (next === 'redact') {
    activeGroup.value = 'redact';
    if (!activeTool.value.startsWith('redact-')) activeTool.value = 'redact-box';
  } else if (next === 'markup') {
    activeGroup.value = 'markup';
    if (activeTool.value.startsWith('redact-') || activeTool.value === 'crop') {
      activeTool.value = 'arrow';
    }
  } else if (next === 'trim') {
    activeGroup.value = 'trim';
    activeTool.value = 'crop';
  }
}

function selectTool(mode: EditToolMode): void {
  activeTool.value = mode;
  if (mode.startsWith('redact-')) activeGroup.value = 'redact';
  else if (mode === 'crop') activeGroup.value = 'trim';
  else activeGroup.value = 'markup';
}

function setThickness(next: string): void {
  const parsed = Number.parseInt(next, 10);
  if (Number.isFinite(parsed) && parsed > 0) {
    markupThickness.value = parsed;
  }
}

async function handleExport(): Promise<void> {
  const file = sourceFile.value;
  if (!file || blockedByGuardrail.value) return;

  errorMessage.value = '';
  showDiagnostics.value = false;
  clearExport();

  try {
    if (!hasVisualEdits.value && losslessBypassAllowed.value) {
      let currentMeta = metadata.value;
      if (isSourceJpeg.value && (inspecting.value || currentMeta === null)) {
        currentMeta = await inspectImageMetadata(file).catch(() => ({
          hasMetadata: false,
          hasGps: false,
          orientation: null,
          entries: [],
        }));
        metadata.value = currentMeta;
      }

      const orientationNeedsBake =
        isSourceJpeg.value &&
        currentMeta?.orientation !== undefined &&
        currentMeta.orientation !== null &&
        currentMeta.orientation !== 1;

      if (orientationNeedsBake) {
        // Portrait/rotated EXIF Orientation on JPEG: bake upright pixels via Canvas re-encode
        // so stripping APP1 never rotates the photo sideways.
        const blob = await renderCanvasToBlob('jpeg');
        const outName = buildOutputFilename(file.name, 'jpg');
        const url = session.urls.create(blob);
        exportedUrl.value = url;
        exportedName.value = outName;
        exportedFile.value = new File([blob], outName, { type: 'image/jpeg' });
        exportSummary.value = `Baked EXIF orientation upright and stripped all metadata (${canvasWidth.value}×${canvasHeight.value} px, ${formatByteSize(blob.size)}).`;
        triggerBrowserDownload(url, outName);
        session.markClean();
        toastMessage.value = `Downloaded ${outName} (orientation baked upright & metadata stripped).`;
        return;
      }

      // Zero visual edits (<= 50 MB) and upright pixels: bypass Canvas and strip metadata losslessly!
      const raw = new Uint8Array(await file.arrayBuffer());
      const stripped = stripImageMetadataLossless(raw);
      const mime = file.type || 'application/octet-stream';
      const blob = new Blob([toExactArrayBuffer(stripped.bytes)], { type: mime });
      const outName = buildOutputFilename(file.name);
      const url = session.urls.create(blob);

      exportedUrl.value = url;
      exportedName.value = outName;
      exportedFile.value = new File([blob], outName, { type: mime });
      exportSummary.value =
        stripped.strippedBytes > 0
          ? `Losslessly removed ${formatByteSize(stripped.strippedBytes)} (${stripped.strippedSegments.join(', ')}) — pixels untouched.`
          : 'No removable EXIF/XMP/text chunks detected — verified clean without re-encoding.';
      triggerBrowserDownload(url, outName);
      session.markClean();
      toastMessage.value = `Downloaded ${outName} (metadata stripped losslessly).`;
      return;
    }

    const blob = await renderCanvasToBlob(exportFormat.value);
    const ext = exportFormat.value === 'jpeg' ? 'jpg' : 'png';
    const outName = buildOutputFilename(file.name, ext);
    const url = session.urls.create(blob);
    exportedUrl.value = url;
    exportedName.value = outName;
    exportedFile.value = new File([blob], outName, { type: blob.type });
    exportSummary.value = `Exported ${exportFormat.value.toUpperCase()} (${canvasWidth.value}×${canvasHeight.value} px, ${formatByteSize(blob.size)}) with all metadata stripped.`;
    triggerBrowserDownload(url, outName);
    session.markClean();
    toastMessage.value = `Downloaded ${outName} (${formatByteSize(blob.size)}).`;
  } catch {
    errorMessage.value = 'Could not export edited image locally.';
    showDiagnostics.value = true;
  }
}

async function handleCopyImage(): Promise<void> {
  if (!sourceImage.value || blockedByGuardrail.value) return;
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard ||
    typeof navigator.clipboard.write !== 'function' ||
    typeof ClipboardItem === 'undefined'
  ) {
    toastMessage.value = 'Image clipboard copy is not supported in this browser; use Download.';
    return;
  }
  try {
    const pngBlobPromise = renderCanvasToBlob('png');
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlobPromise })]);
    session.markClean();
    toastMessage.value = 'Image copied to clipboard.';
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
  cancelPendingPointerActivation?.();
  dragStart = null;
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
  losslessBypassAllowed.value = true;
  canvasActivated.value = false;
  naturalWidth.value = 0;
  naturalHeight.value = 0;
  canvasWidth.value = 0;
  canvasHeight.value = 0;
  scaledForMobile.value = false;
  metadata.value = null;
  showExif.value = false;
  history.value = createHistory<EditorStateSnapshot>(INITIAL_EDITOR_STATE);
  activeGroup.value = 'redact';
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
  cancelPendingPointerActivation?.();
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
      if (sourceImage.value) selectTool('redact-box');
    },
  },
  {
    id: 'tool-crop',
    keys: 'C',
    label: 'Crop',
    match: (e) => !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'c',
    handler: () => {
      if (sourceImage.value) selectTool('crop');
    },
  },
  {
    id: 'tool-arrow',
    keys: 'A',
    label: 'Arrow',
    match: (e) => !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'a',
    handler: () => {
      if (sourceImage.value) selectTool('arrow');
    },
  },
  {
    id: 'tool-text',
    keys: 'T',
    label: 'Text label',
    match: (e) => !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 't',
    handler: () => {
      if (sourceImage.value) selectTool('text');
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
    class="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center py-8"
  >
    <header class="mb-6 text-center">
      <h1 class="text-xl font-medium tracking-tight text-ink">
        {{ tool.name }}
      </h1>
      <p class="mt-1.5 text-sm leading-relaxed text-ink-secondary">
        Redact, annotate, crop, inspect EXIF metadata, and losslessly strip photo metadata.
      </p>
    </header>

    <FileDropzone
      title="Drop, pick, or paste (⌘/Ctrl+V) an image"
      formats="PNG · JPEG · WebP"
      accept=".jpg,.jpeg,.png,.webp,image/*"
      enable-paste
      button-label="Choose image"
      @files="handleFilesPicked"
    />

    <p v-if="errorMessage" role="alert" class="mt-3 text-xs text-danger">
      {{ errorMessage }}
    </p>
  </section>

  <!-- STAGE 2: Live single-image editor workbench -->
  <section v-else class="flex w-full flex-1 flex-col gap-3.5 py-1">
    <header class="flex items-start justify-between gap-3 sm:items-center">
      <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
        <h1 class="shrink-0 text-sm font-medium tracking-tight text-ink">
          {{ tool.name }}
        </h1>
        <span class="hidden h-3.5 w-px shrink-0 bg-border sm:inline-block" aria-hidden="true" />
        <p class="w-full truncate font-mono text-xs text-ink-secondary tabular-nums sm:w-auto">
          {{ sourceFile.name }} · {{ formatByteSize(sourceFile.size) }}
          <span v-if="canvasWidth > 0"> · {{ canvasWidth }}×{{ canvasHeight }} px</span>
          <span v-if="scaledForMobile && hasVisualEdits" class="text-warning">
            · Scaled for mobile memory
          </span>
        </p>
      </div>

      <div class="flex shrink-0 items-center gap-1.5">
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
      :warnings="guardrailWarnings"
      :override-accepted="guardrailAccepted"
      :fatal-message="fatalGuardrailMessage"
      @override="guardrailAccepted = true"
    />

    <!-- 3-Mode Grouped Toolbar (shows only active mode's sub-tools) -->
    <div
      role="toolbar"
      aria-label="Editor tools"
      class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface px-2.5 py-1.5"
    >
      <SegmentedControl
        :model-value="activeGroup"
        :options="editGroupOptions"
        label="Editor mode"
        compact
        @update:model-value="setEditGroup"
      />

      <div v-if="activeGroup === 'redact'" class="flex flex-wrap items-center gap-1">
        <SuiteButton
          :variant="activeTool === 'redact-box' ? 'primary' : 'ghost'"
          compact
          shortcut="B"
          @click="selectTool('redact-box')"
        >
          Box
        </SuiteButton>
        <SuiteButton
          :variant="activeTool === 'redact-blur' ? 'primary' : 'ghost'"
          compact
          @click="selectTool('redact-blur')"
        >
          Blur
        </SuiteButton>
        <SuiteButton
          :variant="activeTool === 'redact-pixelate' ? 'primary' : 'ghost'"
          compact
          @click="selectTool('redact-pixelate')"
        >
          Pixelate
        </SuiteButton>
      </div>

      <div v-else-if="activeGroup === 'markup'" class="flex flex-wrap items-center gap-1">
        <SuiteButton
          :variant="activeTool === 'arrow' ? 'primary' : 'ghost'"
          compact
          shortcut="A"
          @click="selectTool('arrow')"
        >
          Arrow
        </SuiteButton>
        <SuiteButton
          :variant="activeTool === 'rect' ? 'primary' : 'ghost'"
          compact
          @click="selectTool('rect')"
        >
          Rect
        </SuiteButton>
        <SuiteButton
          :variant="activeTool === 'ellipse' ? 'primary' : 'ghost'"
          compact
          @click="selectTool('ellipse')"
        >
          Ellipse
        </SuiteButton>
        <SuiteButton
          :variant="activeTool === 'line' ? 'primary' : 'ghost'"
          compact
          @click="selectTool('line')"
        >
          Line
        </SuiteButton>
        <SuiteButton
          :variant="activeTool === 'text' ? 'primary' : 'ghost'"
          compact
          shortcut="T"
          @click="selectTool('text')"
        >
          Text
        </SuiteButton>
      </div>

      <div v-else class="flex flex-wrap items-center gap-1">
        <SuiteButton
          :variant="activeTool === 'crop' ? 'primary' : 'ghost'"
          compact
          shortcut="C"
          @click="selectTool('crop')"
        >
          Crop
        </SuiteButton>
        <SuiteButton variant="ghost" compact shortcut="R" @click="handleRotate90">
          Rotate 90°
        </SuiteButton>
        <SuiteButton variant="ghost" compact @click="handleFlipH"> Flip H </SuiteButton>
        <SuiteButton variant="ghost" compact @click="handleFlipV"> Flip V </SuiteButton>
      </div>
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
            @pointercancel="onCanvasPointerUp"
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
            @pointercancel="onCanvasPointerUp"
          />
        </div>

        <div
          class="sticky bottom-0 z-20 -mx-4 border-t border-border-strong bg-surface px-4 py-3 md:static md:mx-0 md:rounded-lg md:border md:border-border md:p-2.5"
        >
          <ActionExportBar :share-file="exportedFile" clear-label="Reset" @clear="handleReset">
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

      <!-- Contextual 268px Inspector -->
      <InspectorPanel v-model:mobile-open="mobileInspectorOpen" title="Inspector" collapsible>
        <div v-if="activeGroup === 'markup'" class="space-y-3 py-2.5">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs text-ink-secondary">Color</span>
            <div class="flex items-center gap-1.5" role="radiogroup" aria-label="Markup color">
              <button
                v-for="swatch in CURATED_MARKUP_COLORS"
                :key="swatch.hex"
                type="button"
                role="radio"
                :aria-label="swatch.label"
                :aria-checked="markupColor === swatch.hex"
                :title="swatch.label"
                class="h-5 w-5 rounded-full border cursor-pointer transition-transform"
                :class="[
                  SWATCH_BG_CLASS[swatch.hex] ?? 'bg-accent',
                  markupColor === swatch.hex
                    ? 'scale-110 border-ink ring-2 ring-ink/30'
                    : 'border-border-strong opacity-85 hover:opacity-100',
                ]"
                @click="markupColor = swatch.hex"
              />
            </div>
          </div>

          <div class="space-y-1.5">
            <span class="block text-[11px] font-medium text-ink-secondary">Stroke</span>
            <SegmentedControl
              :model-value="String(markupThickness)"
              :options="thicknessOptions"
              label="Stroke thickness"
              @update:model-value="setThickness"
            />
          </div>
        </div>

        <div v-else class="py-2.5">
          <p class="text-xs leading-relaxed text-ink-secondary">
            {{
              activeGroup === 'redact'
                ? 'Drag over sensitive text to overwrite pixels permanently on export.'
                : 'Drag to select a crop region, or rotate and flip from the bar above.'
            }}
          </p>
        </div>

        <div class="space-y-1.5 py-2.5">
          <template v-if="hasVisualEdits">
            <span class="block text-[11px] font-medium text-ink-secondary">Format</span>
            <SegmentedControl
              :model-value="exportFormat"
              :options="exportFormatOptions"
              label="Edited export format"
              @update:model-value="setExportFormat"
            />
          </template>
          <p v-else-if="needsOrientationBake" class="text-xs leading-relaxed text-ink-secondary">
            Photo uses EXIF orientation — export will bake pixels upright while stripping all
            metadata so it never turns sideways.
          </p>
          <p v-else class="text-xs leading-relaxed text-ink-secondary">
            Zero visual edits — export removes EXIF/XMP/PNG metadata losslessly without re-encoding.
          </p>
        </div>

        <div class="py-2.5">
          <button
            type="button"
            :aria-expanded="showExif"
            class="flex w-full items-center justify-between gap-2 py-0.5 text-xs cursor-pointer"
            @click="showExif = !showExif"
          >
            <span class="text-ink-secondary">EXIF &amp; GPS</span>
            <span class="flex items-center gap-1.5">
              <span v-if="inspecting" class="font-mono text-[11px] text-ink-muted">Checking…</span>
              <span
                v-else-if="metadata?.hasGps"
                class="font-mono text-[11px] font-medium text-warning"
              >
                GPS · {{ metadata.entries.length }} tags
              </span>
              <span
                v-else-if="metadata && metadata.entries.length > 0"
                class="font-mono text-[11px] text-ink"
              >
                {{ metadata.entries.length }} tags
              </span>
              <span v-else class="font-mono text-[11px] text-ink-muted">None</span>
              <span class="font-mono text-[11px] text-ink-muted" aria-hidden="true">
                {{ showExif ? '▾' : '▸' }}
              </span>
            </span>
          </button>

          <p v-if="!showExif" class="mt-1 text-[11px] text-ink-muted">
            Stripped automatically on export.
          </p>

          <dl
            v-else-if="metadata && metadata.entries.length > 0"
            class="mt-2 divide-y divide-border rounded-md border border-border bg-surface-subtle text-xs"
          >
            <div
              v-for="entry in metadata.entries"
              :key="entry.label"
              class="flex items-baseline justify-between gap-2 px-2.5 py-1.5"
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
            class="mt-2 rounded-md border border-border bg-surface-subtle p-2.5 text-xs text-ink-secondary"
          >
            No EXIF or GPS metadata detected in this image.
          </p>
        </div>
      </InspectorPanel>
    </div>

    <SuiteToast :message="toastMessage" tone="success" @dismiss="toastMessage = ''" />
  </section>
</template>
