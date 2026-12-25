import { cleanup, render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import SuiteTextarea from './SuiteTextarea.vue';

afterEach(() => {
  cleanup();
});

describe('SuiteTextarea', () => {
  it('binds label via unique id, emits update:modelValue on input, and applies mobile-safe sizing', async () => {
    const user = userEvent.setup();
    const view = render(SuiteTextarea, {
      props: {
        modelValue: '',
        label: 'Sender address',
        placeholder: 'Street, city, postal code',
        rows: 4,
      },
    });

    const field = screen.getByLabelText<HTMLTextAreaElement>('Sender address');
    expect(field.tagName).toBe('TEXTAREA');
    expect(field.getAttribute('placeholder')).toBe('Street, city, postal code');
    expect(field.getAttribute('rows')).toBe('4');
    expect(field.className).toContain('bg-canvas');
    expect(field.className).toContain('text-sm');
    expect(field.className).toContain('md:text-xs');

    await user.type(field, 'Hi');
    expect(view.emitted()['update:modelValue']).toEqual([['H'], ['Hi']]);
  });

  it('supports monospace, hint text linked via aria-describedby, label-action slot, and disabled/readonly', () => {
    render(SuiteTextarea, {
      props: {
        modelValue: 'secret payload',
        label: 'Encrypted block',
        monospace: true,
        hint: 'Stays local in memory.',
        readonly: true,
      },
      slots: {
        'label-action': '<span>14 B</span>',
      },
    });

    const field = screen.getByLabelText<HTMLTextAreaElement>('Encrypted block');
    expect(field.className).toContain('font-mono');
    expect(field.readOnly).toBe(true);
    expect(screen.getByText('14 B')).toBeTruthy();

    const hintId = field.getAttribute('aria-describedby');
    expect(hintId).toBeTruthy();
    const hintEl = hintId ? document.getElementById(hintId) : null;
    expect(hintEl?.textContent).toContain('Stays local in memory.');
  });
});
