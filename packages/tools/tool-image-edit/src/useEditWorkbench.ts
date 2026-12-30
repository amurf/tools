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
  createImageMegapixelGuardrailRule,
  createImageSizeGuardrailRule,
  detectDeviceProfile,
  evaluateGuardrails,
  formatByteSize,
  getToolById,
  loadHtmlImage,
  releaseCanvas,
  toExactArrayBuffer,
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
import {
  CURATED_MARKUP_COLORS,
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
import {
  EMPTY_INSPECTED_METADATA,
  inspectImageMetadata,
  type InspectedMetadata,
} from './exif-inspector.ts';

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

function buildOutputFilename(original: string, extOverride?: 'png' | 'jpg'): string {
  const dot = original.lastIndexOf('.');
  const base = dot > 0 ? original.slice(0, dot) : original || 'image';
  if (extOverride) {
    return `${base}-edited.${extOverride}`;
  }
  const ext = dot > 0 ? original.slice(dot) : '';
  return `${base}-clean${ext}`;
}

export function useEditWorkbench(options: UseEditWorkbenchOptions = {}) {
  const tool = getToolById('edit');
  const session = useToolSession();
  const toast = useToast();

  const canvasRef = options.canvasRef ?? ref<HTMLCanvasElement | null>(null);
  const downloadAnchorRef = options.downloadAnchorRef ?? shallowRef<HTMLAnchorElement | null>(null);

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

  // Shell / Guardrail state
  const mobileInspectorOpen = ref(false);
  const showShortcuts = ref(false);
  const guardrailWarnings = ref<readonly GuardrailWarning[]>([]);
  const guardrailAccepted = ref(false);
  const fatalGuardrailMessage = ref('');
  const errorMessage = ref('');
  const showDiagnostics = ref(false);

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

  function clearExport(): void {
    if (exportedUrl.value) {
      session.urls.revoke(exportedUrl.value);
      exportedUrl.value = '';
    }
    exportedName.value = '';
    exportedFile.value = null;
  }

  function publishExportBlob(blob: Blob, filename: string, mime: string, toastText: string): void {
    if (exportedUrl.value) {
      session.urls.revoke(exportedUrl.value);
    }
    const url = session.urls.create(blob);
    exportedUrl.value = url;
    exportedName.value = filename;
    exportedFile.value = new File([blob], filename, { type: mime });
    triggerBrowserDownload(url, filename);
    session.markClean();
    toast.show(toastText, 'success');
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
    toast.show('Crop applied.', 'success');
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
    const check = evaluateGuardrails(EDIT_GUARDRAIL_POLICY, {
      device,
      totalBytes: file.size,
      imageWidth: img.naturalWidth,
      imageHeight: img.naturalHeight,
    });
    guardrailWarnings.value = check.softWarnings;
    guardrailAccepted.value = !check.hasSoftWarning;
    losslessBypassAllowed.value = file.size <= EDIT_LOSSLESS_MAX_BYTES;

    inspecting.value = true;
    try {
      const [inspected] = await Promise.all([
        inspectImageMetadata(file),
        import('@suite/engine-image').catch(() => undefined),
      ]);
      metadata.value = inspected;
    } catch {
      metadata.value = EMPTY_INSPECTED_METADATA;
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
      const { encodeCanvasToCleanImage } = await import('@suite/engine-image');
      const encoded = await encodeCanvasToCleanImage(canvas, {
        format,
        quality: 92,
      });
      return encoded.blob;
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
          currentMeta = await inspectImageMetadata(file).catch(() => EMPTY_INSPECTED_METADATA);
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
          publishExportBlob(
            blob,
            outName,
            'image/jpeg',
            `Downloaded ${outName} (orientation baked upright & metadata stripped).`,
          );
          return;
        }

        // Zero visual edits (<= 50 MB) and upright pixels: bypass Canvas and strip metadata losslessly!
        const [{ stripImageMetadataLossless }, raw] = await Promise.all([
          import('@suite/engine-image'),
          file.arrayBuffer().then((buf) => new Uint8Array(buf)),
        ]);
        const stripped = stripImageMetadataLossless(raw);
        const mime = file.type || 'application/octet-stream';
        const blob = new Blob([toExactArrayBuffer(stripped.bytes)], { type: mime });
        const outName = buildOutputFilename(file.name);
        publishExportBlob(
          blob,
          outName,
          mime,
          `Downloaded ${outName} (metadata stripped losslessly).`,
        );
        return;
      }

      const blob = await renderCanvasToBlob(exportFormat.value);
      const ext = exportFormat.value === 'jpeg' ? 'jpg' : 'png';
      const outName = buildOutputFilename(file.name, ext);
      publishExportBlob(
        blob,
        outName,
        blob.type,
        `Downloaded ${outName} (${formatByteSize(blob.size)}).`,
      );
    } catch {
      errorMessage.value = 'Could not export edited image locally.';
      showDiagnostics.value = true;
    }
  }

  async function handleCopyImage(): Promise<void> {
    if (!sourceImage.value || blockedByGuardrail.value) return;
    const nav: { readonly clipboard?: Partial<Clipboard> } | undefined =
      typeof navigator !== 'undefined' ? navigator : undefined;
    if (typeof nav?.clipboard?.write !== 'function' || typeof ClipboardItem === 'undefined') {
      toast.show('Image clipboard copy is not supported in this browser; use Download.', 'warning');
      return;
    }
    try {
      const pngBlobPromise = renderCanvasToBlob('png');
      await nav.clipboard.write([new ClipboardItem({ 'image/png': pngBlobPromise })]);
      session.markClean();
      toast.show('Image copied to clipboard.', 'success');
    } catch {
      toast.show('Clipboard copy blocked by browser; use Download.', 'danger');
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
      releaseCanvas(canvas);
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
    session.reset();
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
      releaseCanvas(canvas);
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
      keys: '⌘/Ctrl + Z',
      label: 'Undo',
      match: (e) => isPrimaryModifier(e) && !e.shiftKey && e.key.toLowerCase() === 'z',
      handler: () => {
        handleUndo();
      },
    },
    {
      id: 'redo',
      keys: '⌘/Ctrl + ⇧ + Z',
      label: 'Redo',
      match: (e) => isPrimaryModifier(e) && e.shiftKey && e.key.toLowerCase() === 'z',
      handler: () => {
        handleRedo();
      },
    },
    {
      id: 'save-export',
      keys: '⌘/Ctrl + S',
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
      keys: '⌘/Ctrl + C',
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

  useWindowFileIntake({
    multiple: false,
    canDropFiles: () => !sourceFile.value,
    onDropFiles: (files) => {
      void handleFilesPicked(files);
    },
    canPaste: () => !sourceFile.value,
    pasteMimePrefix: 'image/',
    onPasteFiles: (files) => {
      void handleFilesPicked(files);
    },
  });

  return {
    tool,
    editGroupOptions: EDIT_GROUP_OPTIONS,
    shortcutsList: EDIT_SHORTCUTS,
    sourceFile,
    previewUrl,
    canvasWidth,
    canvasHeight,
    scaledForMobile,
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
    exportedUrl,
    exportedName,
    exportedFile,
    mobileInspectorOpen,
    showShortcuts,
    guardrailWarnings,
    guardrailAccepted,
    fatalGuardrailMessage,
    errorMessage,
    showDiagnostics,
    toast,
    hasVisualEdits,
    needsOrientationBake,
    canUndo,
    canRedo,
    blockedByGuardrail,
    handleUndo,
    handleRedo,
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
