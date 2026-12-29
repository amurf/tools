import { BYTES_PER_MB, evaluateGuardrails, type DeviceProfile } from '@suite/core';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/vue';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import type {
  VideoEngine,
  VideoMetadata,
  VideoTranscodeOptions,
  VideoTranscodeResult,
} from './video-engine.ts';
import { VideoEngineError } from './video-engine.ts';
import { WEBCODECS_UNSUPPORTED_NOTICE, type WebCodecsCapabilities } from './webcodecs-support.ts';
import VideoWorkbench from './VideoWorkbench.vue';
import { VIDEO_GUARDRAIL_POLICY } from './useVideoWorkbench.ts';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function renderWorkbench(
  props: {
    detectCapabilities?: () => Promise<WebCodecsCapabilities>;
    createEngine?: () => VideoEngine;
  } = {},
) {
  return render(VideoWorkbench, { props });
}

function makeSupportedCaps(overrides: Partial<WebCodecsCapabilities> = {}): WebCodecsCapabilities {
  return {
    supported: true,
    videoDecodeSupported: true,
    videoEncodeSupported: true,
    audioEncodeSupported: true,
    preferredVideoCodec: 'avc',
    preferredAudioCodec: 'aac',
    unsupportedReason: null,
    ...overrides,
  };
}

function makeSampleMetadata(overrides: Partial<VideoMetadata> = {}): VideoMetadata {
  return {
    duration: 20,
    width: 1920,
    height: 1080,
    videoCodec: 'avc',
    hasAudio: true,
    audioCodec: 'aac',
    containerFormat: 'mp4',
    metadataTagCount: 2,
    ...overrides,
  };
}

describe('VideoWorkbench', () => {
  it('shows calm unsupported-browser notice when WebCodecs is unavailable', async () => {
    await renderWorkbench({
      detectCapabilities: async () => ({
        supported: false,
        videoDecodeSupported: false,
        videoEncodeSupported: false,
        audioEncodeSupported: false,
        preferredVideoCodec: null,
        preferredAudioCodec: null,
        unsupportedReason: WEBCODECS_UNSUPPORTED_NOTICE,
      }),
    });

    await waitFor(() => {
      expect(screen.getByText(WEBCODECS_UNSUPPORTED_NOTICE)).toBeTruthy();
    });
    expect(screen.queryByLabelText('Choose video')).toBeNull();
  });

  it('gracefully falls back to muted video-only export when AudioEncoder is unavailable', async () => {
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-source');
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const transcodeSpy = vi.fn(
      async (_opts: VideoTranscodeOptions): Promise<VideoTranscodeResult> => ({
        blob: new Blob([new Uint8Array(250)], { type: 'video/mp4' }),
        bytes: new Uint8Array(250),
        mime: 'video/mp4',
        width: 1280,
        height: 720,
        duration: 20,
        audioIncluded: false,
      }),
    );

    const mockEngine: VideoEngine = {
      inspectVideo: vi.fn(async () => makeSampleMetadata()),
      transcodeVideo: transcodeSpy,
      cancel: vi.fn(),
      dispose: vi.fn(),
    };

    const view = await renderWorkbench({
      detectCapabilities: async () =>
        makeSupportedCaps({
          audioEncodeSupported: false,
          preferredAudioCodec: null,
        }),
      createEngine: () => mockEngine,
    });

    const input = await screen.findByLabelText('Choose video');
    const sampleFile = new File([new Uint8Array(1000)], 'phone-clip.mp4', { type: 'video/mp4' });
    await fireEvent.update(input, '');
    Object.defineProperty(input, 'files', { value: [sampleFile], configurable: true });
    await fireEvent.change(input);

    await waitFor(() => {
      expect(screen.getByText(/Audio encoding is unavailable in this browser/i)).toBeTruthy();
    });

    const exportBtn = screen.getByRole('button', { name: /Export MP4/i });
    await fireEvent.click(exportBtn);

    await waitFor(() => {
      expect(transcodeSpy).toHaveBeenCalledTimes(1);
    });
    expect(transcodeSpy.mock.calls[0]?.[0].muteAudio).toBe(true);
    expect(transcodeSpy.mock.calls[0]?.[0].audioCodec).toBeNull();

    view.unmount();
    expect(createObjectURL).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalled();
    expect(mockEngine.dispose).toHaveBeenCalledTimes(1);
  });

  it('trims, compresses, shows savings delta, and revokes ObjectURLs + terminates worker on Wipe', async () => {
    let urlSeq = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:video-${++urlSeq}`);
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    const transcodeSpy = vi.fn(
      async (opts: VideoTranscodeOptions): Promise<VideoTranscodeResult> => {
        opts.onProgress?.(50);
        opts.onProgress?.(100);
        return {
          blob: new Blob([new Uint8Array(250)], { type: 'video/mp4' }),
          bytes: new Uint8Array(250),
          mime: 'video/mp4',
          width: opts.width,
          height: opts.height,
          duration: opts.endSec - opts.startSec,
          audioIncluded: !opts.muteAudio,
        };
      },
    );

    const mockEngine: VideoEngine = {
      inspectVideo: vi.fn(async () => makeSampleMetadata()),
      transcodeVideo: transcodeSpy,
      cancel: vi.fn(),
      dispose: vi.fn(),
    };

    await renderWorkbench({
      detectCapabilities: async () => makeSupportedCaps(),
      createEngine: () => mockEngine,
    });

    const input = await screen.findByLabelText('Choose video');
    const sampleFile = new File([new Uint8Array(1000)], 'demo.mp4', { type: 'video/mp4' });
    Object.defineProperty(input, 'files', { value: [sampleFile], configurable: true });
    await fireEvent.change(input);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Export MP4/i })).toBeTruthy();
    });

    // Adjust trim start/end, select 720p resolution, and choose 8 MB Discord/Chat preset
    await fireEvent.update(screen.getByLabelText('Trim start'), '2');
    await fireEvent.update(screen.getByLabelText('Trim end'), '12');
    await fireEvent.click(screen.getByRole('radio', { name: '720p' }));
    await fireEvent.click(screen.getByRole('radio', { name: '8 MB' }));

    // Export MP4
    await fireEvent.click(screen.getByRole('button', { name: /Export MP4/i }));

    await waitFor(() => {
      expect(screen.getByText('1000 B → 250 B · -75.0%')).toBeTruthy();
    });
    expect(transcodeSpy).toHaveBeenCalledTimes(1);
    const call = transcodeSpy.mock.calls[0]?.[0];
    expect(call?.startSec).toBe(2);
    expect(call?.endSec).toBe(12);
    expect(call?.width).toBe(1280);
    expect(call?.height).toBe(720);

    // 1-click Wipe / Reset revokes both source and exported ObjectURLs
    await fireEvent.click(screen.getByRole('button', { name: 'Reset' }));

    await waitFor(() => {
      expect(screen.getByLabelText('Choose video')).toBeTruthy();
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:video-1');
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:video-2');
    });
    expect(mockEngine.cancel).toHaveBeenCalled();
  });

  it('cancels active transcode and terminates worker immediately when Cancel is clicked', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:cancel-source');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    let rejectPending: ((err: unknown) => void) | null = null;
    const cancelSpy = vi.fn(() => {
      rejectPending?.(new VideoEngineError('CANCELLED', 'Cancelled'));
    });

    const mockEngine: VideoEngine = {
      inspectVideo: vi.fn(async () => makeSampleMetadata()),
      transcodeVideo: vi.fn(
        () =>
          new Promise<VideoTranscodeResult>((_resolve, reject) => {
            rejectPending = reject;
          }),
      ),
      cancel: cancelSpy,
      dispose: vi.fn(),
    };

    await renderWorkbench({
      detectCapabilities: async () => makeSupportedCaps(),
      createEngine: () => mockEngine,
    });

    const input = await screen.findByLabelText('Choose video');
    const sampleFile = new File([new Uint8Array(1000)], 'long.mp4', { type: 'video/mp4' });
    Object.defineProperty(input, 'files', { value: [sampleFile], configurable: true });
    await fireEvent.change(input);

    const exportBtn = await screen.findByRole('button', { name: /Export MP4/i });
    cancelSpy.mockClear();
    await fireEvent.click(exportBtn);

    const cancelBtn = await screen.findByRole('button', { name: 'Cancel' });
    await fireEvent.click(cancelBtn);

    expect(cancelSpy).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    });
  });

  it('broadens accept, displays real error message visibly in alert, warns if audio was dropped, keeps exported URL alive past 150ms, and guards window drag/drop', async () => {
    let urlSeq = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:video-audit-${++urlSeq}`);
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    let resolveCaps!: (caps: WebCodecsCapabilities) => void;
    const capsPromise = new Promise<WebCodecsCapabilities>((resolve) => {
      resolveCaps = resolve;
    });

    const inspectSpy = vi
      .fn()
      .mockRejectedValueOnce(
        new VideoEngineError('INVALID_INPUT', 'No video track found in this file.'),
      )
      .mockResolvedValueOnce(makeSampleMetadata())
      .mockResolvedValueOnce(makeSampleMetadata({ width: 1280, height: 720 }));

    const transcodeSpy = vi.fn(
      async (opts: VideoTranscodeOptions): Promise<VideoTranscodeResult> => ({
        blob: new Blob([new Uint8Array(200)], { type: 'video/mp4' }),
        bytes: new Uint8Array(200),
        mime: 'video/mp4',
        width: opts.width,
        height: opts.height,
        duration: opts.endSec - opts.startSec,
        audioIncluded: false,
      }),
    );

    const mockEngine: VideoEngine = {
      inspectVideo: inspectSpy,
      transcodeVideo: transcodeSpy,
      cancel: vi.fn(),
      dispose: vi.fn(),
    };

    await renderWorkbench({
      detectCapabilities: () => capsPromise,
      createEngine: () => mockEngine,
    });

    // Drop during capability check is prevented so tab never navigates to file:///
    const earlyDragOver = new Event('dragover', { cancelable: true });
    window.dispatchEvent(earlyDragOver);
    expect(earlyDragOver.defaultPrevented).toBe(true);

    resolveCaps(makeSupportedCaps());

    const input = await screen.findByLabelText<HTMLInputElement>('Choose video');
    expect(input.getAttribute('accept')).toBe('video/*,.mp4,.mov,.m4v,.webm,.mkv');
    await waitFor(() => {
      expect(input.disabled).toBe(false);
    });

    // Stage 1 displays uppercase format list
    expect(screen.getByText('MP4 · MOV · M4V · WEBM · MKV')).toBeTruthy();

    // Inspect failure surfaces error message visibly in a single DiagnosticsBanner alert (no duplicate red alert box)
    const badFile = new File([new Uint8Array(10)], 'audio-only.mp4', { type: 'video/mp4' });
    Object.defineProperty(input, 'files', { value: [badFile], configurable: true });
    await fireEvent.change(input);

    await waitFor(() => {
      const alerts = screen.getAllByRole('alert');
      expect(alerts).toHaveLength(1);
      expect(alerts[0]?.textContent).toContain('No video track found in this file.');
    });

    // Load a valid video and export when audio track is dropped despite not being muted
    const goodFile = new File([new Uint8Array(1000)], 'clip.mkv', { type: 'video/x-matroska' });
    Object.defineProperty(input, 'files', { value: [goodFile], configurable: true });
    await fireEvent.change(input);

    const exportBtn = await screen.findByRole('button', { name: /Export MP4/i });
    vi.useFakeTimers();
    try {
      await fireEvent.click(exportBtn);
      await vi.advanceTimersByTimeAsync(220);
      expect(screen.getByText(/without audio/i)).toBeTruthy();
      // Exported URL must NOT be revoked after 220ms!
      expect(revokeObjectURL).not.toHaveBeenCalledWith('blob:video-audit-2');
    } finally {
      vi.useRealTimers();
    }

    // Stage 2 window drop loads replacement video without navigating
    const replacement = new File([new Uint8Array(500)], 'second.mp4', { type: 'video/mp4' });
    const dropEvent = new Event('drop', { cancelable: true });
    Object.defineProperty(dropEvent, 'dataTransfer', {
      value: { files: [replacement] },
    });
    window.dispatchEvent(dropEvent);
    expect(dropEvent.defaultPrevented).toBe(true);

    await waitFor(() => {
      expect(screen.getByText(/1280×720 · 0:20\.0/)).toBeTruthy();
    });
    // Old exported URL was cleanly revoked on replacement
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:video-audit-2');
  });

  it('supports collapsible desktop inspector, clean container copy without backticks, custom playhead scrub without native controls, and single DiagnosticsBanner on transcode failure', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:video-ui-1');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    const mockEngine: VideoEngine = {
      inspectVideo: vi.fn(async () => makeSampleMetadata({ duration: 15 })),
      transcodeVideo: vi.fn(async () => {
        throw new VideoEngineError('TRANSCODE_FAILED', 'Unable to encode this video track.');
      }),
      cancel: vi.fn(),
      dispose: vi.fn(),
    };

    await renderWorkbench({
      detectCapabilities: async () => makeSupportedCaps(),
      createEngine: () => mockEngine,
    });

    const input = await screen.findByLabelText('Choose video');
    const sampleFile = new File([new Uint8Array(1000)], 'clip.mp4', { type: 'video/mp4' });
    Object.defineProperty(input, 'files', { value: [sampleFile], configurable: true });
    await fireEvent.change(input);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Export MP4/i })).toBeTruthy();
    });

    // Video preview omits native browser controls and exposes custom Playhead scrub slider
    const videoEl = screen.getByLabelText('Source video preview');
    expect(videoEl.tagName).toBe('VIDEO');
    expect(videoEl.hasAttribute('controls')).toBe(false);

    const playheadSlider = screen.getByLabelText<HTMLInputElement>('Playhead');
    await fireEvent.update(playheadSlider, '4.5');
    await fireEvent.click(screen.getByRole('button', { name: /Set In/i }));
    expect(screen.getByLabelText<HTMLInputElement>('Trim start').value).toBe('4.5');

    // Stage 2 uses WorkbenchHeader (no literal '|' divider)
    expect(screen.queryByText('|')).toBeNull();

    // Desktop InspectorPanel collapses and expands cleanly
    const collapseBtn = screen.getByRole('button', { name: 'Collapse Export settings' });
    await fireEvent.click(collapseBtn);
    const expandBtn = screen.getByRole('button', { name: 'Expand Export settings' });
    await fireEvent.click(expandBtn);

    // InspectorDisclosure reveals container copy without literal Markdown backticks
    const advancedBtn = screen.getByRole('button', { name: /Advanced/i });
    expect(advancedBtn.getAttribute('aria-expanded')).toBe('false');
    await fireEvent.click(advancedBtn);
    expect(advancedBtn.getAttribute('aria-expanded')).toBe('true');
    const containerNote = screen.getByText(/strips GPS coordinates/i);
    expect(containerNote.textContent).not.toContain('`');

    // Transcode failure renders a single DiagnosticsBanner alert without a duplicate standalone alert box
    await fireEvent.click(screen.getByRole('button', { name: /Export MP4/i }));
    await waitFor(() => {
      const alerts = screen.getAllByRole('alert');
      expect(alerts).toHaveLength(1);
      expect(alerts[0]?.textContent).toContain('Unable to encode this video track.');
    });

    // Dismissing DiagnosticsBanner clears the error completely
    await fireEvent.click(screen.getByRole('button', { name: 'Close diagnostics' }));
    expect(screen.queryAllByRole('alert')).toHaveLength(0);
  });
});

describe('VIDEO_GUARDRAIL_POLICY', () => {
  const mobileIos: DeviceProfile = { isMobile: true, isIosSafari: true };
  const desktop: DeviceProfile = { isMobile: false, isIosSafari: false };

  it('verifies mobile/desktop video size and duration thresholds, messages, and fatal flags', () => {
    const mobileAtLimit = evaluateGuardrails(VIDEO_GUARDRAIL_POLICY, {
      device: mobileIos,
      totalBytes: 100 * BYTES_PER_MB,
      durationSeconds: 60,
      imageWidth: 5000,
      imageHeight: 4000,
    });
    expect(mobileAtLimit.hasSoftWarning).toBe(false);
    expect(mobileAtLimit.fatalFlags).toEqual({
      exceedsIosCanvasLimit: false,
      shouldClampCanvasEdge: false,
      clampMaxEdgePx: null,
      useArmoredTextBlock: false,
      exceedsLosslessBypassLimit: false,
    });
    expect(mobileAtLimit.canProceedWithOverride).toBe(true);

    const mobileOver = evaluateGuardrails(VIDEO_GUARDRAIL_POLICY, {
      device: mobileIos,
      totalBytes: 100 * BYTES_PER_MB + 1,
      durationSeconds: 60.1,
    });
    expect(mobileOver.softWarnings).toEqual([
      {
        code: 'VIDEO_SIZE',
        message: 'Large video file (> 100 MB) may be slow or pressure memory on this device.',
      },
      {
        code: 'VIDEO_DURATION',
        message: 'Trimmed clip exceeds 60 seconds; local encoding may take a moment.',
      },
    ]);
    expect(mobileOver.fatalFlags).toEqual({
      exceedsIosCanvasLimit: false,
      shouldClampCanvasEdge: false,
      clampMaxEdgePx: null,
      useArmoredTextBlock: false,
      exceedsLosslessBypassLimit: false,
    });
    expect(mobileOver.canProceedWithOverride).toBe(true);

    const desktopAtLimit = evaluateGuardrails(VIDEO_GUARDRAIL_POLICY, {
      device: desktop,
      totalBytes: 500 * BYTES_PER_MB,
      durationSeconds: 300,
    });
    expect(desktopAtLimit.hasSoftWarning).toBe(false);

    const desktopOver = evaluateGuardrails(VIDEO_GUARDRAIL_POLICY, {
      device: desktop,
      totalBytes: 500 * BYTES_PER_MB + 1,
      durationSeconds: 300.1,
    });
    expect(desktopOver.softWarnings).toEqual([
      {
        code: 'VIDEO_SIZE',
        message: 'Large video file (> 500 MB) may be slow or pressure memory on this device.',
      },
      {
        code: 'VIDEO_DURATION',
        message: 'Trimmed clip exceeds 5 minutes; local encoding may take a moment.',
      },
    ]);
    expect(desktopOver.fatalFlags).toEqual({
      exceedsIosCanvasLimit: false,
      shouldClampCanvasEdge: false,
      clampMaxEdgePx: null,
      useArmoredTextBlock: false,
      exceedsLosslessBypassLimit: false,
    });
    expect(desktopOver.canProceedWithOverride).toBe(true);
  });
});
