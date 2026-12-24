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
      createObjectURL: () => `blob:suite/${++counter}`,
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
    registry.revoke('blob:suite/untracked');
    expect(revoked).toEqual([first]);

    const revokedCount = registry.revokeAll();
    expect(revokedCount).toBe(1);
    expect(revoked).toEqual([first, second]);
    expect(registry.size()).toBe(0);
  });

  it('prompts "Discard unsaved changes?" ONLY when unexported edits exist and cleans up on leave', () => {
    let counter = 0;
    const revoked: string[] = [];
    const confirmDiscard = vi.fn(() => false);
    const onCleanup = vi.fn();

    const controller = createToolCleanupController({
      urlApi: {
        createObjectURL: () => `blob:suite/${++counter}`,
        revokeObjectURL: (url) => {
          revoked.push(url);
        },
      },
      confirmDiscard,
    });
    controller.onCleanup(onCleanup);

    // Clean session: leaves immediately without prompting, still revokes URLs and calls cleanup
    const url1 = controller.urls.create(new Blob(['preview']));
    expect(controller.confirmLeave()).toBe(true);
    expect(confirmDiscard).not.toHaveBeenCalled();
    expect(revoked).toEqual([url1]);
    expect(onCleanup).toHaveBeenCalledTimes(1);

    // Dirty session: user cancels leave -> stays dirty and keeps URLs alive
    const url2 = controller.urls.create(new Blob(['edited']));
    controller.markDirty();
    expect(controller.confirmLeave()).toBe(false);
    expect(confirmDiscard).toHaveBeenCalledWith(DISCARD_UNSAVED_PROMPT);
    expect(controller.isDirty()).toBe(true);
    expect(controller.urls.size()).toBe(1);

    // Dirty session: user confirms leave -> revokes URLs, runs cleanup, resets dirty state
    confirmDiscard.mockReturnValueOnce(true);
    expect(controller.confirmLeave()).toBe(true);
    expect(controller.isDirty()).toBe(false);
    expect(revoked).toEqual([url1, url2]);
    expect(onCleanup).toHaveBeenCalledTimes(2);
  });
});
