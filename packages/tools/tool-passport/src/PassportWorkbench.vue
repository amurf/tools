<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import {
  detectDeviceProfile,
  evaluateGuardrails,
  formatByteSize,
  getToolById,
  loadHtmlImage,
  rotateClockwise90,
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
  SuiteToast,
  useKeyboardShortcuts,
  useToolSession,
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
import PassportInspectorControls from './PassportInspectorControls.vue';
import PassportStageCanvas from './PassportStageCanvas.vue';

const tool = getToolById('passport');
const session = useToolSession();

const modeOptions: readonly SegmentedOption[] = [
  { value: 'single', label: 'Single Photo' },
  { value: 'sheet', label: 'Print Sheet' },
];

const shortcutsList: readonly ShortcutDisplayItem[] = [
  { keys: '+ / -', label: 'Zoom in / out' },
  { keys: '↑ ↓ ← →', label: 'Nudge photo position' },
  { keys: 'R', label: 'Rotate 90°' },
  { keys: 'Space', label: 'Hold to compare original' },
  { keys: '⌘/Ctrl + S', label: 'Export photo or sheet' },
  { keys: 'Esc', label: 'Close popover / sheet' },
  { keys: '?', label: 'Toggle shortcuts' },
];

const sourceFile = shallowRef<File | null>(null);
const workingSource = shallowRef<
  (CanvasImageSource & { readonly width: number; readonly height: number }) | null
>(null);
let workingCanvasEl: HTMLCanvasElement | null = null;
const sourceNaturalWidth = ref(0);
const sourceNaturalHeight = ref(0);
const scaledForMobile = ref(false);

const stageRef = ref<InstanceType<typeof PassportStageCanvas> | null>(null);
const downloadAnchorRef = shallowRef<HTMLAnchorElement | null>(null);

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
const lastExportName = ref('');
const lastExportFile = shallowRef<File | null>(null);
const mobileInspectorOpen = ref(false);
const showShortcuts = ref(false);
const guardrailWarnings = ref<readonly GuardrailWarning[]>([]);
const guardrailAccepted = ref(false);
const errorMessage = ref('');
const showDiagnostics = ref(false);
const toastMessage = ref('');
const toastTone = ref<'default' | 'success' | 'warning' | 'danger'>('default');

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

function showToast(
  message: string,
  tone: 'default' | 'success' | 'warning' | 'danger' = 'default',
): void {
  toastTone.value = tone;
  toastMessage.value = message;
}

function revokeLastExport(): void {
  if (lastExportUrl.value) {
    session.urls.revoke(lastExportUrl.value);
    lastExportUrl.value = '';
  }
  lastExportName.value = '';
  lastExportFile.value = null;
}

function releaseWorkingSource(): void {
  if (workingCanvasEl) {
    workingCanvasEl.width = 0;
    workingCanvasEl.height = 0;
    workingCanvasEl = null;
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

session.onCleanup(() => {
  revokeLastExport();
  releaseWorkingSource();
});

async function handleFiles(files: File[]): Promise<void> {
  const file = files[0];
  if (!file) return;

  errorMessage.value = '';
  showDiagnostics.value = false;

  const tempUrl = session.urls.create(file);
  try {
    const img = await loadHtmlImage(tempUrl);
    if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
      throw new Error('Could not decode image file. Try a standard JPEG, PNG, or WebP photo.');
    }

    const device = detectDeviceProfile();
    const guardrail = evaluateGuardrails({
      toolId: 'passport',
      device,
      totalBytes: file.size,
      imageWidth: img.naturalWidth,
      imageHeight: img.naturalHeight,
    });

    // Release any prior loaded portrait before committing the new one
    revokeLastExport();
    releaseWorkingSource();

    sourceFile.value = file;
    sourceNaturalWidth.value = img.naturalWidth;
    sourceNaturalHeight.value = img.naturalHeight;
    guardrailWarnings.value = guardrail.softWarnings;
    guardrailAccepted.value = false;
    framing.value = { ...INITIAL_FRAMING_STATE };
    lighting.value = { ...INITIAL_LIGHTING_STATE };

    // On mobile, clamp oversized source images into a safe <= 4096 px / <= 16 MP working canvas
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
          scaledForMobile.value = true;
          session.markDirty();
          return;
        }
        clampedCanvas.width = 0;
        clampedCanvas.height = 0;
      }
    }

    // Store decoded image into a detached Canvas so we can immediately revoke the File ObjectURL
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(img, 0, 0);
      workingCanvasEl = canvas;
      workingSource.value = canvas;
    } else {
      canvas.width = 0;
      canvas.height = 0;
      workingSource.value = img;
    }
    scaledForMobile.value = false;
    session.markDirty();
  } catch (error: unknown) {
    errorMessage.value =
      error instanceof Error ? error.message : 'Could not open this image locally.';
    showDiagnostics.value = true;
  } finally {
    session.urls.revoke(tempUrl);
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

async function triggerDownload(url: string, filename: string): Promise<void> {
  await nextTick();
  const anchor = downloadAnchorRef.value;
  if (anchor) {
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
  }
}

async function handleExport(): Promise<void> {
  const source = workingSource.value;
  if (!source || exporting.value || blockedByGuardrail.value) return;

  if (mode.value === 'sheet' && sheetLayout.value.count === 0) {
    showToast('Selected custom photo is larger than the chosen print sheet.', 'warning');
    return;
  }

  exporting.value = true;
  errorMessage.value = '';
  showDiagnostics.value = false;

  try {
    const artifact =
      mode.value === 'single'
        ? await exportSinglePassportJpeg(source, activeDims.value, framing.value, lighting.value, {
            targetBytes: portalTargetKb.value ? portalTargetKb.value * 1024 : null,
          })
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
    lastExportName.value = filename;
    lastExportFile.value = new File([artifact.blob], filename, { type: artifact.mime });

    await triggerDownload(url, filename);
    session.markClean();

    const sizeLabel = formatByteSize(artifact.bytes.byteLength);
    if (mode.value === 'single') {
      if (portalTargetKb.value && !artifact.metTarget) {
        showToast(`Exported smallest JPEG (${sizeLabel}) — still above target limit.`, 'warning');
      } else {
        showToast(
          `Exported ${activePreset.value.shortLabel} JPEG (${sizeLabel} · zero EXIF)`,
          'success',
        );
      }
    } else {
      showToast(
        `Exported ${sheetLayout.value.count}× ${activeSheet.value.label} sheet (${sizeLabel} · 300 DPI)`,
        'success',
      );
    }
  } catch (error: unknown) {
    errorMessage.value =
      error instanceof Error ? error.message : 'Could not export passport photo locally.';
    showDiagnostics.value = true;
  } finally {
    exporting.value = false;
  }
}

function handleWipe(): void {
  resetAllState();
  showToast('Photo cleared from memory.');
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
  if (event.code !== 'Space' || !workingSource.value || mode.value !== 'single') return;
  const target = event.target;
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    target instanceof HTMLButtonElement
  ) {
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

onMounted(() => {
  window.addEventListener('keydown', onWindowKeyDown);
  window.addEventListener('keyup', onWindowKeyUp);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeyDown);
  window.removeEventListener('keyup', onWindowKeyUp);
  revokeLastExport();
  releaseWorkingSource();
});
</script>

<template>
  <!-- Stage 1: Idle centered intake -->
  <section
    v-if="!workingSource"
    class="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center py-6"
  >
    <header class="mb-6 text-center">
      <h1 class="text-xl font-medium tracking-tight text-ink">
        {{ tool.name }}
      </h1>
      <p class="mt-2 text-sm leading-relaxed text-ink-secondary">
        Shoot against a plain light wall in even light — stays on your device.
      </p>
    </header>

    <FileDropzone
      title="Drop a portrait photo here"
      description="Frame official biometric dimensions, hit portal KB targets, and tile 300 DPI print sheets."
      formats="JPEG · PNG · WebP · Camera"
      accept="image/*"
      enable-paste
      button-label="Choose photo"
      @files="handleFiles"
    />

    <p class="mt-4 text-center text-xs text-ink-muted">
      Stays on your device · Zero uploads · Zero EXIF
    </p>

    <DiagnosticsBanner
      v-if="showDiagnostics && errorMessage"
      class="mt-4"
      variant="error"
      :input="{
        toolId: 'passport',
        errorCode: 'PASSPORT_LOAD_FAILED',
        message: errorMessage,
        fileMime: sourceFile?.type,
        fileSizeBytes: sourceFile?.size,
      }"
      @dismiss="showDiagnostics = false"
    />

    <SuiteToast :message="toastMessage" :tone="toastTone" @dismiss="toastMessage = ''" />
  </section>

  <!-- Stage 2: Active Biometric Framing & Print-Sheet Workbench -->
  <section v-else class="flex flex-1 flex-col gap-3">
    <!-- Slim single-row workbench header -->
    <header class="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
      <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
        <h1 class="text-sm font-medium text-ink">
          {{ tool.name }}
        </h1>
        <span class="hidden text-border-strong sm:inline" aria-hidden="true">|</span>
        <p class="font-mono text-xs tabular-nums text-ink-secondary">
          {{ activePreset.shortLabel }} · {{ activeDims.widthPx }}×{{ activeDims.heightPx }} px ·
          300 DPI{{ mode === 'sheet' ? ` · ${sheetLayout.count}× on ${activeSheet.label}` : '' }}
        </p>
      </div>

      <div class="flex items-center gap-2">
        <SegmentedControl
          :model-value="mode"
          :options="modeOptions"
          label="Workspace view"
          compact
          @update:model-value="handleModeChange"
        />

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
      :active="exporting"
      status-label="Rendering 300 DPI passport output locally…"
      :cancellable="false"
      :warnings="guardrailWarnings"
      :override-accepted="guardrailAccepted"
      @override="guardrailAccepted = true"
    />

    <DiagnosticsBanner
      v-if="showDiagnostics && errorMessage"
      variant="error"
      :input="{
        toolId: 'passport',
        errorCode: 'PASSPORT_EXPORT_FAILED',
        message: errorMessage,
        fileMime: sourceFile?.type,
        fileSizeBytes: sourceFile?.size,
      }"
      @dismiss="showDiagnostics = false"
    />

    <!-- Stage + Collapsible Desktop Inspector / Mobile Sheet -->
    <div class="flex flex-1 flex-col gap-3 md:flex-row md:items-start">
      <PassportStageCanvas
        ref="stageRef"
        :source="workingSource"
        :dims="activeDims"
        :biometrics="activePreset.biometrics"
        :framing
        :lighting
        :mode
        :sheet-layout
        :show-overlay
        :show-crop-marks
        :comparing-original
        :effective-dpi="dpiStatus.effectiveDpi"
        :is-low-resolution="dpiStatus.isLowResolution"
        :scaled-for-mobile
        @update:framing="(next) => (framing = next)"
        @update:comparing-original="(val) => (comparingOriginal = val)"
      />

      <InspectorPanel
        title="Passport settings"
        collapsible
        :mobile-open="mobileInspectorOpen"
        @update:mobile-open="(open) => (mobileInspectorOpen = open)"
      >
        <PassportInspectorControls
          :preset-id
          :custom-spec
          :dims="activeDims"
          :framing
          :lighting
          :mode
          :portal-target-kb
          :sheet-id
          :sheet-format
          :show-overlay
          :show-crop-marks
          :include-gap
          :sheet-tile-count="sheetLayout.count"
          :disabled="exporting"
          @update:preset-id="handlePresetChange"
          @update:custom-spec="(spec) => (customSpec = spec)"
          @update:framing="(next) => (framing = next)"
          @update:lighting="(next) => (lighting = next)"
          @update:portal-target-kb="(kb) => (portalTargetKb = kb)"
          @update:sheet-id="(id) => (sheetId = id)"
          @update:sheet-format="(fmt) => (sheetFormat = fmt)"
          @update:show-overlay="(val) => (showOverlay = val)"
          @update:show-crop-marks="(val) => (showCropMarks = val)"
          @update:include-gap="(val) => (includeGap = val)"
          @rotate90="handleRotate90"
          @reset-framing="handleResetFraming"
          @reset-lighting="handleResetLighting"
        />
      </InspectorPanel>
    </div>

    <!-- Pinned Action / Export Bar -->
    <div
      class="sticky bottom-0 -mx-4 border-t border-border bg-surface/95 px-4 py-3 backdrop-blur-sm md:static md:mx-0 md:rounded-lg md:border md:bg-surface md:px-3.5 md:py-2.5"
    >
      <ActionExportBar
        :share-file="lastExportFile"
        clear-label="Wipe"
        :disabled="exporting"
        @clear="handleWipe"
      >
        <SuiteButton
          variant="primary"
          shortcut="⌘S"
          :disabled="
            exporting || blockedByGuardrail || (mode === 'sheet' && sheetLayout.count === 0)
          "
          @click="handleExport"
        >
          {{ exportButtonLabel }}
        </SuiteButton>
      </ActionExportBar>
    </div>

    <a ref="downloadAnchorRef" class="hidden" aria-hidden="true" tabindex="-1">Download</a>
    <SuiteToast :message="toastMessage" :tone="toastTone" @dismiss="toastMessage = ''" />
  </section>
</template>
