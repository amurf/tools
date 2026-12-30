import { computed, onBeforeUnmount, onMounted, ref, shallowRef, type Ref } from 'vue';
import {
  createImageMegapixelGuardrailRule,
  createImageSizeGuardrailRule,
  detectDeviceProfile,
  evaluateGuardrails,
  formatByteSize,
  getToolById,
  isComposingEvent,
  isEditableTarget,
  loadHtmlImage,
  releaseCanvas,
  rotateClockwise90,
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
  computeSheetTiling,
  getPassportPresetById,
  getPrintSheetById,
  resolvePhotoDimensions,
  type CustomPhotoSpec,
  type PassportPresetId,
  type PrintSheetId,
} from './passport-presets.ts';
import {
  INITIAL_FRAMING_STATE,
  INITIAL_LIGHTING_STATE,
  clampFraming,
  computeEffectiveCropDpi,
  type PassportFramingState,
  type PassportLightingState,
} from './passport-render.ts';
import { exportPrintSheetArtifact, exportSinglePassportJpeg } from './passport-export.ts';

export interface PassportStageHandle {
  releaseCanvas(): void;
}

export const PASSPORT_MODE_OPTIONS: readonly SegmentedOption[] = [
  { value: 'single', label: 'Single Photo' },
  { value: 'sheet', label: 'Print Sheet' },
];

export const PASSPORT_SHORTCUTS: readonly ShortcutDisplayItem[] = [
  { keys: '+ / -', label: 'Zoom in / out' },
  { keys: '↑ ↓ ← →', label: 'Nudge photo position' },
  { keys: 'R', label: 'Rotate 90°' },
  { keys: 'Space', label: 'Hold to compare original' },
  { keys: '⌘/Ctrl + S', label: 'Export photo or sheet' },
  { keys: 'Esc', label: 'Close popover / sheet' },
  { keys: '?', label: 'Toggle shortcuts' },
];

export const PASSPORT_GUARDRAIL_POLICY: GuardrailPolicy = {
  rules: [
    createImageMegapixelGuardrailRule(
      'PASSPORT_MEGAPIXELS',
      'photo',
      'may require scaling on this device.',
    ),
    createImageSizeGuardrailRule('PASSPORT_SIZE'),
  ],
  canvasFatal: 'mobile-clamp-edge-or-pixels',
};

export function usePassportWorkbench(refs?: {
  readonly stageRef?: Ref<PassportStageHandle | null>;
}) {
  const tool = getToolById('passport');
  const session = useToolSession();
  const stageRef = refs?.stageRef ?? ref<PassportStageHandle | null>(null);

  const sourceFile = shallowRef<File | null>(null);
  const workingSource = shallowRef<
    (CanvasImageSource & { readonly width: number; readonly height: number }) | null
  >(null);
  let workingCanvasEl: HTMLCanvasElement | null = null;
  let sourceImgUrl = '';
  const sourceNaturalWidth = ref(0);
  const sourceNaturalHeight = ref(0);
  const scaledForMobile = ref(false);

  const mode = ref<'single' | 'sheet'>('single');
  const presetId = ref<PassportPresetId>('us-passport');
  const customSpec = ref<CustomPhotoSpec>({ unit: 'mm', width: 35, height: 45 });
  const framing = ref<PassportFramingState>({ ...INITIAL_FRAMING_STATE });
  const lighting = ref<PassportLightingState>({ ...INITIAL_LIGHTING_STATE });
  const showOverlay = ref(true);
  const comparingOriginal = ref(false);

  const portalTargetKb = ref<number | null>(240);
  const sheetId = ref<PrintSheetId>('4x6');
  const sheetFormat = ref<'jpeg' | 'pdf'>('jpeg');
  const showCropMarks = ref(true);
  const includeGap = ref(true);

  const exporting = ref(false);
  const lastExportUrl = ref('');
  const lastExportFile = shallowRef<File | null>(null);
  const mobileInspectorOpen = ref(false);
  const showShortcuts = ref(false);
  const guardrailWarnings = ref<readonly GuardrailWarning[]>([]);
  const guardrailAccepted = ref(false);
  const errorMessage = ref('');
  const showDiagnostics = ref(false);
  const toast = useToast();

  const activePreset = computed(() => getPassportPresetById(presetId.value));
  const activeDims = computed(() => resolvePhotoDimensions(activePreset.value, customSpec.value));
  const activeSheet = computed(() => getPrintSheetById(sheetId.value));
  const sheetLayout = computed(() =>
    computeSheetTiling(activeDims.value, activeSheet.value, { includeGap: includeGap.value }),
  );

  const dpiStatus = computed(() =>
    computeEffectiveCropDpi(
      sourceNaturalWidth.value || 1,
      sourceNaturalHeight.value || 1,
      activeDims.value,
      framing.value,
    ),
  );

  const blockedByGuardrail = computed(
    () => guardrailWarnings.value.length > 0 && !guardrailAccepted.value,
  );

  const headerMeta = computed(() => {
    const base = `${activePreset.value.shortLabel} · ${activeDims.value.widthPx}×${activeDims.value.heightPx} px · 300 DPI`;
    return mode.value === 'sheet'
      ? `${base} · ${sheetLayout.value.count}× on ${activeSheet.value.label}`
      : base;
  });

  const exportButtonLabel = computed(() => {
    if (exporting.value) return 'Exporting…';
    if (mode.value === 'single') {
      if (portalTargetKb.value) {
        const cap = portalTargetKb.value >= 1024 ? '1 MB' : `${portalTargetKb.value} KB`;
        return `Export JPEG (<= ${cap})`;
      }
      return 'Export 300 DPI JPEG';
    }
    const ext = sheetFormat.value === 'pdf' ? '.pdf' : '.jpg';
    return `Export ${activeSheet.value.label} Sheet (${ext})`;
  });

  function revokeLastExport(): void {
    if (lastExportUrl.value) {
      session.urls.revoke(lastExportUrl.value);
      lastExportUrl.value = '';
    }
    lastExportFile.value = null;
  }

  function releaseWorkingSource(): void {
    if (workingCanvasEl) {
      releaseCanvas(workingCanvasEl);
      workingCanvasEl = null;
    }
    if (sourceImgUrl) {
      session.urls.revoke(sourceImgUrl);
      sourceImgUrl = '';
    }
    workingSource.value = null;
    stageRef.value?.releaseCanvas();
  }

  function resetAllState(): void {
    revokeLastExport();
    releaseWorkingSource();
    session.urls.revokeAll();
    sourceFile.value = null;
    sourceNaturalWidth.value = 0;
    sourceNaturalHeight.value = 0;
    scaledForMobile.value = false;
    framing.value = { ...INITIAL_FRAMING_STATE };
    lighting.value = { ...INITIAL_LIGHTING_STATE };
    comparingOriginal.value = false;
    guardrailWarnings.value = [];
    guardrailAccepted.value = false;
    errorMessage.value = '';
    showDiagnostics.value = false;
    mobileInspectorOpen.value = false;
    session.markClean();
  }

  session.onDispose(() => {
    revokeLastExport();
    releaseWorkingSource();
  });

  async function handleFiles(files: File[]): Promise<void> {
    const file = files[0];
    if (!file) return;

    errorMessage.value = '';
    showDiagnostics.value = false;

    const tempUrl = session.urls.create(file);
    let keepTempUrl = false;
    try {
      const img = await loadHtmlImage(tempUrl);
      if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
        throw new Error('Could not decode image file. Try a standard JPEG, PNG, or WebP photo.');
      }

      const device = detectDeviceProfile();
      const guardrail = evaluateGuardrails(PASSPORT_GUARDRAIL_POLICY, {
        device,
        totalBytes: file.size,
        imageWidth: img.naturalWidth,
        imageHeight: img.naturalHeight,
      });

      revokeLastExport();
      releaseWorkingSource();

      sourceFile.value = file;
      sourceNaturalWidth.value = img.naturalWidth;
      sourceNaturalHeight.value = img.naturalHeight;
      guardrailWarnings.value = guardrail.softWarnings;
      guardrailAccepted.value = false;
      framing.value = { ...INITIAL_FRAMING_STATE };
      lighting.value = { ...INITIAL_LIGHTING_STATE };

      if (device.isMobile) {
        const { clampCanvasDimensions } = await import('@suite/engine-image');
        const clamped = clampCanvasDimensions(img.naturalWidth, img.naturalHeight, {
          isMobile: device.isMobile,
          isIosSafari: device.isIosSafari,
        });
        if (clamped.wasClamped) {
          const clampedCanvas = document.createElement('canvas');
          clampedCanvas.width = clamped.width;
          clampedCanvas.height = clamped.height;
          const ctx = clampedCanvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(img, 0, 0, clamped.width, clamped.height);
            workingCanvasEl = clampedCanvas;
            workingSource.value = clampedCanvas;
            sourceNaturalWidth.value = clamped.width;
            sourceNaturalHeight.value = clamped.height;
            scaledForMobile.value = true;
            session.markDirty();
            return;
          }
          releaseCanvas(clampedCanvas);
        }
      }

      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0);
        workingCanvasEl = canvas;
        workingSource.value = canvas;
      } else {
        releaseCanvas(canvas);
        workingSource.value = img;
        sourceImgUrl = tempUrl;
        keepTempUrl = true;
      }
      scaledForMobile.value = false;
      session.markDirty();
    } catch {
      errorMessage.value = 'Could not open this image locally. Try a standard JPEG, PNG, or WebP.';
      showDiagnostics.value = true;
    } finally {
      if (!keepTempUrl) {
        session.urls.revoke(tempUrl);
      }
    }
  }

  function handlePresetChange(nextId: PassportPresetId): void {
    presetId.value = nextId;
    const preset = getPassportPresetById(nextId);
    portalTargetKb.value = preset.defaultPortalTargetKb;
  }

  function handleModeChange(nextMode: string): void {
    mode.value = nextMode === 'sheet' ? 'sheet' : 'single';
  }

  function handleRotate90(): void {
    framing.value = clampFraming({
      ...framing.value,
      quarterTurns: rotateClockwise90(framing.value.quarterTurns),
    });
  }

  function handleResetFraming(): void {
    framing.value = { ...INITIAL_FRAMING_STATE };
  }

  function handleResetLighting(): void {
    lighting.value = { ...INITIAL_LIGHTING_STATE };
  }

  function buildExportFilename(): string {
    const slug = presetId.value === 'custom' ? 'custom' : presetId.value;
    if (mode.value === 'single') {
      return `passport-${slug}-300dpi.jpg`;
    }
    const ext = sheetFormat.value === 'pdf' ? 'pdf' : 'jpg';
    return `passport-${slug}-sheet-${sheetId.value}-300dpi.${ext}`;
  }

  async function handleExport(): Promise<void> {
    const source = workingSource.value;
    if (!source || exporting.value || blockedByGuardrail.value) return;

    if (mode.value === 'sheet' && sheetLayout.value.count === 0) {
      toast.show('Selected custom photo is larger than the chosen print sheet.', 'warning');
      return;
    }

    exporting.value = true;
    errorMessage.value = '';
    showDiagnostics.value = false;

    try {
      const artifact =
        mode.value === 'single'
          ? await exportSinglePassportJpeg(
              source,
              activeDims.value,
              framing.value,
              lighting.value,
              {
                targetBytes: portalTargetKb.value ? portalTargetKb.value * 1024 : null,
              },
            )
          : await exportPrintSheetArtifact(
              source,
              activeDims.value,
              framing.value,
              lighting.value,
              sheetLayout.value,
              {
                showCropMarks: showCropMarks.value,
                format: sheetFormat.value,
              },
            );

      const filename = buildExportFilename();
      revokeLastExport();
      const url = session.urls.create(artifact.blob);
      lastExportUrl.value = url;
      lastExportFile.value = new File([artifact.blob], filename, { type: artifact.mime });

      triggerBrowserDownload(url, filename);
      session.markClean();

      const sizeLabel = formatByteSize(artifact.bytes.byteLength);
      if (mode.value === 'single') {
        if (portalTargetKb.value && !artifact.metTarget) {
          toast.show(
            `Exported smallest JPEG (${sizeLabel}) — still above target limit.`,
            'warning',
          );
        } else {
          toast.show(
            `Exported ${activePreset.value.shortLabel} JPEG (${sizeLabel} · zero EXIF)`,
            'success',
          );
        }
      } else {
        toast.show(
          `Exported ${sheetLayout.value.count}× ${activeSheet.value.label} sheet (${sizeLabel} · 300 DPI)`,
          'success',
        );
      }
    } catch {
      errorMessage.value = 'Could not export passport photo locally.';
      showDiagnostics.value = true;
    } finally {
      exporting.value = false;
    }
  }

  function handleWipe(): void {
    resetAllState();
    toast.show('Photo cleared from memory.');
  }

  function nudge(dx: number, dy: number): void {
    if (!workingSource.value || mode.value !== 'single') return;
    framing.value = clampFraming({
      ...framing.value,
      panX: framing.value.panX + dx,
      panY: framing.value.panY + dy,
    });
  }

  function adjustZoom(delta: number): void {
    if (!workingSource.value || mode.value !== 'single') return;
    framing.value = clampFraming({
      ...framing.value,
      zoom: Number((framing.value.zoom + delta).toFixed(2)),
    });
  }

  useKeyboardShortcuts(() => [
    {
      id: 'shortcuts-toggle',
      keys: '?',
      label: 'Toggle shortcuts',
      match: (event) => event.key === '?' && !event.ctrlKey && !event.metaKey && !event.altKey,
      handler: () => {
        showShortcuts.value = !showShortcuts.value;
      },
    },
    {
      id: 'close-overlay',
      keys: 'Esc',
      label: 'Close popover / sheet',
      allowInInput: true,
      match: (event) => event.key === 'Escape',
      handler: () => {
        if (showShortcuts.value) {
          showShortcuts.value = false;
        } else if (mobileInspectorOpen.value) {
          mobileInspectorOpen.value = false;
        }
      },
    },
    {
      id: 'rotate-90',
      keys: 'R',
      label: 'Rotate 90°',
      match: (event) =>
        event.key.toLowerCase() === 'r' &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        Boolean(workingSource.value),
      handler: () => {
        handleRotate90();
      },
    },
    {
      id: 'zoom-in',
      keys: '+',
      label: 'Zoom in',
      match: (event) =>
        (event.key === '+' || event.key === '=') &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        Boolean(workingSource.value) &&
        mode.value === 'single',
      handler: () => adjustZoom(0.1),
    },
    {
      id: 'zoom-out',
      keys: '-',
      label: 'Zoom out',
      match: (event) =>
        event.key === '-' &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        Boolean(workingSource.value) &&
        mode.value === 'single',
      handler: () => adjustZoom(-0.1),
    },
    {
      id: 'nudge-left',
      keys: '←',
      label: 'Nudge left',
      match: (event) =>
        event.key === 'ArrowLeft' && Boolean(workingSource.value) && mode.value === 'single',
      handler: () => nudge(-0.02, 0),
    },
    {
      id: 'nudge-right',
      keys: '→',
      label: 'Nudge right',
      match: (event) =>
        event.key === 'ArrowRight' && Boolean(workingSource.value) && mode.value === 'single',
      handler: () => nudge(0.02, 0),
    },
    {
      id: 'nudge-up',
      keys: '↑',
      label: 'Nudge up',
      match: (event) =>
        event.key === 'ArrowUp' && Boolean(workingSource.value) && mode.value === 'single',
      handler: () => nudge(0, -0.02),
    },
    {
      id: 'nudge-down',
      keys: '↓',
      label: 'Nudge down',
      match: (event) =>
        event.key === 'ArrowDown' && Boolean(workingSource.value) && mode.value === 'single',
      handler: () => nudge(0, 0.02),
    },
    {
      id: 'export',
      keys: '⌘/Ctrl + S',
      label: 'Export photo or sheet',
      allowInInput: true,
      match: (event) =>
        isPrimaryModifier(event) && event.key.toLowerCase() === 's' && Boolean(workingSource.value),
      handler: () => {
        void handleExport();
      },
    },
  ]);

  function onWindowKeyDown(event: KeyboardEvent): void {
    if (
      isComposingEvent(event) ||
      event.code !== 'Space' ||
      !workingSource.value ||
      mode.value !== 'single'
    ) {
      return;
    }
    const target = event.target;
    if (isEditableTarget(target) || target instanceof HTMLButtonElement) {
      return;
    }
    event.preventDefault();
    comparingOriginal.value = true;
  }

  function onWindowKeyUp(event: KeyboardEvent): void {
    if (event.code === 'Space' && comparingOriginal.value) {
      comparingOriginal.value = false;
    }
  }

  function onWindowBlur(): void {
    if (comparingOriginal.value) {
      comparingOriginal.value = false;
    }
  }

  onMounted(() => {
    window.addEventListener('keydown', onWindowKeyDown);
    window.addEventListener('keyup', onWindowKeyUp);
    window.addEventListener('blur', onWindowBlur);
    void import('@suite/engine-image').catch(() => undefined);
  });

  onBeforeUnmount(() => {
    window.removeEventListener('keydown', onWindowKeyDown);
    window.removeEventListener('keyup', onWindowKeyUp);
    window.removeEventListener('blur', onWindowBlur);
    revokeLastExport();
    releaseWorkingSource();
  });

  useWindowFileIntake({
    multiple: false,
    canDropFiles: () => !sourceFile.value && !exporting.value,
    onDropFiles: (files) => {
      void handleFiles(files);
    },
    canPaste: () => !sourceFile.value && !exporting.value,
    pasteMimePrefix: 'image/',
    onPasteFiles: (files) => {
      void handleFiles(files);
    },
  });

  return {
    tool,
    modeOptions: PASSPORT_MODE_OPTIONS,
    shortcutsList: PASSPORT_SHORTCUTS,
    sourceFile,
    workingSource,
    scaledForMobile,
    mode,
    presetId,
    customSpec,
    framing,
    lighting,
    showOverlay,
    comparingOriginal,
    portalTargetKb,
    sheetId,
    sheetFormat,
    showCropMarks,
    includeGap,
    exporting,
    lastExportFile,
    mobileInspectorOpen,
    showShortcuts,
    guardrailWarnings,
    guardrailAccepted,
    errorMessage,
    showDiagnostics,
    toast,
    activePreset,
    activeSheet,
    activeDims,
    sheetLayout,
    dpiStatus,
    blockedByGuardrail,
    headerMeta,
    exportButtonLabel,
    handleFiles,
    handlePresetChange,
    handleModeChange,
    handleRotate90,
    handleResetFraming,
    handleResetLighting,
    handleExport,
    handleWipe,
  };
}
