import {
  computed,
  nextTick,
  onBeforeUnmount,
  ref,
  shallowRef,
  watch,
  type Ref,
  type ShallowRef,
} from 'vue';
import {
  clampNumber,
  createImageMegapixelGuardrailRule,
  createImageSizeGuardrailRule,
  detectDeviceProfile,
  formatByteSize,
  loadHtmlImage,
  releaseCanvas,
  toExactArrayBuffer,
  type GuardrailPolicy,
} from '@tools/core';
import {
  cmdKeyShortcut,
  escapeKeyShortcut,
  plainKeyShortcut,
  useKeyboardShortcuts,
  useWorkbenchBase,
  type SegmentedOption,
  type ShortcutDisplayItem,
  type WorkbenchBaseController,
} from '@tools/ui';
import * as Engine from './editor-engine.ts';
import type {
  CanvasOperation,
  EditorStateSnapshot,
  EditToolMode,
  HistoryStack,
  NormalizedPoint,
  NormalizedRect,
} from './editor-engine.ts';
import { inspectImageMetadata, type InspectedMetadata } from './exif-inspector.ts';

export type EditGroup = 'redact' | 'markup' | 'trim';

export const EDIT_LOSSLESS_MAX_BYTES = 50 * 1024 * 1024;

export const EDIT_GUARDRAIL_POLICY: GuardrailPolicy = {
  rules: [
    createImageMegapixelGuardrailRule(
      'EDIT_MEGAPIXELS',
      'image',
      'may require scaling on this device.',
    ),
    createImageSizeGuardrailRule('EDIT_SIZE'),
  ],
  canvasFatal: 'mobile-clamp-edge-or-pixels',
};

export const EDIT_GROUP_OPTIONS: readonly SegmentedOption[] = [
  { value: 'redact', label: 'Redact' },
  { value: 'markup', label: 'Markup' },
  { value: 'trim', label: 'Trim' },
];

export const EDIT_SHORTCUTS: readonly ShortcutDisplayItem[] = [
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

export interface UseEditWorkbenchOptions {
  readonly canvasRef?: Ref<HTMLCanvasElement | null>;
  readonly downloadAnchorRef?: ShallowRef<HTMLAnchorElement | null>;
}

const buildOutputFilename = (original: string, extOverride?: 'png' | 'jpg'): string => {
  const dot = original.lastIndexOf('.');
  const base = dot > 0 ? original.slice(0, dot) : original || 'image';
  return extOverride
    ? `${base}-edited.${extOverride}`
    : `${base}-clean${dot > 0 ? original.slice(dot) : ''}`;
};

const normalizedPointFromRect = (
  rect: DOMRect | null | undefined,
  e: PointerEvent,
): NormalizedPoint | null =>
  rect && rect.width > 0 && rect.height > 0
    ? {
        x: clampNumber((e.clientX - rect.left) / rect.width, 0, 1),
        y: clampNumber((e.clientY - rect.top) / rect.height, 0, 1),
      }
    : null;

const isNonUpright = (m: InspectedMetadata | null): boolean =>
  m?.orientation !== undefined && m.orientation !== null && m.orientation !== 1;

export function useEditWorkbench(options: UseEditWorkbenchOptions = {}) {
  const canvasRef = options.canvasRef ?? ref<HTMLCanvasElement | null>(null);
  const downloadAnchorRef = options.downloadAnchorRef ?? shallowRef<HTMLAnchorElement | null>(null);
  const sourceFile = shallowRef<File | null>(null);
  const sourceImage = shallowRef<HTMLImageElement | null>(null);

  const wb: WorkbenchBaseController = useWorkbenchBase({
    toolId: 'edit',
    guardrailPolicy: EDIT_GUARDRAIL_POLICY,
    defaultErrorCode: 'EDIT_FAILED',
    toastTone: 'default',
    intake: {
      multiple: false,
      canDropFiles: () => !sourceFile.value,
      onDropFiles: (f) => void handleFilesPicked(f),
      canPaste: () => !sourceFile.value,
      pasteMimePrefix: 'image/',
      onPasteFiles: (f) => void handleFilesPicked(f),
    },
  });

  const losslessBypassAllowed = ref(true);
  const previewUrl = ref('');
  const canvasMeta = shallowRef({ width: 0, height: 0, scaledForMobile: false });
  const metadata = ref<InspectedMetadata | null>(null);
  const inspecting = ref(false);
  const canvasActivated = ref(false);
  const history = ref(Engine.createHistory(Engine.INITIAL_EDITOR_STATE));
  const activeGroup = ref<EditGroup>('redact');
  const activeTool = ref<EditToolMode>('redact-box');
  const markupColor = ref(Engine.CURATED_MARKUP_COLORS[0]?.hex ?? '#dc2626');
  const markupThickness = ref(4);
  const textDraft = ref('');
  const pendingTextPoint = ref<NormalizedPoint | null>(null);
  const exportFormat = ref<'png' | 'jpeg'>('png');
  const showExif = ref(false);
  const draftOp = ref<CanvasOperation | null>(null);
  const draftCropRect = ref<NormalizedRect | null>(null);

  let dragStart: NormalizedPoint | null = null;
  let pendingActivation: AbortController | null = null;

  const editorState = computed(() => history.value.present);
  const hasVisualEdits = computed(() => Engine.hasAnyVisualEdits(editorState.value));
  const isSourceJpeg = computed(() => {
    const f = sourceFile.value;
    return Boolean(f && (f.type === 'image/jpeg' || /\.jpe?g$/i.test(f.name)));
  });
  const needsOrientationBake = computed(() => isSourceJpeg.value && isNonUpright(metadata.value));
  const canUndo = computed(() => history.value.past.length > 0);
  const canRedo = computed(() => history.value.future.length > 0);

  function publishExport(blob: Blob, filename: string, toastText: string): void {
    wb.setExport(blob, filename);
    wb.session.markClean();
    wb.toast.show(toastText, 'success');
  }

  function redrawCanvas(): void {
    const canvas = canvasRef.value;
    const img = sourceImage.value;
    if (!canvas || !img) return;
    canvasMeta.value = Engine.renderEditedCanvas(canvas, img, editorState.value, {
      isMobile: detectDeviceProfile().isMobile,
      draftOp: draftOp.value,
      draftCropRect: draftCropRect.value,
    });
  }

  function syncDirty(): void {
    if (hasVisualEdits.value) wb.session.markDirty();
    else wb.session.markClean();
  }

  function commitState(next: EditorStateSnapshot): void {
    history.value = Engine.pushHistory(history.value, next);
    wb.clearExport();
    syncDirty();
  }

  function stepHistory(
    fn: (s: HistoryStack<EditorStateSnapshot>) => HistoryStack<EditorStateSnapshot>,
  ): void {
    const next = fn(history.value);
    if (next === history.value) return;
    history.value = next;
    wb.clearExport();
    syncDirty();
  }

  function applyTransform(patch: (s: EditorStateSnapshot) => EditorStateSnapshot): void {
    if (!sourceImage.value) return;
    canvasActivated.value = true;
    commitState(patch(editorState.value));
  }

  const handleRotate90 = (): void =>
    applyTransform((s) => ({
      ...s,
      rotation: Engine.rotateClockwise(s.rotation),
      flipH: s.flipV,
      flipV: s.flipH,
      operations: Engine.remapOperationsForRotate90(s.operations),
    }));

  const handleFlipH = (): void =>
    applyTransform((s) => ({
      ...s,
      flipH: !s.flipH,
      operations: Engine.remapOperationsForFlipH(s.operations),
    }));

  const handleFlipV = (): void =>
    applyTransform((s) => ({
      ...s,
      flipV: !s.flipV,
      operations: Engine.remapOperationsForFlipV(s.operations),
    }));

  function handleApplyCrop(): void {
    const rect = draftCropRect.value;
    draftCropRect.value = null;
    if (!rect || rect.width < 0.02 || rect.height < 0.02) return;
    const prev = editorState.value.crop;
    const crop: NormalizedRect = prev
      ? {
          x: prev.x + rect.x * prev.width,
          y: prev.y + rect.y * prev.height,
          width: rect.width * prev.width,
          height: rect.height * prev.height,
        }
      : rect;
    commitState({
      ...editorState.value,
      crop,
      operations: Engine.remapOperationsForCrop(editorState.value.operations, rect),
    });
    activeTool.value = 'redact-box';
    wb.toast.show('Crop applied.', 'success');
  }

  function handleCancelCrop(): void {
    draftCropRect.value = null;
    redrawCanvas();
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
        { kind: 'text', at, text, color: markupColor.value, thickness: markupThickness.value },
      ],
    });
  }

  const getCanvasPoint = (e: PointerEvent): NormalizedPoint | null =>
    normalizedPointFromRect(canvasRef.value?.getBoundingClientRect(), e);

  function buildDraft(start: NormalizedPoint, cur: NormalizedPoint): CanvasOperation | null {
    const mode = activeTool.value;
    if (mode === 'crop' || mode === 'text') return null;
    if (mode === 'arrow' || mode === 'line') {
      return {
        kind: mode,
        from: start,
        to: cur,
        color: markupColor.value,
        thickness: markupThickness.value,
      };
    }
    const rect = Engine.normalizeRectFromPoints(start, cur);
    if (mode === 'redact-box' || mode === 'redact-blur' || mode === 'redact-pixelate') {
      return { kind: mode, rect };
    }
    return { kind: mode, rect, color: markupColor.value, thickness: markupThickness.value };
  }

  function beginDragAt(pt: NormalizedPoint, pointerId: number): void {
    if (activeTool.value === 'text') {
      pendingTextPoint.value = pt;
      return;
    }
    dragStart = pt;
    draftOp.value = null;
    if (activeTool.value === 'crop') draftCropRect.value = Engine.normalizeRectFromPoints(pt, pt);
    try {
      canvasRef.value?.setPointerCapture(pointerId);
    } catch {
      // Synthetic pointer events in tests may not have an active pointerId
    }
  }

  function onStagePointerDown(event: PointerEvent): void {
    if (wb.guardrails.isBlocked.value || !sourceImage.value) return;
    if (canvasActivated.value) {
      onCanvasPointerDown(event);
      return;
    }
    pendingActivation?.abort();
    const initialPt = normalizedPointFromRect(
      event.currentTarget instanceof HTMLElement
        ? event.currentTarget.getBoundingClientRect()
        : null,
      event,
    );
    const { pointerId } = event;
    let pointerReleased = false;
    const ac = new AbortController();
    pendingActivation = ac;

    if (typeof window !== 'undefined') {
      const onUp = (e: PointerEvent): void => {
        if (e.pointerId === pointerId) pointerReleased = true;
      };
      window.addEventListener('pointerup', onUp, { signal: ac.signal });
      window.addEventListener('pointercancel', onUp, { signal: ac.signal });
    }

    canvasActivated.value = true;
    void nextTick().then(() => {
      const aborted = ac.signal.aborted;
      ac.abort();
      if (pendingActivation === ac) pendingActivation = null;
      if (aborted) return;
      redrawCanvas();
      if (initialPt && (activeTool.value === 'text' || !pointerReleased)) {
        beginDragAt(initialPt, pointerId);
      }
    });
  }

  function onCanvasPointerDown(event: PointerEvent): void {
    if (wb.guardrails.isBlocked.value || !sourceImage.value) return;
    const pt = getCanvasPoint(event);
    if (pt) beginDragAt(pt, event.pointerId);
  }

  function onCanvasPointerMove(event: PointerEvent): void {
    if (!dragStart) return;
    const pt = getCanvasPoint(event);
    if (!pt) return;
    if (activeTool.value === 'crop')
      draftCropRect.value = Engine.normalizeRectFromPoints(dragStart, pt);
    else draftOp.value = buildDraft(dragStart, pt);
    redrawCanvas();
  }

  function onCanvasPointerUp(event: PointerEvent): void {
    if (!dragStart) return;
    const pt = getCanvasPoint(event);
    const start = dragStart;
    dragStart = null;
    draftOp.value = null;

    if (pt && activeTool.value === 'crop') {
      draftCropRect.value = Engine.normalizeRectFromPoints(start, pt);
      redrawCanvas();
      return;
    }

    const op = pt ? buildDraft(start, pt) : null;
    if (op) {
      const tiny =
        'from' in op
          ? Math.hypot(op.to.x - op.from.x, op.to.y - op.from.y) < 0.01
          : 'rect' in op && op.rect.width < 0.01 && op.rect.height < 0.01;
      if (!tiny)
        commitState({ ...editorState.value, operations: [...editorState.value.operations, op] });
    }
    redrawCanvas();
  }

  async function handleFilesPicked(files: File[]): Promise<void> {
    const file = files[0];
    if (!file) return;
    handleReset();
    const nextUrl = wb.session.urls.create(file);
    const img = await loadHtmlImage(nextUrl);
    if (!img || img.naturalWidth === 0) {
      wb.session.urls.revoke(nextUrl);
      wb.errorMessage.value = 'Could not decode image file.';
      return;
    }

    sourceFile.value = file;
    previewUrl.value = nextUrl;
    sourceImage.value = img;
    canvasMeta.value = {
      width: img.naturalWidth,
      height: img.naturalHeight,
      scaledForMobile: false,
    };
    wb.guardrails.evaluate({
      totalBytes: file.size,
      imageWidth: img.naturalWidth,
      imageHeight: img.naturalHeight,
    });
    losslessBypassAllowed.value = file.size <= EDIT_LOSSLESS_MAX_BYTES;

    inspecting.value = true;
    try {
      const [inspected] = await Promise.all([
        inspectImageMetadata(file),
        import('@tools/engine-image').catch(() => undefined),
      ]);
      metadata.value = inspected;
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
    if (!canvas) throw new Error('Canvas is empty.');
    const savedCrop = draftCropRect.value;
    draftCropRect.value = null;
    redrawCanvas();
    if (canvas.width <= 0 || canvas.height <= 0) throw new Error('Canvas is empty.');
    try {
      const { encodeCanvasToCleanImage } = await import('@tools/engine-image');
      return (await encodeCanvasToCleanImage(canvas, { format, quality: 92 })).blob;
    } finally {
      draftCropRect.value = savedCrop;
      redrawCanvas();
    }
  }

  function setEditGroup(next: string): void {
    if (next !== 'redact' && next !== 'markup' && next !== 'trim') return;
    activeGroup.value = next;
    if (next === 'redact' && !activeTool.value.startsWith('redact-'))
      activeTool.value = 'redact-box';
    else if (
      next === 'markup' &&
      (activeTool.value.startsWith('redact-') || activeTool.value === 'crop')
    ) {
      activeTool.value = 'arrow';
    } else if (next === 'trim') activeTool.value = 'crop';
  }

  function selectTool(mode: EditToolMode): void {
    activeTool.value = mode;
    activeGroup.value = mode.startsWith('redact-') ? 'redact' : mode === 'crop' ? 'trim' : 'markup';
  }

  async function handleExport(): Promise<void> {
    const file = sourceFile.value;
    if (!file || wb.guardrails.isBlocked.value) return;
    wb.clearError();
    wb.clearExport();

    try {
      if (!hasVisualEdits.value && losslessBypassAllowed.value) {
        let meta = metadata.value;
        if (isSourceJpeg.value && (inspecting.value || meta === null)) {
          meta = await inspectImageMetadata(file);
          metadata.value = meta;
        }
        if (isSourceJpeg.value && isNonUpright(meta)) {
          const outName = buildOutputFilename(file.name, 'jpg');
          publishExport(
            await renderCanvasToBlob('jpeg'),
            outName,
            `Downloaded ${outName} (orientation baked upright & metadata stripped).`,
          );
          return;
        }
        const [{ stripImageMetadataLossless }, raw] = await Promise.all([
          import('@tools/engine-image'),
          file.arrayBuffer().then((buf) => new Uint8Array(buf)),
        ]);
        const blob = new Blob([toExactArrayBuffer(stripImageMetadataLossless(raw).bytes)], {
          type: file.type || 'application/octet-stream',
        });
        const outName = buildOutputFilename(file.name);
        publishExport(blob, outName, `Downloaded ${outName} (metadata stripped losslessly).`);
        return;
      }

      const blob = await renderCanvasToBlob(exportFormat.value);
      const outName = buildOutputFilename(file.name, exportFormat.value === 'jpeg' ? 'jpg' : 'png');
      publishExport(blob, outName, `Downloaded ${outName} (${formatByteSize(blob.size)}).`);
    } catch {
      wb.setError('Could not export edited image locally.', 'EDIT_FAILED', true);
    }
  }

  async function handleCopyImage(): Promise<void> {
    if (!sourceImage.value || wb.guardrails.isBlocked.value) return;
    const nav: { readonly clipboard?: Partial<Clipboard> } | undefined =
      typeof navigator !== 'undefined' ? navigator : undefined;
    if (typeof nav?.clipboard?.write !== 'function' || typeof ClipboardItem === 'undefined') {
      wb.toast.show(
        'Image clipboard copy is not supported in this browser; use Download.',
        'warning',
      );
      return;
    }
    try {
      await nav.clipboard.write([new ClipboardItem({ 'image/png': renderCanvasToBlob('png') })]);
      wb.session.markClean();
      wb.toast.show('Image copied to clipboard.', 'success');
    } catch {
      wb.toast.show('Clipboard copy blocked by browser; use Download.', 'danger');
    }
  }

  function handleReset(): void {
    pendingActivation?.abort();
    pendingActivation = null;
    dragStart = null;
    if (canvasRef.value) releaseCanvas(canvasRef.value);
    sourceFile.value = null;
    sourceImage.value = null;
    previewUrl.value = '';
    losslessBypassAllowed.value = true;
    canvasActivated.value = false;
    canvasMeta.value = { width: 0, height: 0, scaledForMobile: false };
    metadata.value = null;
    showExif.value = false;
    history.value = Engine.createHistory(Engine.INITIAL_EDITOR_STATE);
    activeGroup.value = 'redact';
    activeTool.value = 'redact-box';
    draftOp.value = null;
    draftCropRect.value = null;
    pendingTextPoint.value = null;
    textDraft.value = '';
    wb.resetBase();
  }

  watch([editorState, canvasActivated], () => {
    if (canvasActivated.value) void nextTick().then(redrawCanvas);
  });

  onBeforeUnmount(() => {
    pendingActivation?.abort();
    if (canvasRef.value) releaseCanvas(canvasRef.value);
    sourceImage.value = null;
  });

  const toolKey = (id: string, key: string, label: string, mode: EditToolMode) =>
    plainKeyShortcut(id, key, label, () => {
      if (sourceImage.value) selectTool(mode);
    });

  useKeyboardShortcuts(() => [
    wb.shortcutsToggleDef(),
    toolKey('tool-redact-box', 'b', 'Redact box', 'redact-box'),
    toolKey('tool-crop', 'c', 'Crop', 'crop'),
    toolKey('tool-arrow', 'a', 'Arrow', 'arrow'),
    toolKey('tool-text', 't', 'Text label', 'text'),
    plainKeyShortcut('rotate-90', 'r', 'Rotate 90°', handleRotate90),
    cmdKeyShortcut('undo', 'z', 'Undo', () => stepHistory(Engine.undoHistory)),
    cmdKeyShortcut('redo', 'z', 'Redo', () => stepHistory(Engine.redoHistory), { shift: true }),
    cmdKeyShortcut('save-export', 's', 'Export image', () => {
      if (wb.exportedUrl.value && downloadAnchorRef.value) downloadAnchorRef.value.click();
      else void handleExport();
    }),
    {
      ...cmdKeyShortcut('copy-image', 'c', 'Copy image', () => void handleCopyImage()),
      requireEmptySelection: true,
    },
    escapeKeyShortcut(() => {
      if (pendingTextPoint.value) {
        pendingTextPoint.value = null;
        textDraft.value = '';
      } else if (draftCropRect.value) handleCancelCrop();
      else if (wb.showShortcuts.value) wb.showShortcuts.value = false;
      else if (wb.mobileInspectorOpen.value) wb.mobileInspectorOpen.value = false;
    }),
  ]);

  return {
    ...wb,
    editGroupOptions: EDIT_GROUP_OPTIONS,
    shortcutsList: EDIT_SHORTCUTS,
    sourceFile,
    previewUrl,
    canvasMeta,
    metadata,
    inspecting,
    canvasActivated,
    activeGroup,
    activeTool,
    markupColor,
    markupThickness,
    textDraft,
    pendingTextPoint,
    exportFormat,
    showExif,
    draftCropRect,
    hasVisualEdits,
    needsOrientationBake,
    canUndo,
    canRedo,
    handleUndo: () => stepHistory(Engine.undoHistory),
    handleRedo: () => stepHistory(Engine.redoHistory),
    handleRotate90,
    handleFlipH,
    handleFlipV,
    handleApplyCrop,
    handleCancelCrop,
    handleCommitText,
    onStagePointerDown,
    onCanvasPointerDown,
    onCanvasPointerMove,
    onCanvasPointerUp,
    handleFilesPicked,
    setEditGroup,
    selectTool,
    handleExport,
    handleCopyImage,
    handleReset,
  };
}
