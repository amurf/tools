import { computed, shallowRef, type ComputedRef, type ShallowRef } from 'vue';

export interface UseOverlayHistoryOptions<T> {
  readonly clone: (items: readonly T[]) => T[];
  readonly maxEntries?: number;
}

export interface OverlayHistoryController<T> {
  readonly items: ShallowRef<readonly T[]>;
  readonly undoStack: ShallowRef<readonly (readonly T[])[]>;
  readonly redoStack: ShallowRef<readonly (readonly T[])[]>;
  readonly canUndo: ComputedRef<boolean>;
  readonly canRedo: ComputedRef<boolean>;
  readonly pushSnapshot: (snapshot?: readonly T[]) => void;
  readonly beginDrag: () => void;
  readonly commitDrag: () => void;
  readonly clearDragBaseline: () => void;
  readonly undo: () => boolean;
  readonly redo: () => boolean;
  readonly reset: () => void;
}

export function useOverlayHistory<T>(
  options: UseOverlayHistoryOptions<T>,
): OverlayHistoryController<T> {
  const maxEntries = Math.max(1, options.maxEntries ?? 40);
  const items = shallowRef<readonly T[]>([]);
  const undoStack = shallowRef<readonly (readonly T[])[]>([]);
  const redoStack = shallowRef<readonly (readonly T[])[]>([]);
  let dragBaseline: T[] | null = null;

  const pushSnapshot = (snapshot: readonly T[] = items.value): void => {
    undoStack.value = [...undoStack.value.slice(-(maxEntries - 1)), options.clone(snapshot)];
    redoStack.value = [];
  };

  const step = (
    from: ShallowRef<readonly (readonly T[])[]>,
    to: ShallowRef<readonly (readonly T[])[]>,
  ): boolean => {
    const target = from.value.at(-1);
    if (!target) return false;
    dragBaseline = null;
    to.value = [...to.value, options.clone(items.value)];
    from.value = from.value.slice(0, -1);
    items.value = options.clone(target);
    return true;
  };

  return {
    items,
    undoStack,
    redoStack,
    canUndo: computed(() => undoStack.value.length > 0),
    canRedo: computed(() => redoStack.value.length > 0),
    pushSnapshot,
    beginDrag: () => {
      dragBaseline ??= options.clone(items.value);
    },
    commitDrag: () => {
      pushSnapshot(dragBaseline ?? items.value);
      dragBaseline = null;
    },
    clearDragBaseline: () => {
      dragBaseline = null;
    },
    undo: () => step(undoStack, redoStack),
    redo: () => step(redoStack, undoStack),
    reset: () => {
      dragBaseline = null;
      items.value = [];
      undoStack.value = [];
      redoStack.value = [];
    },
  };
}
