import { defineComponent, h } from 'vue';
import { cleanup, render } from '@testing-library/vue';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import type { ToolCleanupController } from '@suite/core';

let capturedRouteLeaveGuard: (() => boolean) | undefined;

vi.mock('vue-router', () => ({
  onBeforeRouteLeave: vi.fn((guard: () => boolean) => {
    capturedRouteLeaveGuard = guard;
  }),
}));

import { useToolSession } from './useToolSession.ts';

afterEach(() => {
  cleanup();
  capturedRouteLeaveGuard = undefined;
  vi.restoreAllMocks();
});

describe('useToolSession', () => {
  it('binds route-leave guard, window beforeunload, and terminal unmount disposal', () => {
    const confirmDiscard = vi.fn(() => false);
    const worker = { cancel: vi.fn(), dispose: vi.fn() };
    const onDispose = vi.fn();
    let session!: ToolCleanupController;

    const Host = defineComponent({
      setup() {
        session = useToolSession({ confirmDiscard });
        session.manageWorker(worker);
        session.onDispose(onDispose);
        return () => h('div', 'tool');
      },
    });

    const view = render(Host);

    // Clean state does not block beforeunload
    const cleanUnload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(cleanUnload);
    expect(cleanUnload.defaultPrevented).toBe(false);

    // Dirty state prompts via route-leave guard and blocks beforeunload
    session.markDirty();
    expect(capturedRouteLeaveGuard?.()).toBe(false);
    expect(confirmDiscard).toHaveBeenCalledTimes(1);
    expect(worker.dispose).not.toHaveBeenCalled();

    const dirtyUnload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirtyUnload);
    expect(dirtyUnload.defaultPrevented).toBe(true);

    // Confirming leave disposes once and allows navigation
    confirmDiscard.mockReturnValueOnce(true);
    expect(capturedRouteLeaveGuard?.()).toBe(true);
    expect(worker.dispose).toHaveBeenCalledTimes(1);
    expect(onDispose).toHaveBeenCalledTimes(1);

    // Unmount detaches beforeunload without double-disposing
    view.unmount();
    expect(worker.dispose).toHaveBeenCalledTimes(1);
    expect(onDispose).toHaveBeenCalledTimes(1);

    const afterUnmountUnload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(afterUnmountUnload);
    expect(afterUnmountUnload.defaultPrevented).toBe(false);
  });
});
