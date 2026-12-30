import { describe, expect, it } from 'vite-plus/test';
import { useOverlayHistory } from './useOverlayHistory.ts';

interface BoxItem {
  readonly id: string;
  readonly x: number;
}

describe('useOverlayHistory', () => {
  it('tracks bounded undo/redo snapshots and collapses multi-frame drags into one undo step', () => {
    const history = useOverlayHistory<BoxItem>({
      clone: (list) => list.map((item) => ({ ...item })),
      maxEntries: 2,
    });

    history.items.value = [{ id: 'a', x: 0.1 }];
    history.beginDrag();
    // Simulate multiple live preview updates during a drag
    history.items.value = [{ id: 'a', x: 0.2 }];
    history.beginDrag();
    history.items.value = [{ id: 'a', x: 0.4 }];
    history.commitDrag();

    expect(history.undoStack.value).toHaveLength(1);
    expect(history.undo()).toBe(true);
    expect(history.items.value).toEqual([{ id: 'a', x: 0.1 }]);
    expect(history.canRedo.value).toBe(true);

    expect(history.redo()).toBe(true);
    expect(history.items.value).toEqual([{ id: 'a', x: 0.4 }]);

    // Bounded to maxEntries = 2
    history.pushSnapshot();
    history.items.value = [{ id: 'a', x: 0.5 }];
    history.pushSnapshot();
    history.items.value = [{ id: 'a', x: 0.6 }];
    expect(history.undoStack.value).toHaveLength(2);

    history.reset();
    expect(history.items.value).toEqual([]);
    expect(history.canUndo.value).toBe(false);
    expect(history.canRedo.value).toBe(false);
  });
});
