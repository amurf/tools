import { defineComponent, h, nextTick, ref } from 'vue';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
import { cleanup, render } from '@testing-library/vue';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { BYTES_PER_MB, STANDARD_PDF_GUARDRAIL_POLICY, type GuardrailPolicy } from '@tools/core';
import WindowDropVeil from '../components/WindowDropVeil.vue';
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
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useWorkbenchBase contract (session, guardrails, runTask, toast, intake)', () => {
  it('defaults toast tone to "default", increments trigger, and dismisses cleanly', () => {
    const { wb, unmount } = mountWorkbenchBase({ toolId: 'bg' });
    wb.toast.show('Background removal cancelled.');
    expect(wb.toast.message.value).toBe('Background removal cancelled.');
    expect(wb.toast.tone.value).toBe('default');
    const firstTrigger = wb.toast.trigger.value;

    wb.toast.show('Saved!', 'success');
    expect(wb.toast.tone.value).toBe('success');
    expect(wb.toast.trigger.value).toBe(firstTrigger + 1);

    wb.toast.dismiss();
    expect(wb.toast.message.value).toBe('');
    unmount();
  });

  it('tracks overlapping abortable operations and runTask guards stale rejections, cancels, and errors', async () => {
    const { wb, unmount } = mountWorkbenchBase({
      toolId: 'gif',
      defaultErrorCode: 'GIF_ERROR',
    });

    // Overlapping runTask: stale rejection must not clobber newer task
    let rejectFirst!: (err: unknown) => void;
    const first = wb.runTask(
      { status: 'First…', fallbackCode: 'FIRST_FAIL' },
      () =>
        new Promise<void>((_res, rej) => {
          rejectFirst = rej;
        }),
    );
    const second = wb.runTask({ status: 'Second…' }, async () => 'done');
    rejectFirst(new Error('stale error'));
    expect(await first).toBeUndefined();
    expect(await second).toBe('done');
    expect(wb.errorMessage.value).toBe('');
    expect(wb.processing.value).toBe(false);

    // Cancellation via requestCancel() during an in-flight runTask must clear processing and show cancelToast
    let rejectCancelled!: (err: unknown) => void;
    const cancelledPromise = wb.runTask(
      {
        status: 'Encoding…',
        cancelToast: 'Encoding cancelled.',
      },
      () =>
        new Promise<void>((_res, rej) => {
          rejectCancelled = rej;
        }),
    );
    expect(wb.processing.value).toBe(true);
    wb.requestCancel();
    rejectCancelled(new Error('Worker aborted'));
    await cancelledPromise;
    expect(wb.processing.value).toBe(false);
    expect(wb.toast.message.value).toBe('Encoding cancelled.');
    expect(wb.errorMessage.value).toBe('');

    // Non-cancel error NEVER leaks raw error.message into DiagnosticsBanner (CODING_STANDARDS.md)
    await wb.runTask(
      {
        status: 'Encoding…',
        fallbackCode: 'ENCODE_FAILED',
        fallbackMessage: 'Failed to encode locally.',
      },
      async () => {
        throw new Error('/Users/secret/private-file.mov failed at byte 42');
      },
    );
    expect(wb.errorMessage.value).toBe('Failed to encode locally.');
    expect(wb.errorCode.value).toBe('ENCODE_FAILED');
    expect(wb.showDiagnostics.value).toBe(true);

    const sig = wb.beginOp();
    unmount();
    expect(wb.isAborted(sig)).toBe(true);
  });

  it('enforces imperative and reactive Guardrails with auto-resetting override acceptance', async () => {
    const { wb: pdfWb } = mountWorkbenchBase({
      toolId: 'pdf',
      guardrailPolicy: STANDARD_PDF_GUARDRAIL_POLICY,
    });
    pdfWb.guardrails.evaluate({ totalBytes: 120 * BYTES_PER_MB, pageCount: 20 });
    expect(pdfWb.guardrails.hasWarnings.value).toBe(true);
    expect(pdfWb.guardrails.isBlocked.value).toBe(true);
    pdfWb.guardrails.acceptOverride();
    expect(pdfWb.guardrails.isBlocked.value).toBe(false);

    // Reactive metrics mode (used by Invoice & Resume) resets override when warnings change
    const pageCount = ref(1);
    const reactivePolicy: GuardrailPolicy = {
      rules: [
        {
          code: 'LONG_RESUME',
          metric: 'pageCount',
          desktopLimit: 2,
          mobileLimit: 2,
          formatMessage: () => 'Resume spans more than 2 pages.',
        },
      ],
    };
    const { wb: resumeWb } = mountWorkbenchBase({
      toolId: 'resume',
      guardrailPolicy: reactivePolicy,
      guardrailMetrics: () => ({ pageCount: pageCount.value }),
    });
    expect(resumeWb.guardrails.hasWarnings.value).toBe(false);

    pageCount.value = 3;
    await nextTick();
    expect(resumeWb.guardrails.hasWarnings.value).toBe(true);
    expect(resumeWb.guardrails.isBlocked.value).toBe(true);

    resumeWb.guardrails.acceptOverride();
    expect(resumeWb.guardrails.isBlocked.value).toBe(false);

    // Dropping below threshold and crossing again resets acceptance automatically
    pageCount.value = 1;
    await nextTick();
    pageCount.value = 4;
    await nextTick();
    expect(resumeWb.guardrails.overrideAccepted.value).toBe(false);
    expect(resumeWb.guardrails.isBlocked.value).toBe(true);
  });

  it('prompts on dirty SPA route-leave and disposes workers on confirmed navigation', async () => {
    const confirmDiscard = vi.fn(() => false);
    const disposeSpy = vi.fn();
    let wb!: WorkbenchBaseController;

    const ToolPage = defineComponent({
      setup() {
        wb = useWorkbenchBase({
          toolId: 'pdf',
          sessionOptions: { confirmDiscard },
        });
        wb.session.onDispose(disposeSpy);
        return () => h('div', 'tool');
      },
    });

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/pdf', component: ToolPage },
        { path: '/', component: { template: '<div>home</div>' } },
      ],
    });
    await router.push('/pdf');
    await router.isReady();
    render(RouterView, { global: { plugins: [router] } });

    wb.session.markDirty();
    await router.push('/');
    expect(confirmDiscard).toHaveBeenCalledTimes(1);
    expect(router.currentRoute.value.path).toBe('/pdf');
    expect(disposeSpy).not.toHaveBeenCalled();

    confirmDiscard.mockReturnValue(true);
    await router.push('/');
    expect(router.currentRoute.value.path).toBe('/');
    expect(disposeSpy).toHaveBeenCalledTimes(1);
  });

  it('handles window drag veil and file drop/paste intake through options.intake', async () => {
    const onDropFiles = vi.fn();
    const Host = defineComponent({
      setup() {
        const wb = useWorkbenchBase({
          toolId: 'edit',
          intake: {
            multiple: false,
            canDropFiles: () => true,
            onDropFiles,
          },
        });
        return () => h(WindowDropVeil, { visible: wb.isWindowDragOver.value, title: 'Drop image' });
      },
    });
    const view = render(Host);

    const dragEnter = new Event('dragenter', { cancelable: true });
    Object.defineProperty(dragEnter, 'dataTransfer', { value: { types: ['Files'] } });
    window.dispatchEvent(dragEnter);
    await nextTick();
    expect(view.container.textContent).toContain('Drop image');

    const file = new File([new Uint8Array([1, 2, 3])], 'shot.png', { type: 'image/png' });
    const dropEv = new Event('drop', { cancelable: true });
    Object.defineProperty(dropEv, 'dataTransfer', { value: { files: [file], types: ['Files'] } });
    window.dispatchEvent(dropEv);
    await nextTick();
    expect(onDropFiles).toHaveBeenCalledWith([file]);
    expect(view.container.textContent).not.toContain('Drop image');
  });

  it('respects shortcutsToggleDef and resetBase cleanly', () => {
    let active = false;
    const { wb } = mountWorkbenchBase({
      toolId: 'pdf',
      defaultStatus: 'Ready…',
      defaultErrorCode: 'PDF_ERROR',
    });
    const def = wb.shortcutsToggleDef(() => active);
    const event = new KeyboardEvent('keydown', { key: '?' });
    def.handler(event);
    expect(wb.showShortcuts.value).toBe(false);

    active = true;
    def.handler(event);
    expect(wb.showShortcuts.value).toBe(true);

    wb.setError('Corrupt PDF', 'INVALID_PDF', true);
    wb.processing.value = true;
    wb.processingProgress.value = 50;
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
