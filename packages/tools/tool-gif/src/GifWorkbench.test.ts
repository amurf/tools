import { cleanup, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { BYTES_PER_MB, evaluateGuardrails, type DeviceProfile } from '@suite/core';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import GifStage from './GifStage.vue';
import GifWorkbench from './GifWorkbench.vue';
import { GIF_GUARDRAIL_POLICY } from './useGifWorkbench.ts';

vi.mock('vue-router', () => ({
  onBeforeRouteLeave: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('GifWorkbench', () => {
  it('renders Stage 1 video intake and transitions to Stage 2 workbench with trim, GIF, Frame Grab, and Wipe cleanup', async () => {
    const user = userEvent.setup();
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const createSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-video-1');

    render(GifWorkbench, {
      props: {
        loadMetadata: async () => ({ duration: 6.0, width: 1280, height: 720 }),
      },
    });

    expect(screen.getByRole('heading', { level: 1, name: 'Video to GIF & Frames' })).toBeTruthy();
    expect(screen.getByText(/Drop a video clip here/i)).toBeTruthy();

    const fileInput = screen.getByLabelText('Choose video', { exact: true });
    const mockFile = new File([new Uint8Array([0, 0, 0, 24])], 'demo.mp4', { type: 'video/mp4' });
    await user.upload(fileInput, mockFile);

    // Stage 2 active workbench header + inspector
    expect(await screen.findByText(/1280×720/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Export GIF/i })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Animated GIF' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Frame Grab' })).toBeTruthy();

    // Source/output preview switcher is hidden until a result exists
    expect(screen.queryByRole('radiogroup', { name: 'Preview view' })).toBeNull();

    // Inspector SegmentedControl bars span full width (no compact inline-flex)
    for (const label of ['Target GIF width in pixels', 'GIF frame rate']) {
      const group = screen.getByRole('radiogroup', { name: label });
      expect(group.className).toContain('grid');
      expect(group.className).not.toContain('inline-flex');
    }

    // Shortcuts popover uses canonical ⌘/Ctrl + S notation
    await user.click(screen.getByRole('button', { name: /keyboard shortcuts/i }));
    expect(screen.getByText('⌘/Ctrl + S')).toBeTruthy();
    await user.keyboard('{Escape}');

    // Progressive disclosure: Advanced controls start collapsed
    const advancedToggle = screen.getByRole('button', { name: /Advanced/i });
    expect(advancedToggle.getAttribute('aria-expanded')).toBe('false');
    await user.click(advancedToggle);
    expect(advancedToggle.getAttribute('aria-expanded')).toBe('true');
    for (const label of ['GIF color palette size', 'GIF playback speed']) {
      const group = screen.getByRole('radiogroup', { name: label });
      expect(group.className).toContain('grid');
      expect(group.className).not.toContain('inline-flex');
    }
    expect(screen.getByRole('radio', { name: '128' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: '2×' })).toBeTruthy();

    // Switch to Frame Grab (Current frame) mode — trim & loop controls are hidden
    await user.click(screen.getByRole('radio', { name: 'Frame Grab' }));
    expect(screen.getByRole('button', { name: /Grab Frame \(\.png\)/i })).toBeTruthy();
    for (const label of ['Still frame capture mode', 'Still frame image format']) {
      const group = screen.getByRole('radiogroup', { name: label });
      expect(group.className).toContain('grid');
      expect(group.className).not.toContain('inline-flex');
    }
    expect(screen.queryByLabelText('Trim start')).toBeNull();
    expect(screen.queryByLabelText('Trim end')).toBeNull();
    expect(screen.queryByText(/Clip duration/i)).toBeNull();
    expect(screen.queryByRole('switch', { name: /Loop trimmed range/i })).toBeNull();

    // Switch to Multi-frame — trim & loop controls reappear and multi-frame bar spans full width
    await user.click(screen.getByRole('radio', { name: 'Multi-frame' }));
    expect(screen.getByRole('button', { name: /Extract \d+ Frames \(\.zip\)/i })).toBeTruthy();
    const multiGroup = screen.getByRole('radiogroup', {
      name: 'Number of still frames to extract',
    });
    expect(multiGroup.className).toContain('grid');
    expect(multiGroup.className).not.toContain('inline-flex');
    expect(screen.getByLabelText('Trim start')).toBeTruthy();
    expect(screen.getByLabelText('Trim end')).toBeTruthy();
    expect(screen.getByText(/Clip duration/i)).toBeTruthy();
    expect(screen.getByRole('switch', { name: /Loop trimmed range/i })).toBeTruthy();

    // Reset revokes ObjectURL and returns to Stage 1
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(revokeSpy).toHaveBeenCalledWith('blob:mock-video-1');
    expect(screen.getByText(/Drop a video clip here/i)).toBeTruthy();
  });

  it('surfaces soft guardrail warning on long clips and allows explicit Continue anyway override', async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-long-video');

    render(GifWorkbench, {
      props: {
        loadMetadata: async () => ({ duration: 30.0, width: 1920, height: 1080 }),
      },
    });

    const fileInput = screen.getByLabelText('Choose video', { exact: true });
    const mockFile = new File([new Uint8Array([0, 0, 0, 24])], 'long.mp4', { type: 'video/mp4' });
    await user.upload(fileInput, mockFile);

    expect(await screen.findByText(/Trimmed clip exceeds/i)).toBeTruthy();
    const overrideBtn = screen.getByRole('button', { name: /Continue anyway/i });
    await user.click(overrideBtn);
    expect(screen.queryByRole('button', { name: /Continue anyway/i })).toBeNull();
  });

  it('reports unsupported codecs cleanly without crashing and stays on Stage 1', async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-bad-video');

    render(GifWorkbench, {
      props: {
        loadMetadata: async () => {
          throw new Error('RAW_INTERNAL_CODEC_ERROR_secret.mov');
        },
      },
    });

    const fileInput = screen.getByLabelText('Choose video', { exact: true });
    const mockFile = new File([new Uint8Array([1, 2, 3])], 'hevc.mov', { type: 'video/quicktime' });
    await user.upload(fileInput, mockFile);

    expect(
      await screen.findByText(/Could not read this video file\. Your browser may not support/i),
    ).toBeTruthy();
    expect(screen.queryByText(/RAW_INTERNAL_CODEC_ERROR/i)).toBeNull();
    expect(screen.getByText(/Drop a video clip here/i)).toBeTruthy();
  });

  it('clamps trimEnd so it never rounds past video duration, broadens accept, and handles Stage 2 window drop', async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    let seq = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:gif-test-${++seq}`);

    const loadMetadata = vi
      .fn()
      .mockResolvedValueOnce({ duration: 2.36, width: 640, height: 360 })
      .mockResolvedValueOnce({ duration: 4.12, width: 800, height: 600 });

    render(GifWorkbench, { props: { loadMetadata } });

    const fileInput = screen.getByLabelText('Choose video', { exact: true });
    expect(fileInput.getAttribute('accept')).toBe('video/*,.mp4,.mov,.m4v,.webm,.mkv');

    const firstFile = new File([new Uint8Array([0, 0, 0, 24])], 'clip1.mp4', { type: 'video/mp4' });
    await user.upload(fileInput, firstFile);

    await screen.findByText(/640×360 · 2\.36s/);
    const trimEndSlider = screen.getByLabelText<HTMLInputElement>('Trim end', { exact: true });
    expect(Number(trimEndSlider.value)).toBeLessThanOrEqual(2.36);

    // Dropping a replacement video on window in Stage 2 prevents default navigation and loads it
    const replacement = new File([new Uint8Array([1, 2, 3, 4])], 'clip2.mkv', {
      type: 'video/x-matroska',
    });
    const dragOverEvent = new Event('dragover', { cancelable: true });
    window.dispatchEvent(dragOverEvent);
    expect(dragOverEvent.defaultPrevented).toBe(true);

    const dropEvent = new Event('drop', { cancelable: true });
    Object.defineProperty(dropEvent, 'dataTransfer', {
      value: { files: [replacement] },
    });
    window.dispatchEvent(dropEvent);
    expect(dropEvent.defaultPrevented).toBe(true);

    await waitFor(() => {
      expect(screen.getByText(/800×600 · 4\.12s/)).toBeTruthy();
    });
    expect(loadMetadata).toHaveBeenCalledTimes(2);
  });

  it('keeps <video> mounted with hidden class when switching to result preview tab', async () => {
    const user = userEvent.setup();
    const mountedSpy = vi.fn();

    render(GifStage, {
      props: {
        videoUrl: 'blob:video-stage',
        duration: 5,
        currentTime: 2.5,
        isPlaying: false,
        mode: 'gif',
        trimStart: 0,
        trimEnd: 5,
        loopPreview: true,
        gifOutput: {
          url: 'blob:gif-result',
          filename: 'demo.gif',
          bytes: 12345,
          width: 320,
          height: 180,
          frameCount: 25,
          stale: false,
        },
        onVideoMounted: mountedSpy,
      },
    });

    const video = screen.getByLabelText('Source video preview');
    expect(video.closest('.hidden')).toBeNull();
    mountedSpy.mockClear();

    await user.click(screen.getByRole('radio', { name: 'Encoded GIF' }));
    expect(screen.getByRole('img', { name: 'Encoded animated GIF preview' })).toBeTruthy();
    // Video stays mounted in DOM (hidden via CSS class) and never emits null
    expect(screen.getByLabelText('Source video preview')).toBe(video);
    expect(video.closest('.hidden')).not.toBeNull();
    expect(mountedSpy).not.toHaveBeenCalledWith(null);
  });

  it('omits noisy toasts when Set In or Set Out is clicked', async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-trim-toast');

    render(GifWorkbench, {
      props: {
        loadMetadata: async () => ({ duration: 8.0, width: 1280, height: 720 }),
      },
    });

    const fileInput = screen.getByLabelText('Choose video', { exact: true });
    await user.upload(
      fileInput,
      new File([new Uint8Array([0, 0, 0, 24])], 'clip.mp4', { type: 'video/mp4' }),
    );
    await screen.findByText(/1280×720/);

    await user.click(screen.getByRole('button', { name: /Set In/i }));
    await user.click(screen.getByRole('button', { name: /Set Out/i }));

    expect(screen.queryByText(/Trim start set/i)).toBeNull();
    expect(screen.queryByText(/Trim end set/i)).toBeNull();
  });

  it('renders 4-column desktop multi-frame grid with hover-reveal mobile-safe Save buttons and hides switcher when no result exists', async () => {
    const user = userEvent.setup();
    const downloadSpy = vi.fn();

    const emptyView = render(GifStage, {
      props: {
        videoUrl: 'blob:video-empty',
        duration: 5,
        currentTime: 0,
        isPlaying: false,
        mode: 'gif',
        frameScope: 'single',
        trimStart: 0,
        trimEnd: 5,
        loopPreview: true,
      },
    });

    expect(screen.queryByRole('radiogroup', { name: 'Preview view' })).toBeNull();
    // SuiteSlider uses min-h-11 mobile target
    expect(screen.getByLabelText('Playhead').className).toContain('min-h-11');
    expect(screen.getByLabelText('Trim start').className).toContain('min-h-11');
    expect(screen.getByLabelText('Trim end').className).toContain('min-h-11');
    emptyView.unmount();

    render(GifStage, {
      props: {
        videoUrl: 'blob:video-multi',
        duration: 5,
        currentTime: 1,
        isPlaying: false,
        mode: 'frame',
        frameScope: 'multi',
        trimStart: 0,
        trimEnd: 5,
        loopPreview: true,
        stillOutputs: [
          {
            url: 'blob:f1',
            filename: 'f1.png',
            bytes: 1024,
            width: 320,
            height: 180,
            timestampSeconds: 0,
            mime: 'image/png',
          },
          {
            url: 'blob:f2',
            filename: 'f2.png',
            bytes: 2048,
            width: 320,
            height: 180,
            timestampSeconds: 2.5,
            mime: 'image/png',
          },
        ],
        onDownloadStill: downloadSpy,
      },
    });

    await user.click(screen.getByRole('radio', { name: 'Captured (2)' }));
    const list = screen.getByRole('list');
    expect(list.className).toContain('lg:grid-cols-4');

    const saveButtons = screen.getAllByRole('button', { name: 'Save' });
    expect(saveButtons).toHaveLength(2);
    const firstSave = saveButtons[0];
    expect(firstSave).toBeTruthy();
    expect(firstSave?.className).toContain('min-h-11');
    expect(firstSave?.className).toContain('md:opacity-0');
    expect(firstSave?.className).toContain('md:group-hover:opacity-100');
    expect(firstSave?.className).toContain('md:group-focus-within:opacity-100');

    if (firstSave) {
      await user.click(firstSave);
    }
    expect(downloadSpy).toHaveBeenCalledTimes(1);
  });
});

describe('GIF_GUARDRAIL_POLICY', () => {
  const mobileIos: DeviceProfile = { isMobile: true, isIosSafari: true };
  const desktop: DeviceProfile = { isMobile: false, isIosSafari: false };

  it('verifies mobile/desktop video size, clip duration, and frame count thresholds, messages, and fatal flags', () => {
    const mobileAtLimit = evaluateGuardrails(GIF_GUARDRAIL_POLICY, {
      device: mobileIos,
      totalBytes: 50 * BYTES_PER_MB,
      clipDurationSeconds: 10,
      frameCount: 120,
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

    const mobileOver = evaluateGuardrails(GIF_GUARDRAIL_POLICY, {
      device: mobileIos,
      totalBytes: 50 * BYTES_PER_MB + 1,
      clipDurationSeconds: 10.1,
      frameCount: 121,
    });
    expect(mobileOver.softWarnings).toEqual([
      {
        code: 'GIF_VIDEO_SIZE',
        message: 'Large video file (> 50 MB) may pressure browser memory on this device.',
      },
      {
        code: 'GIF_CLIP_DURATION',
        message:
          'Trimmed clip exceeds 10s; shorter clips produce much smaller GIFs and encode faster.',
      },
      {
        code: 'GIF_FRAME_COUNT',
        message:
          'Clip exceeds 120 frames; lower FPS or trim shorter to keep GIF size and RAM safe.',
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

    const desktopAtLimit = evaluateGuardrails(GIF_GUARDRAIL_POLICY, {
      device: desktop,
      totalBytes: 200 * BYTES_PER_MB,
      clipDurationSeconds: 20,
      frameCount: 250,
    });
    expect(desktopAtLimit.hasSoftWarning).toBe(false);

    const desktopOver = evaluateGuardrails(GIF_GUARDRAIL_POLICY, {
      device: desktop,
      totalBytes: 200 * BYTES_PER_MB + 1,
      clipDurationSeconds: 20.1,
      frameCount: 251,
    });
    expect(desktopOver.softWarnings).toEqual([
      {
        code: 'GIF_VIDEO_SIZE',
        message: 'Large video file (> 200 MB) may pressure browser memory on this device.',
      },
      {
        code: 'GIF_CLIP_DURATION',
        message:
          'Trimmed clip exceeds 20s; shorter clips produce much smaller GIFs and encode faster.',
      },
      {
        code: 'GIF_FRAME_COUNT',
        message:
          'Clip exceeds 250 frames; lower FPS or trim shorter to keep GIF size and RAM safe.',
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
