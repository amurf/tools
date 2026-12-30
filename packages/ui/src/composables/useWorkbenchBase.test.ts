import { defineComponent } from 'vue';
import { cleanup, render } from '@testing-library/vue';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { useWorkbenchBase, type WorkbenchBaseController } from './useWorkbenchBase.ts';

function mountWorkbenchBase(options: Parameters<typeof useWorkbenchBase>[0]): {
  wb: WorkbenchBaseController;
  unmount: () => void;
} {
  const captured: WorkbenchBaseController[] = [];
  const Host = defineComponent({
    setup() {
      captured.push(useWorkbenchBase(options));
      return () => null;
    },
  });
  const view = render(Host);
  const wb = captured[0];
  if (!wb) throw new Error('Expected useWorkbenchBase controller');
  return { wb, unmount: () => view.unmount() };
}

afterEach(() => {
  cleanup();
});

describe('useWorkbenchBase', () => {
  it('defaults toast tone to "default" so cancellation and reset toasts never render green', () => {
    const { wb } = mountWorkbenchBase({ toolId: 'bg' });
    wb.toast.show('Background removal cancelled.');
    expect(wb.toast.message.value).toBe('Background removal cancelled.');
    expect(wb.toast.tone.value).toBe('default');
  });

  it('tracks overlapping abortable operations via beginOp, isCurrentOp, and requestCancel', () => {
    const { wb, unmount } = mountWorkbenchBase({ toolId: 'gif' });
    const sig1 = wb.beginOp();
    expect(wb.isCurrentOp(sig1)).toBe(true);
    expect(wb.isAborted(sig1)).toBe(false);

    const sig2 = wb.beginOp();
    expect(wb.isAborted(sig1)).toBe(true);
    expect(wb.isCurrentOp(sig1)).toBe(false);
    expect(wb.isCurrentOp(sig2)).toBe(true);
    expect(wb.isAborted(sig2)).toBe(false);

    wb.requestCancel();
    expect(wb.isAborted(sig2)).toBe(true);
    expect(wb.isCurrentOp(sig2)).toBe(false);

    const sig3 = wb.beginOp();
    unmount();
    expect(wb.isAborted(sig3)).toBe(true);
  });

  it('respects the optional canToggle guard on shortcutsToggleDef', () => {
    let active = false;
    const { wb } = mountWorkbenchBase({ toolId: 'gif' });
    const def = wb.shortcutsToggleDef(() => active);
    const event = new KeyboardEvent('keydown', { key: '?' });

    expect(def.match(event)).toBe(true);
    def.handler(event);
    expect(wb.showShortcuts.value).toBe(false);

    active = true;
    def.handler(event);
    expect(wb.showShortcuts.value).toBe(true);
    def.handler(event);
    expect(wb.showShortcuts.value).toBe(false);
  });

  it('sets, clears, and resets error and export state cleanly', () => {
    const { wb } = mountWorkbenchBase({
      toolId: 'pdf',
      defaultStatus: 'Ready…',
      defaultErrorCode: 'PDF_ERROR',
    });

    wb.setError('Corrupt PDF', 'CORRUPT_PDF', true);
    expect(wb.errorMessage.value).toBe('Corrupt PDF');
    expect(wb.errorCode.value).toBe('CORRUPT_PDF');
    expect(wb.showDiagnostics.value).toBe(true);

    wb.processing.value = true;
    wb.processingProgress.value = 0.5;
    wb.showShortcuts.value = true;
    wb.resetBase();

    expect(wb.errorMessage.value).toBe('');
    expect(wb.errorCode.value).toBe('PDF_ERROR');
    expect(wb.showDiagnostics.value).toBe(false);
    expect(wb.processing.value).toBe(false);
    expect(wb.processingProgress.value).toBeNull();
    expect(wb.statusLabel.value).toBe('Ready…');
    expect(wb.showShortcuts.value).toBe(false);
  });
});
