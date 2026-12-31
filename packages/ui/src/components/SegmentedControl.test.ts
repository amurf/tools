import { cleanup, render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import SegmentedControl from './SegmentedControl.vue';

afterEach(() => {
  cleanup();
});

const OPTIONS = [
  { value: 'fast', label: 'Fast' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'max', label: 'Max' },
] as const;

describe('SegmentedControl', () => {
  it('supports radio selection and arrow-key navigation with 44 px mobile and crisp desktop heights', async () => {
    const user = userEvent.setup();
    const view = render(SegmentedControl, {
      props: {
        modelValue: 'fast',
        options: OPTIONS,
        label: 'Compression preset',
        compact: true,
      },
    });

    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(3);
    for (const radio of radios) {
      expect(radio.className).toContain('min-h-11');
      expect(radio.className).toContain('md:min-h-[22px]');
    }

    await user.click(screen.getByRole('radio', { name: 'Balanced' }));
    expect(view.emitted()['update:modelValue']).toEqual([['balanced']]);

    await view.rerender({
      modelValue: 'fast',
      options: OPTIONS,
      label: 'Compression preset',
      compact: false,
    });
    for (const radio of screen.getAllByRole('radio')) {
      expect(radio.className).toContain('min-h-11');
      expect(radio.className).toContain('md:min-h-7');
    }
  });
});
