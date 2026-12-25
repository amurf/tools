import { defineComponent, h } from 'vue';
import { cleanup, render } from '@testing-library/vue';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import type { ToolCleanupController } from '@suite/core';

vi.mock('vue-router', () => ({
  onBeforeRouteLeave: vi.fn(),
}));

import { useToolSession } from './useToolSession.ts';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('useToolSession', () => {
  it('cancels managed workers on reset() and disposes them on unmount', () => {
    const worker = { cancel: vi.fn(), dispose: vi.fn() };
    const onDispose = vi.fn();
    let session!: ToolCleanupController;

    const Host = defineComponent({
      setup() {
        session = useToolSession();
        session.manageWorker(worker);
        session.onDispose(onDispose);
        return () => h('div', 'tool');
      },
    });

    const view = render(Host);
    session.markDirty();
    session.reset();

    expect(worker.cancel).toHaveBeenCalledTimes(1);
    expect(worker.dispose).not.toHaveBeenCalled();
    expect(onDispose).not.toHaveBeenCalled();
    expect(session.isDirty()).toBe(false);

    view.unmount();
    expect(worker.dispose).toHaveBeenCalledTimes(1);
    expect(onDispose).toHaveBeenCalledTimes(1);
  });
});
