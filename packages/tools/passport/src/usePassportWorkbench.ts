import { computed, onBeforeUnmount, onMounted, ref, shallowRef, type Ref } from 'vue';
import {
  createImageMegapixelGuardrailRule,
  createImageSizeGuardrailRule,
  detectDeviceProfile,
  formatByteSize,
  isComposingEvent,
  isEditableTarget,
  loadHtmlImage,
  releaseCanvas,
  rotateClockwise90,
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
} from '@tools/ui';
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

const NUDGE_KEYS: readonly (readonly [string, string, number, number])[] = [
  ['ArrowLeft', 'Nudge left', -0.02, 0],
  ['ArrowRight', 'Nudge right', 0.02, 0],
  ['ArrowUp', 'Nudge up', 0, -0.02],
  ['ArrowDown', 'Nudge down', 0, 0.02],
];

function drawToCanvas(img: HTMLImageElement, w: number, h: number): HTMLCanvasElement | null {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) {
    releaseCanvas(c);
    return null;
  }
  ctx.drawImage(img, 0, 0, w, h);
  return c;
}

export function usePassportWorkbench(refs?: {
  readonly stageRef?: Ref<PassportStageHandle | null>;
}) {
  const stageRef = refs?.stageRef ?? ref<PassportStageHandle | null>(null);
  const sourceFile = shallowRef<File | null>(null);
  const workingSource = shallowRef<
    (CanvasImageSource & { readonly width: number; readonly height: number }) | null
  >(null);

  const base = useWorkbenchBase({
    toolId: 'passport',
    guardrailPolicy: PASSPORT_GUARDRAIL_POLICY,
    toastTone: 'default',
    intake: {
      multiple: false,
      canDropFiles: () => !sourceFile.value && !base.processing.value,
      onDropFiles: (f) => void handleFiles(f),
      canPaste: () => !sourceFile.value && !base.processing.value,
      pasteMimePrefix: 'image/',
      onPasteFiles: (f) => void handleFiles(f),
    },
  });

  let workingCanvasEl: HTMLCanvasElement | null = null;
  let sourceImgUrl = '';
  const sourceSize = ref({ w: 0, h: 0 });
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

  const activePreset = computed(() => getPassportPresetById(presetId.value));
  const activeDims = computed(() => resolvePhotoDimensions(activePreset.value, customSpec.value));
  const activeSheet = computed(() => getPrintSheetById(sheetId.value));
  const sheetLayout = computed(() =>
    computeSheetTiling(activeDims.value, activeSheet.value, { includeGap: includeGap.value }),
  );
  const dpiStatus = computed(() =>
    computeEffectiveCropDpi(
      sourceSize.value.w || 1,
      sourceSize.value.h || 1,
      activeDims.value,
      framing.value,
    ),
  );
  const headerMeta = computed(() => {
    const dim = `${activePreset.value.shortLabel} · ${activeDims.value.widthPx}×${activeDims.value.heightPx} px · 300 DPI`;
    return mode.value === 'sheet'
      ? `${dim} · ${sheetLayout.value.count}× on ${activeSheet.value.label}`
      : dim;
  });
  const exportButtonLabel = computed(() => {
    if (base.processing.value) return 'Exporting…';
    if (mode.value === 'sheet') {
      return `Export ${activeSheet.value.label} Sheet (${sheetFormat.value === 'pdf' ? '.pdf' : '.jpg'})`;
    }
    if (!portalTargetKb.value) return 'Export 300 DPI JPEG';
    return `Export JPEG (<= ${portalTargetKb.value >= 1024 ? '1 MB' : `${portalTargetKb.value} KB`})`;
  });

  function releaseWorkingSource(): void {
    if (workingCanvasEl) {
      releaseCanvas(workingCanvasEl);
      workingCanvasEl = null;
    }
    if (sourceImgUrl) {
      base.session.urls.revoke(sourceImgUrl);
      sourceImgUrl = '';
    }
    workingSource.value = null;
    stageRef.value?.releaseCanvas();
  }

  base.session.onDispose(releaseWorkingSource);

  async function handleFiles(files: File[]): Promise<void> {
    const file = files[0];
    if (!file) return;
    base.clearError();
    const tempUrl = base.session.urls.create(file);
    let keepTempUrl = false;
    try {
      const img = await loadHtmlImage(tempUrl);
      if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) throw new Error('Decode failed');
      const device = detectDeviceProfile();
      base.guardrails.evaluate({
        totalBytes: file.size,
        imageWidth: img.naturalWidth,
        imageHeight: img.naturalHeight,
      });
      base.clearExport();
      releaseWorkingSource();
      sourceFile.value = file;
      sourceSize.value = { w: img.naturalWidth, h: img.naturalHeight };
      framing.value = { ...INITIAL_FRAMING_STATE };
      lighting.value = { ...INITIAL_LIGHTING_STATE };

      let [targetW, targetH, clampedMobile] = [img.naturalWidth, img.naturalHeight, false];
      if (device.isMobile) {
        const { clampCanvasDimensions } = await import('@tools/engine-image');
        const c = clampCanvasDimensions(img.naturalWidth, img.naturalHeight, device);
        if (c.wasClamped) [targetW, targetH, clampedMobile] = [c.width, c.height, true];
      }

      const canvas = drawToCanvas(img, targetW, targetH);
      if (canvas) {
        workingCanvasEl = canvas;
        workingSource.value = canvas;
        sourceSize.value = { w: targetW, h: targetH };
        scaledForMobile.value = clampedMobile;
      } else {
        workingSource.value = img;
        sourceImgUrl = tempUrl;
        keepTempUrl = true;
        scaledForMobile.value = false;
      }
      base.session.markDirty();
    } catch {
      base.setError(
        'Could not open this image locally. Try a standard JPEG, PNG, or WebP.',
        'PASSPORT_LOAD_FAILED',
        true,
      );
    } finally {
      if (!keepTempUrl) base.session.urls.revoke(tempUrl);
    }
  }

  function handlePresetChange(nextId: PassportPresetId): void {
    presetId.value = nextId;
    portalTargetKb.value = getPassportPresetById(nextId).defaultPortalTargetKb;
  }

  const patchFraming = (patch: Partial<PassportFramingState>): void => {
    framing.value = clampFraming({ ...framing.value, ...patch });
  };
  const handleRotate90 = (): void =>
    patchFraming({ quarterTurns: rotateClockwise90(framing.value.quarterTurns) });

  async function handleExport(): Promise<void> {
    const source = workingSource.value;
    if (!source || base.processing.value || base.guardrails.isBlocked.value) return;
    if (mode.value === 'sheet' && sheetLayout.value.count === 0) {
      base.toast.show('Selected custom photo is larger than the chosen print sheet.', 'warning');
      return;
    }

    base.processing.value = true;
    base.clearError();
    try {
      const artifact =
        mode.value === 'single'
          ? await exportSinglePassportJpeg(
              source,
              activeDims.value,
              framing.value,
              lighting.value,
              { targetBytes: portalTargetKb.value ? portalTargetKb.value * 1024 : null },
            )
          : await exportPrintSheetArtifact(
              source,
              activeDims.value,
              framing.value,
              lighting.value,
              sheetLayout.value,
              { showCropMarks: showCropMarks.value, format: sheetFormat.value },
            );

      const ext = sheetFormat.value === 'pdf' ? 'pdf' : 'jpg';
      const filename =
        mode.value === 'single'
          ? `passport-${presetId.value}-300dpi.jpg`
          : `passport-${presetId.value}-sheet-${sheetId.value}-300dpi.${ext}`;
      base.setExport(artifact.blob, filename);
      base.session.markClean();

      const sz = formatByteSize(artifact.bytes.byteLength);
      if (mode.value === 'sheet') {
        base.toast.show(
          `Exported ${sheetLayout.value.count}× ${activeSheet.value.label} sheet (${sz} · 300 DPI)`,
          'success',
        );
      } else if (portalTargetKb.value && !artifact.metTarget) {
        base.toast.show(`Exported smallest JPEG (${sz}) — still above target limit.`, 'warning');
      } else {
        base.toast.show(
          `Exported ${activePreset.value.shortLabel} JPEG (${sz} · zero EXIF)`,
          'success',
        );
      }
    } catch {
      base.setError('Could not export passport photo locally.', 'PASSPORT_EXPORT_FAILED', true);
    } finally {
      base.processing.value = false;
    }
  }

  function handleWipe(): void {
    releaseWorkingSource();
    sourceFile.value = null;
    sourceSize.value = { w: 0, h: 0 };
    scaledForMobile.value = false;
    framing.value = { ...INITIAL_FRAMING_STATE };
    lighting.value = { ...INITIAL_LIGHTING_STATE };
    comparingOriginal.value = false;
    base.resetBase();
    base.toast.show('Photo cleared from memory.');
  }

  useKeyboardShortcuts(() => [
    base.shortcutsToggleDef(),
    escapeKeyShortcut(() => {
      if (base.showShortcuts.value) base.showShortcuts.value = false;
      else if (base.mobileInspectorOpen.value) base.mobileInspectorOpen.value = false;
    }, 'Close popover / sheet'),
    ...(workingSource.value
      ? [
          plainKeyShortcut('rotate-90', 'r', 'Rotate 90°', handleRotate90),
          cmdKeyShortcut('export', 's', 'Export photo or sheet', () => void handleExport()),
        ]
      : []),
    ...(workingSource.value && mode.value === 'single'
      ? [
          {
            id: 'zoom-in',
            keys: '+',
            label: 'Zoom in',
            match: (e: KeyboardEvent) =>
              (e.key === '+' || e.key === '=') && !e.ctrlKey && !e.metaKey && !e.altKey,
            handler: () => patchFraming({ zoom: Number((framing.value.zoom + 0.1).toFixed(2)) }),
          },
          plainKeyShortcut('zoom-out', '-', 'Zoom out', () =>
            patchFraming({ zoom: Number((framing.value.zoom - 0.1).toFixed(2)) }),
          ),
          ...NUDGE_KEYS.map(([key, label, dx, dy]) =>
            plainKeyShortcut(`nudge-${key}`, key, label, () =>
              patchFraming({ panX: framing.value.panX + dx, panY: framing.value.panY + dy }),
            ),
          ),
        ]
      : []),
  ]);

  const onKeyDown = (e: KeyboardEvent): void => {
    if (
      isComposingEvent(e) ||
      e.code !== 'Space' ||
      !workingSource.value ||
      mode.value !== 'single' ||
      isEditableTarget(e.target) ||
      e.target instanceof HTMLButtonElement
    ) {
      return;
    }
    e.preventDefault();
    comparingOriginal.value = true;
  };
  const clearCompare = (): void => {
    if (comparingOriginal.value) comparingOriginal.value = false;
  };
  const onKeyUp = (e: KeyboardEvent): void => {
    if (e.code === 'Space') clearCompare();
  };

  onMounted(() => {
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', clearCompare);
    void import('@tools/engine-image').catch(() => undefined);
  });
  onBeforeUnmount(() => {
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', clearCompare);
    releaseWorkingSource();
  });

  return {
    ...base,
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
    activePreset,
    activeSheet,
    activeDims,
    sheetLayout,
    dpiStatus,
    headerMeta,
    exportButtonLabel,
    handleFiles,
    handlePresetChange,
    handleRotate90,
    handleExport,
    handleWipe,
  };
}

export type PassportWorkbench = ReturnType<typeof usePassportWorkbench>;
