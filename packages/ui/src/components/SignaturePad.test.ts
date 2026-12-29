import { cleanup, render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import SignaturePad from './SignaturePad.vue';

afterEach(() => {
  cleanup();
});

describe('SignaturePad', () => {
  it('renders draw pad with disabled buttons until strokes exist, submits typed signatures, and preserves state via v-model props', async () => {
    const user = userEvent.setup();
    const view = render(SignaturePad, {
      props: { mode: 'draw', inkColor: 'black' },
    });

    const drawCanvas = screen.getByRole('img', { name: 'Signature drawing pad' });
    expect(drawCanvas).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Place signature' })).toHaveProperty(
      'disabled',
      true,
    );

    // Switching to type mode releases the draw canvas backing store
    await view.rerender({ mode: 'type', inkColor: 'navy' });
    expect(drawCanvas).toHaveProperty('width', 0);
    expect(drawCanvas).toHaveProperty('height', 0);

    const input = screen.getByLabelText('Full name or initials');
    const placeTyped = screen.getByRole('button', { name: 'Place typed signature' });
    expect(placeTyped).toHaveProperty('disabled', true);

    await user.type(input, '  Alex Rivera  ');
    await user.click(placeTyped);
    expect(view.emitted('submitTyped')).toEqual([['Alex Rivera']]);
  });

  it('enables submit when controlled strokes are supplied', () => {
    const view = render(SignaturePad, {
      props: {
        mode: 'draw',
        inkColor: 'black',
        strokes: [
          [
            { x: 10, y: 10 },
            { x: 40, y: 20 },
          ],
        ],
      },
    });
    expect(screen.getByRole('button', { name: 'Place signature' })).toHaveProperty(
      'disabled',
      false,
    );
    view.unmount();
  });
});
