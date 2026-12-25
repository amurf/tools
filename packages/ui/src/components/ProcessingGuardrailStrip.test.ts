import { cleanup, render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import ProcessingGuardrailStrip from './ProcessingGuardrailStrip.vue';

afterEach(() => {
  cleanup();
});

describe('ProcessingGuardrailStrip', () => {
  it('renders tabular-nums progress percentage with Cancel action and soft-warning override', async () => {
    const user = userEvent.setup();
    const view = render(ProcessingGuardrailStrip, {
      props: {
        active: true,
        statusLabel: 'Compressing locally…',
        progress: 64.4,
        warnings: [{ code: 'PDF_SIZE', message: 'Large file may take a few seconds.' }],
      },
    });

    const pct = screen.getByText('64%');
    expect(pct.className).toContain('tabular-nums');

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(view.emitted().cancel).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Continue anyway' }));
    expect(view.emitted().override).toHaveLength(1);
  });
});
