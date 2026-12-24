import { cleanup, render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import GifWorkbench from './GifWorkbench.vue';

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

    // Progressive disclosure: Advanced controls start collapsed
    const advancedToggle = screen.getByRole('button', { name: /Advanced/i });
    expect(advancedToggle.getAttribute('aria-expanded')).toBe('false');
    await user.click(advancedToggle);
    expect(advancedToggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('radio', { name: '128' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: '2×' })).toBeTruthy();

    // Switch to Frame Grab mode
    await user.click(screen.getByRole('radio', { name: 'Frame Grab' }));
    expect(screen.getByRole('button', { name: /Grab Frame \(\.png\)/i })).toBeTruthy();
    await user.click(screen.getByRole('radio', { name: 'Multi-frame' }));
    expect(screen.getByRole('button', { name: /Extract \d+ Frames \(\.zip\)/i })).toBeTruthy();

    // Wipe revokes ObjectURL and returns to Stage 1
    await user.click(screen.getByRole('button', { name: 'Wipe' }));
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
});
