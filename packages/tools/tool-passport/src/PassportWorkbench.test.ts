import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import * as SuiteCore from '@suite/core';
import PassportWorkbench from './PassportWorkbench.vue';
import { PASSPORT_GUARDRAIL_POLICY } from './usePassportWorkbench.ts';

const { detectDeviceProfileMock } = vi.hoisted(() => ({
  detectDeviceProfileMock: vi.fn<() => SuiteCore.DeviceProfile>(),
}));

vi.mock('vue-router', () => ({
  onBeforeRouteLeave: vi.fn(),
}));

vi.mock('@suite/core', async (importOriginal) => {
  const actual = await importOriginal<typeof SuiteCore>();
  return {
    ...actual,
    detectDeviceProfile: () =>
      detectDeviceProfileMock.getMockImplementation()
        ? detectDeviceProfileMock()
        : actual.detectDeviceProfile(),
    loadHtmlImage: vi.fn(async () => {
      const img = document.createElement('img');
      Object.defineProperty(img, 'naturalWidth', { value: 1200 });
      Object.defineProperty(img, 'naturalHeight', { value: 1600 });
      Object.defineProperty(img, 'width', { value: 1200 });
      Object.defineProperty(img, 'height', { value: 1600 });
      return img;
    }),
  };
});

const origGetContext = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'getContext');
const origToBlob = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'toBlob');

afterEach(() => {
  cleanup();
  detectDeviceProfileMock.mockReset();
  if (origGetContext) {
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', origGetContext);
  }
  if (origToBlob) {
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', origToBlob);
  }
  vi.restoreAllMocks();
});

function stubCanvas2d() {
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value() {
      return {
        save: vi.fn(),
        restore: vi.fn(),
        translate: vi.fn(),
        rotate: vi.fn(),
        scale: vi.fn(),
        drawImage: vi.fn(),
        clearRect: vi.fn(),
        fillRect: vi.fn(),
        beginPath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        arc: vi.fn(),
        ellipse: vi.fn(),
        stroke: vi.fn(),
        fill: vi.fn(),
        setLineDash: vi.fn(),
        fillText: vi.fn(),
        measureText: () => ({ width: 40 }),
        closePath: vi.fn(),
        rect: vi.fn(),
        clip: vi.fn(),
        strokeRect: vi.fn(),
        getImageData: (_x: number, _y: number, w: number, h: number) => ({
          data: new Uint8ClampedArray(w * h * 4).fill(200),
        }),
        putImageData: vi.fn(),
        createRadialGradient: () => ({ addColorStop: vi.fn() }),
      };
    },
  });
  Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
    configurable: true,
    value(cb: (b: Blob | null) => void, mime = 'image/jpeg') {
      queueMicrotask(() =>
        cb(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: mime })),
      );
    },
  });
}

describe('PassportWorkbench', () => {
  it('renders Stage 1 intake, loads portrait into Stage 2, switches country/sheet presets, and wipes cleanly', async () => {
    stubCanvas2d();
    const user = userEvent.setup();
    const createUrlSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockImplementation(() => 'blob:passport-test-1');
    const revokeUrlSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    render(PassportWorkbench);

    // Stage 1: idle intake + plain-wall tip
    expect(
      screen.getByRole('heading', { level: 1, name: 'Passport & ID Photo Sheet Maker' }),
    ).toBeTruthy();
    expect(screen.getByText(/plain light wall in even light/i)).toBeTruthy();

    // Upload a synthetic portrait file
    const fileInput = screen.getByLabelText('Choose photo');
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], 'portrait.jpg', {
      type: 'image/jpeg',
    });
    await fireEvent.change(fileInput, { target: { files: [file] } });

    // Stage 2: active US 2x2 in preset by default (via WorkbenchHeader without literal `|` divider)
    await waitFor(() => {
      expect(screen.getByText(/US 2×2 in · 600×600 px · 300 DPI/)).toBeTruthy();
    });
    expect(screen.queryByText('|')).toBeNull();
    expect(createUrlSpy).toHaveBeenCalled();
    // Temporary ObjectURL from image load is revoked immediately after decoding
    expect(revokeUrlSpy).toHaveBeenCalledWith('blob:passport-test-1');

    // Inspector SegmentedControl spans 100% width (not compact)
    const portalGroup = screen.getByRole('radiogroup', { name: 'Portal file size limit' });
    expect(portalGroup.className).toContain('w-full');

    // White photo canvas uses semantic bg-paper token
    const canvas = screen.getByRole('img', { name: /passport photo framing canvas/i });
    expect(canvas.className).toContain('bg-paper');

    // Switch country preset to UK / EU / Schengen (35x45 mm -> 413x531 px)
    const presetSelect = screen.getByLabelText('Country / document');
    await user.selectOptions(presetSelect, 'eu-schengen');
    expect(screen.getByText(/UK\/EU 35×45 mm · 413×531 px · 300 DPI/)).toBeTruthy();

    // Switch to Print Sheet mode and verify 8x layout on 10x15 cm
    await user.click(screen.getByRole('radio', { name: 'Print Sheet' }));
    expect(screen.getByRole('radiogroup', { name: 'Print sheet paper size' }).className).toContain(
      'w-full',
    );
    expect(
      screen.getByRole('radiogroup', { name: 'Print sheet export format' }).className,
    ).toContain('w-full');
    await user.click(screen.getByRole('radio', { name: '10×15' }));
    expect(screen.getByText(/8× photos on 10×15 cm/)).toBeTruthy();

    // Progressive disclosure via InspectorDisclosure: collapsed by default, opens on click with aria-controls
    const advancedBtn = screen.getByRole('button', { name: /Advanced \(Lighting & wall\)/i });
    expect(advancedBtn.getAttribute('aria-expanded')).toBe('false');
    expect(advancedBtn.getAttribute('aria-controls')).toBeTruthy();
    await user.click(advancedBtn);
    expect(advancedBtn.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText(/prohibit heavy airbrushing/i)).toBeTruthy();

    // 1-Click Reset clears portrait and returns to Stage 1 intake (single toast)
    expect(screen.queryByRole('button', { name: 'Wipe' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    await waitFor(() => {
      expect(screen.getByText('Drop a portrait photo here')).toBeTruthy();
    });
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByText('Photo cleared from memory.')).toBeTruthy();
  });

  it('enforces 1-click export without redundant download link, resets comparingOriginal on window blur, and keeps tempUrl alive when falling back to img', async () => {
    const user = userEvent.setup();
    let seq = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:passport-fix-${++seq}`);
    const revokeUrlSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    // 1. When 2D canvas context is unavailable (fallback to <img>), tempUrl must NOT be revoked immediately
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value: () => null,
    });

    const firstRender = render(PassportWorkbench);
    const input1 = screen.getByLabelText('Choose photo');
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], 'portrait.jpg', {
      type: 'image/jpeg',
    });
    await fireEvent.change(input1, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByText(/US 2×2 in · 600×600 px · 300 DPI/)).toBeTruthy();
    });
    expect(revokeUrlSpy).not.toHaveBeenCalledWith('blob:passport-fix-1');

    // Reset revokes the fallback tempUrl cleanly
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(revokeUrlSpy).toHaveBeenCalledWith('blob:passport-fix-1');
    firstRender.unmount();

    // 2. With 2D canvas context available: 1-click export triggers download without rendering
    // a redundant secondary download link, and window blur resets comparingOriginal
    stubCanvas2d();
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    render(PassportWorkbench);
    const input2 = screen.getByLabelText('Choose photo');
    await fireEvent.change(input2, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByText(/US 2×2 in · 600×600 px · 300 DPI/)).toBeTruthy();
    });

    // Enable lighting adjustment so Hold to compare button appears, press Space, then blur window
    await user.click(screen.getByRole('button', { name: /Advanced \(Lighting & wall\)/i }));
    const brightnessSlider = screen.getByLabelText('Brightness');
    await fireEvent.input(brightnessSlider, { target: { value: '15' } });

    const compareBtn = screen.getByRole('button', { name: /Hold to compare/i });
    expect(compareBtn.className).toContain('min-h-11');

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Showing original' })).toBeTruthy();
    });
    window.dispatchEvent(new Event('blur'));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Hold to compare/i })).toBeTruthy();
    });

    // Export triggers browser download and does NOT expose a redundant post-export download link
    await user.click(screen.getByRole('button', { name: /Export JPEG/i }));
    await waitFor(() => {
      expect(screen.getByText(/Exported US 2×2 in JPEG/i)).toBeTruthy();
    });
    expect(anchorClickSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('link', { name: /Download passport-/i })).toBeNull();
  });

  it('updates sourceNaturalWidth/Height to clamped dimensions on mobile so DPI readout is honest', async () => {
    stubCanvas2d();
    detectDeviceProfileMock.mockReturnValue({
      isMobile: true,
      isIosSafari: true,
    });
    const core = await import('@suite/core');
    vi.mocked(core.loadHtmlImage).mockResolvedValueOnce(
      (() => {
        const img = document.createElement('img');
        Object.defineProperty(img, 'naturalWidth', { value: 6000 });
        Object.defineProperty(img, 'naturalHeight', { value: 8000 });
        Object.defineProperty(img, 'width', { value: 6000 });
        Object.defineProperty(img, 'height', { value: 8000 });
        return img;
      })(),
    );
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:passport-mobile');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    render(PassportWorkbench);
    const input = screen.getByLabelText('Choose photo');
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], 'huge.jpg', {
      type: 'image/jpeg',
    });
    await fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByText('Scaled for mobile memory')).toBeTruthy();
    });
    // 6000x8000 (48 MP) clamped to iOS ~16 MP (~3464x4618 -> 3464/2 = 1732 DPI, NOT 6000/2 = 3000 DPI)
    const dpiEl = screen.getByText(/\d+ DPI source/);
    const dpiMatch = dpiEl.textContent.match(/(\d+) DPI source/);
    const reportedDpi = Number(dpiMatch?.[1] ?? 0);
    expect(reportedDpi).toBeGreaterThan(0);
    expect(reportedDpi).toBeLessThan(2500);
  });
});

describe('PASSPORT_GUARDRAIL_POLICY', () => {
  const mobileIos: SuiteCore.DeviceProfile = { isMobile: true, isIosSafari: true };
  const desktop: SuiteCore.DeviceProfile = { isMobile: false, isIosSafari: false };

  it('verifies mobile/desktop megapixel and size thresholds, messages, and mobile-clamp-edge-or-pixels fatal flags', () => {
    const mobileAtLimit = SuiteCore.evaluateGuardrails(PASSPORT_GUARDRAIL_POLICY, {
      device: mobileIos,
      totalBytes: 20 * SuiteCore.BYTES_PER_MB,
      imageWidth: 4000,
      imageHeight: 3000,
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

    const mobileOverSoft = SuiteCore.evaluateGuardrails(PASSPORT_GUARDRAIL_POLICY, {
      device: mobileIos,
      totalBytes: 20 * SuiteCore.BYTES_PER_MB + 1,
      imageWidth: 4000,
      imageHeight: 3001,
    });
    expect(mobileOverSoft.softWarnings).toEqual([
      {
        code: 'PASSPORT_MEGAPIXELS',
        message: 'High-resolution photo (> 12 MP) may require scaling on this device.',
      },
      {
        code: 'PASSPORT_SIZE',
        message: 'Large image file (> 20 MB) may pressure browser memory.',
      },
    ]);
    expect(mobileOverSoft.fatalFlags.shouldClampCanvasEdge).toBe(false);
    expect(mobileOverSoft.fatalFlags.clampMaxEdgePx).toBeNull();
    expect(mobileOverSoft.canProceedWithOverride).toBe(true);

    // Exact 4096x4096 boundary equals IOS_MAX_CANVAS_PIXELS and does not clamp
    expect(4096 * 4096).toBe(SuiteCore.IOS_MAX_CANVAS_PIXELS);
    const mobileAtClampEdge = SuiteCore.evaluateGuardrails(PASSPORT_GUARDRAIL_POLICY, {
      device: mobileIos,
      imageWidth: SuiteCore.MOBILE_EDIT_MAX_EDGE_PX,
      imageHeight: SuiteCore.MOBILE_EDIT_MAX_EDGE_PX,
    });
    expect(mobileAtClampEdge.fatalFlags.shouldClampCanvasEdge).toBe(false);
    expect(mobileAtClampEdge.fatalFlags.clampMaxEdgePx).toBeNull();

    // Exceeding max edge clamps on mobile even when total pixels are under 12 MP
    const mobileEdgeClamp = SuiteCore.evaluateGuardrails(PASSPORT_GUARDRAIL_POLICY, {
      device: mobileIos,
      imageWidth: SuiteCore.MOBILE_EDIT_MAX_EDGE_PX + 1,
      imageHeight: 1000,
    });
    expect(mobileEdgeClamp.hasSoftWarning).toBe(false);
    expect(mobileEdgeClamp.fatalFlags).toEqual({
      exceedsIosCanvasLimit: false,
      shouldClampCanvasEdge: true,
      clampMaxEdgePx: SuiteCore.MOBILE_EDIT_MAX_EDGE_PX,
      useArmoredTextBlock: false,
      exceedsLosslessBypassLimit: false,
    });
    expect(mobileEdgeClamp.canProceedWithOverride).toBe(true);

    // Exceeding iOS pixel budget also sets mobile clamp (never hard-blocking exceedsIosCanvasLimit)
    const mobilePixelsClamp = SuiteCore.evaluateGuardrails(PASSPORT_GUARDRAIL_POLICY, {
      device: mobileIos,
      imageWidth: 5000,
      imageHeight: 4000,
    });
    expect(5000 * 4000).toBeGreaterThan(SuiteCore.IOS_MAX_CANVAS_PIXELS);
    expect(mobilePixelsClamp.fatalFlags.shouldClampCanvasEdge).toBe(true);
    expect(mobilePixelsClamp.fatalFlags.clampMaxEdgePx).toBe(SuiteCore.MOBILE_EDIT_MAX_EDGE_PX);
    expect(mobilePixelsClamp.fatalFlags.exceedsIosCanvasLimit).toBe(false);
    expect(mobilePixelsClamp.canProceedWithOverride).toBe(true);

    const desktopAtLimit = SuiteCore.evaluateGuardrails(PASSPORT_GUARDRAIL_POLICY, {
      device: desktop,
      totalBytes: 50 * SuiteCore.BYTES_PER_MB,
      imageWidth: 8000,
      imageHeight: 5000,
    });
    expect(desktopAtLimit.hasSoftWarning).toBe(false);
    expect(desktopAtLimit.fatalFlags.shouldClampCanvasEdge).toBe(false);
    expect(desktopAtLimit.fatalFlags.clampMaxEdgePx).toBeNull();

    const desktopOver = SuiteCore.evaluateGuardrails(PASSPORT_GUARDRAIL_POLICY, {
      device: desktop,
      totalBytes: 50 * SuiteCore.BYTES_PER_MB + 1,
      imageWidth: 8000,
      imageHeight: 5001,
    });
    expect(desktopOver.softWarnings).toEqual([
      {
        code: 'PASSPORT_MEGAPIXELS',
        message: 'High-resolution photo (> 40 MP) may require scaling on this device.',
      },
      {
        code: 'PASSPORT_SIZE',
        message: 'Large image file (> 50 MB) may pressure browser memory.',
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
