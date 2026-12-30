import { computed, onMounted, ref, shallowRef, type Ref } from 'vue';
import { BYTES_PER_MB, formatByteSize, type GuardrailPolicy } from '@tools/core';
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
  VideoEngineError,
  createVideoEngine,
  type VideoEngine,
  type VideoMetadata,
} from './video-engine.ts';
import {
  DEFAULT_CUSTOM_TARGET_MB,
  buildOutputFileName,
  clampTrimRange,
  computeBitratePlan,
  computeTargetDimensions,
  formatSavingsDelta,
  formatTimecode,
  type VideoResolutionPreset,
  type VideoSizePreset,
} from './video-math.ts';
import {
  WEBCODECS_UNSUPPORTED_NOTICE,
  detectWebCodecsCapabilities,
  type WebCodecsCapabilities,
} from './webcodecs-support.ts';

export interface VideoStageHandle {
  togglePlayback(): void;
  getCurrentPlayhead(): number;
  releaseMediaElement(): void;
}
export interface VideoExportSettings {
  readonly sizePreset: VideoSizePreset;
  readonly customTargetMb: string;
  readonly resolutionPreset: VideoResolutionPreset;
  readonly muteAudio: boolean;
  readonly loopTrimRange: boolean;
  readonly customBitrateKbpsText: string;
}
export interface VideoWorkbenchOptions {
  readonly detectCapabilities?: () => Promise<WebCodecsCapabilities>;
  readonly createEngine?: () => VideoEngine;
  readonly stageRef?: Ref<VideoStageHandle | null>;
}

export const VIDEO_SHORTCUTS: readonly ShortcutDisplayItem[] = [
  { keys: 'Space', label: 'Play / pause preview' },
  { keys: 'I', label: 'Set trim Start (In)' },
  { keys: 'O', label: 'Set trim End (Out)' },
  { keys: 'M', label: 'Toggle mute audio' },
  { keys: '⌘/Ctrl + S', label: 'Export MP4' },
  { keys: 'Esc', label: 'Cancel / close panel' },
  { keys: '?', label: 'Toggle shortcuts' },
];
export const VIDEO_PREVIEW_TOGGLE_OPTIONS: readonly SegmentedOption[] = [
  { value: 'source', label: 'Source' },
  { value: 'output', label: 'Output' },
];
export const VIDEO_GUARDRAIL_POLICY: GuardrailPolicy = {
  rules: [
    {
      code: 'VIDEO_SIZE',
      metric: 'totalBytes',
      mobileLimit: 100 * BYTES_PER_MB,
      desktopLimit: 500 * BYTES_PER_MB,
      formatMessage: (_limit, isMobile) =>
        `Large video file (> ${isMobile ? '100 MB' : '500 MB'}) may be slow or pressure memory on this device.`,
    },
    {
      code: 'VIDEO_DURATION',
      metric: 'durationSeconds',
      mobileLimit: 60,
      desktopLimit: 300,
      formatMessage: (_limit, isMobile) =>
        `Trimmed clip exceeds ${isMobile ? '60 seconds' : '5 minutes'}; local encoding may take a moment.`,
    },
  ],
};

const EMPTY_CAPABILITIES: WebCodecsCapabilities = {
  supported: false,
  videoDecodeSupported: false,
  videoEncodeSupported: false,
  audioEncodeSupported: false,
  preferredVideoCodec: null,
  preferredAudioCodec: null,
  unsupportedReason: null,
};

export function useVideoWorkbench(options: VideoWorkbenchOptions = {}) {
  const detectCapabilities = options.detectCapabilities ?? detectWebCodecsCapabilities;
  const stageRef = options.stageRef ?? ref<VideoStageHandle | null>(null);

  const capabilitiesChecked = ref(false);
  const capabilities = ref<WebCodecsCapabilities>(EMPTY_CAPABILITIES);
  const sourceFile = shallowRef<File | null>(null);
  const sourceUrl = ref('');
  const metadata = ref<VideoMetadata | null>(null);
  const trimStart = ref(0);
  const trimEnd = ref(0);
  const previewSource = ref<'source' | 'output'>('source');
  const exportedBytes = ref(0);
  const settings = shallowRef<VideoExportSettings>({
    sizePreset: 'discord',
    customTargetMb: String(DEFAULT_CUSTOM_TARGET_MB),
    resolutionPreset: 'original',
    muteAudio: false,
    loopTrimRange: true,
    customBitrateKbpsText: '',
  });

  const base = useWorkbenchBase({
    toolId: 'video',
    guardrailPolicy: VIDEO_GUARDRAIL_POLICY,
    defaultStatus: 'Inspecting video…',
    toastTone: 'success',
    intake: {
      multiple: false,
      canDropFiles: () =>
        capabilitiesChecked.value && capabilities.value.supported && !base.processing.value,
      onDropFiles: (files) => void handleFiles(files),
    },
  });

  const engine = base.session.manageWorker((options.createEngine ?? createVideoEngine)());

  const trimmedDuration = computed(() => Math.max(0, trimEnd.value - trimStart.value));
  const isTrimmed = computed(
    () =>
      metadata.value !== null &&
      (trimStart.value > 0.05 || metadata.value.duration - trimEnd.value > 0.05),
  );
  const outputDimensions = computed(() =>
    metadata.value
      ? computeTargetDimensions(
          metadata.value.width,
          metadata.value.height,
          settings.value.resolutionPreset,
        )
      : { width: 1280, height: 720, wasResized: false },
  );
  const effectiveMute = computed(
    () =>
      !metadata.value?.hasAudio ||
      !capabilities.value.audioEncodeSupported ||
      settings.value.muteAudio,
  );
  const bitratePlan = computed(() => {
    const s = settings.value;
    const targetNum = Number(s.customTargetMb);
    const kbps = s.customBitrateKbpsText.trim()
      ? Number(s.customBitrateKbpsText.trim())
      : Number.NaN;
    return computeBitratePlan({
      preset: s.sizePreset,
      durationSeconds: Math.max(0.1, trimmedDuration.value),
      width: outputDimensions.value.width,
      height: outputDimensions.value.height,
      hasAudio: metadata.value?.hasAudio ?? false,
      muteAudio: effectiveMute.value,
      customTargetMb:
        Number.isFinite(targetNum) && targetNum > 0 ? targetNum : DEFAULT_CUSTOM_TARGET_MB,
      customVideoBitrateKbps: Number.isFinite(kbps) && kbps > 0 ? kbps : null,
    });
  });

  const headerSummary = computed(() => {
    if (!metadata.value || !sourceFile.value) return '';
    const d = outputDimensions.value;
    const dimText = d.wasResized
      ? `${metadata.value.width}×${metadata.value.height} → ${d.width}×${d.height}`
      : `${d.width}×${d.height}`;
    const sizeText =
      exportedBytes.value > 0
        ? `${formatByteSize(sourceFile.value.size)} → ${formatByteSize(exportedBytes.value)} (${formatSavingsDelta(sourceFile.value.size, exportedBytes.value)})`
        : formatByteSize(sourceFile.value.size);
    return `${dimText} · ${formatTimecode(trimmedDuration.value)} · ${sizeText}`;
  });

  const savingsReadout = computed(() =>
    sourceFile.value && exportedBytes.value > 0
      ? `${formatByteSize(sourceFile.value.size)} → ${formatByteSize(exportedBytes.value)} · ${formatSavingsDelta(sourceFile.value.size, exportedBytes.value)}`
      : '',
  );

  const canExport = computed(
    () =>
      sourceFile.value !== null &&
      metadata.value !== null &&
      !base.processing.value &&
      capabilities.value.supported &&
      !base.guardrails.isBlocked.value,
  );

  function refreshGuardrails(): void {
    if (!sourceFile.value || !metadata.value) base.guardrails.reset();
    else {
      base.guardrails.evaluate({
        totalBytes: sourceFile.value.size,
        durationSeconds: trimmedDuration.value,
      });
    }
  }

  function clearExportedOutput(): void {
    if (previewSource.value === 'output') stageRef.value?.releaseMediaElement();
    exportedBytes.value = 0;
    previewSource.value = 'source';
    base.clearExport();
  }

  function patchSettings(patch: Partial<VideoExportSettings>): void {
    settings.value = { ...settings.value, ...patch };
    if (
      base.exportedUrl.value &&
      (patch.sizePreset !== undefined ||
        patch.customTargetMb !== undefined ||
        patch.resolutionPreset !== undefined ||
        patch.muteAudio !== undefined ||
        patch.customBitrateKbpsText !== undefined)
    ) {
      clearExportedOutput();
      base.session.markDirty();
    }
  }

  let activeOpSeq = 0;

  async function runVideoOp(
    opts: {
      readonly status: string;
      readonly progress?: number | null;
      readonly fallbackCode: 'INVALID_INPUT' | 'TRANSCODE_FAILED';
      readonly fallbackMsg: string;
      readonly cancelToast?: string;
      readonly onError?: () => void;
    },
    task: () => Promise<void>,
  ): Promise<void> {
    const seq = ++activeOpSeq;
    base.clearError();
    base.processing.value = true;
    base.processingProgress.value = opts.progress ?? null;
    base.statusLabel.value = opts.status;
    try {
      await task();
    } catch (err) {
      if (seq !== activeOpSeq) return;
      opts.onError?.();
      if (err instanceof VideoEngineError && err.code === 'CANCELLED') {
        if (opts.cancelToast) base.toast.show(opts.cancelToast, 'default');
        return;
      }
      base.setError(
        err instanceof Error ? err.message : opts.fallbackMsg,
        err instanceof VideoEngineError ? err.code : opts.fallbackCode,
        true,
      );
    } finally {
      if (seq === activeOpSeq) {
        base.processing.value = false;
        base.processingProgress.value = null;
      }
    }
  }

  async function handleFiles(files: File[]): Promise<void> {
    const picked = files[0];
    if (!picked || !capabilities.value.supported) return;
    engine.cancel();
    stageRef.value?.releaseMediaElement();
    clearExportedOutput();
    if (sourceUrl.value) base.session.urls.revoke(sourceUrl.value);
    sourceUrl.value = '';
    base.guardrails.reset();

    await runVideoOp(
      {
        status: 'Inspecting video…',
        fallbackCode: 'INVALID_INPUT',
        fallbackMsg: 'Could not open this video file locally.',
        onError: () => {
          sourceFile.value = null;
          metadata.value = null;
        },
      },
      async () => {
        const inspected = await engine.inspectVideo(picked);
        if (inspected.duration <= 0) {
          throw new VideoEngineError('INVALID_INPUT', 'Video duration could not be determined.');
        }
        sourceFile.value = picked;
        metadata.value = inspected;
        sourceUrl.value = base.session.urls.create(picked);
        const range = clampTrimRange(0, inspected.duration, inspected.duration);
        trimStart.value = range.start;
        trimEnd.value = range.end;
        settings.value = {
          ...settings.value,
          muteAudio: !inspected.hasAudio || !capabilities.value.audioEncodeSupported,
        };
        base.session.markDirty();
        refreshGuardrails();
      },
    );
  }

  function updateTrim(start: number, end: number): void {
    if (!metadata.value) return;
    const clamped = clampTrimRange(start, end, metadata.value.duration);
    trimStart.value = clamped.start;
    trimEnd.value = clamped.end;
    clearExportedOutput();
    refreshGuardrails();
  }

  async function handleExport(): Promise<void> {
    const file = sourceFile.value;
    const videoCodec = capabilities.value.preferredVideoCodec;
    if (!file || !metadata.value || !videoCodec || !canExport.value) return;
    clearExportedOutput();
    const startMs = Date.now();

    await runVideoOp(
      {
        status: 'Encoding MP4 locally…',
        progress: 0,
        fallbackCode: 'TRANSCODE_FAILED',
        fallbackMsg: 'Video encoding failed in this browser.',
        cancelToast: 'Export cancelled',
      },
      async () => {
        const { width, height } = outputDimensions.value;
        const plan = bitratePlan.value;
        const result = await engine.transcodeVideo({
          file,
          startSec: trimStart.value,
          endSec: trimEnd.value,
          width,
          height,
          videoBitrateBps: plan.videoBitrateBps,
          audioBitrateBps: plan.audioBitrateBps,
          muteAudio: effectiveMute.value,
          videoCodec,
          audioCodec: effectiveMute.value ? null : capabilities.value.preferredAudioCodec,
          onProgress: (pct) => {
            base.processingProgress.value = pct;
            const elapsed = (Date.now() - startMs) / 1000;
            base.statusLabel.value =
              pct >= 5 && pct < 100 && elapsed >= 1
                ? `Encoding MP4 locally… ~${Math.max(1, Math.round((elapsed * (100 - pct)) / pct))}s left`
                : 'Encoding MP4 locally…';
          },
        });
        base.setExport(result.blob, buildOutputFileName(file.name, { isTrimmed: isTrimmed.value }));
        exportedBytes.value = result.bytes.byteLength;
        previewSource.value = 'output';
        base.session.markClean();
        const droppedAudio = !effectiveMute.value && !result.audioIncluded;
        base.toast.show(
          droppedAudio
            ? `Exported ${formatByteSize(result.bytes.byteLength)} MP4 without audio — this browser could not encode the audio track.`
            : `Exported ${formatByteSize(result.bytes.byteLength)} MP4`,
          droppedAudio ? 'warning' : 'success',
        );
      },
    );
  }

  function handleCancel(): void {
    engine.cancel();
    base.processing.value = false;
    base.processingProgress.value = null;
  }

  function wipeSession(): void {
    activeOpSeq += 1;
    stageRef.value?.releaseMediaElement();
    clearExportedOutput();
    sourceUrl.value = '';
    sourceFile.value = null;
    metadata.value = null;
    trimStart.value = 0;
    trimEnd.value = 0;
    base.resetBase();
  }

  onMounted(async () => {
    capabilities.value = await detectCapabilities();
    capabilitiesChecked.value = true;
  });

  useKeyboardShortcuts(() => [
    base.shortcutsToggleDef(() => sourceFile.value !== null),
    escapeKeyShortcut(() => {
      if (base.processing.value) handleCancel();
      else if (base.showShortcuts.value) base.showShortcuts.value = false;
      else if (base.mobileInspectorOpen.value) base.mobileInspectorOpen.value = false;
    }, 'Cancel / close panel'),
    ...(sourceFile.value
      ? [
          {
            id: 'video-play-pause',
            keys: 'Space',
            label: 'Play / pause preview',
            match: (e: KeyboardEvent) =>
              e.code === 'Space' && !e.ctrlKey && !e.metaKey && !e.altKey,
            handler: () => stageRef.value?.togglePlayback(),
          },
          plainKeyShortcut('video-set-in', 'i', 'Set trim Start (In)', () => {
            const t = stageRef.value?.getCurrentPlayhead();
            if (t !== undefined) updateTrim(t, trimEnd.value);
          }),
          plainKeyShortcut('video-set-out', 'o', 'Set trim End (Out)', () => {
            const t = stageRef.value?.getCurrentPlayhead();
            if (t !== undefined) updateTrim(trimStart.value, t);
          }),
          ...(metadata.value?.hasAudio && capabilities.value.audioEncodeSupported
            ? [
                plainKeyShortcut('video-mute', 'm', 'Toggle mute audio', () =>
                  patchSettings({ muteAudio: !settings.value.muteAudio }),
                ),
              ]
            : []),
        ]
      : []),
    ...(canExport.value
      ? [cmdKeyShortcut('video-export', 's', 'Export MP4', () => void handleExport())]
      : []),
  ]);

  return {
    ...base,
    WEBCODECS_UNSUPPORTED_NOTICE,
    shortcutsList: VIDEO_SHORTCUTS,
    previewToggleOptions: VIDEO_PREVIEW_TOGGLE_OPTIONS,
    capabilitiesChecked,
    capabilities,
    sourceFile,
    sourceUrl,
    metadata,
    trimStart,
    trimEnd,
    settings,
    previewSource,
    outputDimensions,
    effectiveMute,
    bitratePlan,
    headerSummary,
    savingsReadout,
    canExport,
    patchSettings,
    handleFiles,
    updateTrimStart: (value: number) => updateTrim(value, trimEnd.value),
    updateTrimEnd: (value: number) => updateTrim(trimStart.value, value),
    handleExport,
    handleCancel,
    wipeSession,
    handlePreviewModeChange: (value: string) => {
      if (value === 'source' || value === 'output') previewSource.value = value;
    },
  };
}
