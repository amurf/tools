import { defineComponent, h, nextTick } from 'vue';
import { cleanup, render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { BYTES_PER_MB, STANDARD_PDF_GUARDRAIL_POLICY } from '@tools/core';
import { useWorkbenchBase, type WorkbenchBaseController } from '../composables/useWorkbenchBase.ts';
import ToolFeedbackRegion from './ToolFeedbackRegion.vue';

afterEach(() => {
  cleanup();
});

describe('ToolFeedbackRegion', () => {
  it('binds processing, guardrails override, inline alert, and DiagnosticsBanner to useWorkbenchBase', async () => {
    const user = userEvent.setup();
    let wb!: WorkbenchBaseController;
    const Host = defineComponent({
      setup() {
        wb = useWorkbenchBase({
          toolId: 'sign',
          guardrailPolicy: STANDARD_PDF_GUARDRAIL_POLICY,
        });
        return () =>
          h(ToolFeedbackRegion, {
            workbench: wb,
            fileMime: 'application/pdf',
          });
      },
    });
    render(Host);

    // Guardrail warning + default override acceptance via controller
    wb.guardrails.evaluate({ totalBytes: 120 * BYTES_PER_MB, pageCount: 10 });
    await nextTick();
    expect(wb.guardrails.isBlocked.value).toBe(true);
    await user.click(screen.getByRole('button', { name: /continue anyway/i }));
    expect(wb.guardrails.isBlocked.value).toBe(false);

    // Plain alert error (diagnostics=false)
    wb.setError('Encrypted PDF', 'ENCRYPTED_PDF', false);
    await nextTick();
    expect(screen.getByRole('alert').textContent).toContain('Encrypted PDF');
    expect(screen.queryByRole('button', { name: /copy debug info/i })).toBeNull();

    // DiagnosticsBanner (diagnostics=true) + dismiss clears error through controller
    wb.setError('Could not open PDF', 'PDF_LOAD_FAILED', true);
    await nextTick();
    expect(screen.getByRole('button', { name: /copy debug info/i })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /close diagnostics/i }));
    expect(wb.errorMessage.value).toBe('');
    expect(wb.showDiagnostics.value).toBe(false);
  });
});
