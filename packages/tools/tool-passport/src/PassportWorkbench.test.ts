import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import type * as SuiteCore from '@suite/core';
import PassportWorkbench from './PassportWorkbench.vue';

vi.mock('vue-router', () => ({
  onBeforeRouteLeave: vi.fn(),
}));

vi.mock('@suite/core', async (importOriginal) => {
  const actual = await importOriginal<typeof SuiteCore>();
  return {
    ...actual,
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

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('PassportWorkbench', () => {
  it('renders Stage 1 intake, loads portrait into Stage 2, switches country/sheet presets, and wipes cleanly', async () => {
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

    // Stage 2: active US 2x2 in preset by default
    await waitFor(() => {
      expect(screen.getByText(/US 2×2 in · 600×600 px · 300 DPI/)).toBeTruthy();
    });
    expect(createUrlSpy).toHaveBeenCalled();
    // Temporary ObjectURL from image load is revoked immediately after decoding
    expect(revokeUrlSpy).toHaveBeenCalledWith('blob:passport-test-1');

    // Switch country preset to UK / EU / Schengen (35x45 mm -> 413x531 px)
    const presetSelect = screen.getByLabelText('Country / document');
    await user.selectOptions(presetSelect, 'eu-schengen');
    expect(screen.getByText(/UK\/EU 35×45 mm · 413×531 px · 300 DPI/)).toBeTruthy();

    // Switch to Print Sheet mode and verify 8x layout on 10x15 cm
    await user.click(screen.getByRole('radio', { name: 'Print Sheet' }));
    await user.click(screen.getByRole('radio', { name: '10×15' }));
    expect(screen.getByText(/8× photos on 10×15 cm/)).toBeTruthy();

    // Progressive disclosure: Advanced lighting collapsed by default, opens on click
    const advancedBtn = screen.getByRole('button', { name: /Advanced \(Lighting & wall\)/i });
    expect(advancedBtn.getAttribute('aria-expanded')).toBe('false');
    await user.click(advancedBtn);
    expect(advancedBtn.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText(/prohibit heavy airbrushing/i)).toBeTruthy();

    // 1-Click Wipe clears portrait and returns to Stage 1 intake
    await user.click(screen.getByRole('button', { name: 'Wipe' }));
    await waitFor(() => {
      expect(screen.getByText('Drop a portrait photo here')).toBeTruthy();
    });
  });
});
