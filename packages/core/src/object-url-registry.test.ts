import { describe, expect, it, vi } from 'vite-plus/test';
import {
  createObjectUrlRegistry,
  createToolCleanupController,
  DISCARD_UNSAVED_PROMPT,
} from './object-url-registry.ts';

describe('ObjectURL registry & tool cleanup controller', () => {
  it('tracks created ObjectURLs and revokes them individually or all at once', () => {
    let counter = 0;
    const revoked: string[] = [];
    const registry = createObjectUrlRegistry({
      createObjectURL: () => `blob:tools/${++counter}`,
      revokeObjectURL: (url) => {
        revoked.push(url);
      },
    });

    const first = registry.create(new Blob(['a']));
    const second = registry.create(new Blob(['b']));
    expect(registry.size()).toBe(2);

    registry.revoke(first);
    expect(revoked).toEqual([first]);
    expect(registry.size()).toBe(1);

    // Revoking an untracked URL is a no-op
    registry.revoke('blob:tools/untracked');
    expect(revoked).toEqual([first]);

    const revokedCount = registry.revokeAll();
    expect(revokedCount).toBe(1);
    expect(revoked).toEqual([first, second]);
    expect(registry.size()).toBe(0);
  });

  it('separates reversible reset() from idempotent terminal dispose() so managed Workers stay reusable after Wipe', () => {
    let counter = 0;
    const revoked: string[] = [];
    const onDispose = vi.fn();
    const worker = { cancel: vi.fn(), dispose: vi.fn() };

    const controller = createToolCleanupController({
      urlApi: {
        createObjectURL: () => `blob:tools/${++counter}`,
        revokeObjectURL: (url) => {
          revoked.push(url);
        },
      },
    });
    const managed = controller.manageWorker(worker);
    expect(managed).toBe(worker);
    controller.onDispose(onDispose);

    const url1 = controller.urls.create(new Blob(['file-1']));
    controller.markDirty();

    // Reversible Wipe: revokes URLs, cancels worker (never disposes it!), marks clean
    controller.reset();
    expect(revoked).toEqual([url1]);
    expect(controller.isDirty()).toBe(false);
    expect(worker.cancel).toHaveBeenCalledTimes(1);
    expect(worker.dispose).not.toHaveBeenCalled();
    expect(onDispose).not.toHaveBeenCalled();

    // Terminal dispose: runs reset + disposes managed worker + runs onDispose once even if called twice
    const url2 = controller.urls.create(new Blob(['file-2']));
    controller.dispose();
    controller.dispose();
    expect(revoked).toEqual([url1, url2]);
    expect(worker.cancel).toHaveBeenCalledTimes(2);
    expect(worker.dispose).toHaveBeenCalledTimes(1);
    expect(onDispose).toHaveBeenCalledTimes(1);
  });

  it('prompts "Discard unsaved changes?" ONLY when unexported edits exist and disposes once on leave', () => {
    let counter = 0;
    const revoked: string[] = [];
    const urlApi = {
      createObjectURL: () => `blob:tools/${++counter}`,
      revokeObjectURL: (url: string) => {
        revoked.push(url);
      },
    };

    // Clean session: leaves immediately without prompting, disposes once (subsequent unmount dispose is a no-op)
    const cleanConfirm = vi.fn(() => false);
    const cleanOnDispose = vi.fn();
    const cleanController = createToolCleanupController({ urlApi, confirmDiscard: cleanConfirm });
    cleanController.onDispose(cleanOnDispose);

    const url1 = cleanController.urls.create(new Blob(['preview']));
    expect(cleanController.confirmLeave()).toBe(true);
    cleanController.dispose();
    expect(cleanConfirm).not.toHaveBeenCalled();
    expect(revoked).toEqual([url1]);
    expect(cleanOnDispose).toHaveBeenCalledTimes(1);

    // Dirty session: user cancels leave -> stays dirty and keeps URLs alive
    const dirtyConfirm = vi.fn(() => false);
    const dirtyOnDispose = vi.fn();
    const dirtyController = createToolCleanupController({ urlApi, confirmDiscard: dirtyConfirm });
    dirtyController.onDispose(dirtyOnDispose);

    const url2 = dirtyController.urls.create(new Blob(['edited']));
    dirtyController.markDirty();
    expect(dirtyController.confirmLeave()).toBe(false);
    expect(dirtyConfirm).toHaveBeenCalledWith(DISCARD_UNSAVED_PROMPT);
    expect(dirtyController.isDirty()).toBe(true);
    expect(dirtyController.urls.size()).toBe(1);
    expect(dirtyOnDispose).not.toHaveBeenCalled();

    // Dirty session: user confirms leave -> revokes URLs, runs dispose once, resets dirty state
    dirtyConfirm.mockReturnValueOnce(true);
    expect(dirtyController.confirmLeave()).toBe(true);
    dirtyController.dispose();
    expect(dirtyController.isDirty()).toBe(false);
    expect(revoked).toEqual([url1, url2]);
    expect(dirtyOnDispose).toHaveBeenCalledTimes(1);
  });
});
