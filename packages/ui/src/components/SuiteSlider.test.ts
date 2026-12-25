import { cleanup, fireEvent, render, screen } from '@testing-library/vue';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import SuiteSlider from './SuiteSlider.vue';

afterEach(() => {
  cleanup();
});

describe('SuiteSlider', () => {
  it('renders a 44 px mobile range control with tabular-nums readout and emits numeric updates', async () => {
    const view = render(SuiteSlider, {
      props: {
        modelValue: 82,
        label: 'Fine quality',
        min: 20,
        max: 98,
        valueLabel: '82%',
      },
    });

    const slider = screen.getByLabelText('Fine quality');
    expect(slider.className).toContain('min-h-11');
    expect(slider.className).toContain('md:min-h-6');
    expect(screen.getByText('82%').className).toContain('tabular-nums');

    await fireEvent.update(slider, '90');
    expect(view.emitted()['update:modelValue']).toEqual([[90]]);
  });
});
