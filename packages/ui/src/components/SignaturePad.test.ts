import { cleanup, render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import SignaturePad from './SignaturePad.vue';

afterEach(() => {
  cleanup();
});

describe('SignaturePad', () => {
  it('renders draw pad with disabled buttons until strokes exist and submits typed signatures', async () => {
    const user = userEvent.setup();
    const view = render(SignaturePad, {
      props: { mode: 'draw', inkColor: 'black' },
    });

    expect(screen.getByRole('img', { name: 'Signature drawing pad' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Place signature' })).toHaveProperty(
      'disabled',
      true,
    );

    await view.rerender({ mode: 'type', inkColor: 'navy' });
    const input = screen.getByLabelText('Full name or initials');
    const placeTyped = screen.getByRole('button', { name: 'Place typed signature' });
    expect(placeTyped).toHaveProperty('disabled', true);

    await user.type(input, '  Alex Rivera  ');
    await user.click(placeTyped);
    expect(view.emitted('submitTyped')).toEqual([['Alex Rivera']]);
  });
});
