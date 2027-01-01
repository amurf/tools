import { defineComponent, h, nextTick } from 'vue';
import { cleanup, render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { useWorkbenchBase, type WorkbenchBaseController } from '../composables/useWorkbenchBase.ts';
import ToolIntakeStage from './ToolIntakeStage.vue';

afterEach(() => {
  cleanup();
});

describe('ToolIntakeStage', () => {
  it('renders native DiagnosticsBanner on diagnostics errors and plain alert on inline errors', async () => {
    const user = userEvent.setup();
    let wb!: WorkbenchBaseController;
    const Host = defineComponent({
      setup() {
        wb = useWorkbenchBase({ toolId: 'sign' });
        return () =>
          h(ToolIntakeStage, {
            workbench: wb,
            description: 'Sign PDFs locally.',
            dropTitle: 'Drop a PDF',
            formats: 'PDF',
            accept: 'application/pdf',
            buttonLabel: 'Choose PDF',
            fileMime: 'application/pdf',
          });
      },
    });
    render(Host);

    expect(screen.getByRole('heading', { level: 1, name: wb.tool.name })).toBeTruthy();

    wb.setError('Password-protected PDF', 'ENCRYPTED_PDF', false);
    await nextTick();
    expect(screen.getByRole('alert').textContent).toContain('Password-protected PDF');
    expect(screen.queryByRole('button', { name: /copy debug info/i })).toBeNull();

    wb.setError('Unexpected load failure', 'PDF_LOAD_FAILED', true);
    await nextTick();
    expect(screen.getByRole('button', { name: /copy debug info/i })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /close diagnostics/i }));
    expect(wb.errorMessage.value).toBe('');
  });
});
