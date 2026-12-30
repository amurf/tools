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

/**
 * Bounded undo/redo + drag-baseline snapshot state machine for interactive overlay workbenches
 * (shared by `/sign` and `/fill`).
 */
export function useOverlayHistory<T>(
  options: UseOverlayHistoryOptions<T>,
): OverlayHistoryController<T> {
  const maxEntries = Math.max(1, options.maxEntries ?? 40);
  const items = shallowRef<readonly T[]>([]);
  const undoStack = shallowRef<readonly (readonly T[])[]>([]);
  const redoStack = shallowRef<readonly (readonly T[])[]>([]);
  let dragBaseline: T[] | null = null;

  const canUndo = computed(() => undoStack.value.length > 0);
  const canRedo = computed(() => redoStack.value.length > 0);

  function pushSnapshot(snapshot: readonly T[] = items.value): void {
    undoStack.value = [...undoStack.value.slice(-(maxEntries - 1)), options.clone(snapshot)];
    redoStack.value = [];
  }

  function beginDrag(): void {
    dragBaseline ??= options.clone(items.value);
  }

  function commitDrag(): void {
    if (dragBaseline) {
      pushSnapshot(dragBaseline);
      dragBaseline = null;
    } else {
      pushSnapshot(items.value);
    }
  }

  function clearDragBaseline(): void {
    dragBaseline = null;
  }

  function undo(): boolean {
    const prev = undoStack.value[undoStack.value.length - 1];
    if (!prev) return false;
    dragBaseline = null;
    redoStack.value = [...redoStack.value, options.clone(items.value)];
    undoStack.value = undoStack.value.slice(0, -1);
    items.value = options.clone(prev);
    return true;
  }

  function redo(): boolean {
    const next = redoStack.value[redoStack.value.length - 1];
    if (!next) return false;
    dragBaseline = null;
    undoStack.value = [...undoStack.value, options.clone(items.value)];
    redoStack.value = redoStack.value.slice(0, -1);
    items.value = options.clone(next);
    return true;
  }

  function reset(): void {
    dragBaseline = null;
    items.value = [];
    undoStack.value = [];
    redoStack.value = [];
  }

  return {
    items,
    undoStack,
    redoStack,
    canUndo,
    canRedo,
    pushSnapshot,
    beginDrag,
    commitDrag,
    clearDragBaseline,
    undo,
    redo,
    reset,
  };
}
