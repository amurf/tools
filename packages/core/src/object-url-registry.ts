export interface UrlApiLike {
  createObjectURL(obj: Blob | MediaSource): string;
  revokeObjectURL(url: string): void;
}
export interface ObjectUrlRegistry {
  readonly create: (obj: Blob | MediaSource) => string;
  readonly revoke: (url: string) => void;
  readonly revokeAll: () => number;
  readonly size: () => number;
}
export interface ManagedWorkerLike {
  readonly cancel: () => void;
  readonly dispose: () => void;
}

export function createObjectUrlRegistry(urlApi: UrlApiLike = URL): ObjectUrlRegistry {
  const active = new Set<string>();
  return {
    create(obj) {
      const url = urlApi.createObjectURL(obj);
      active.add(url);
      return url;
    },
    revoke(url) {
      if (active.delete(url)) urlApi.revokeObjectURL(url);
    },
    revokeAll() {
      const count = active.size;
      for (const url of active) urlApi.revokeObjectURL(url);
      active.clear();
      return count;
    },
    size: () => active.size,
  };
}

export const DISCARD_UNSAVED_PROMPT = 'Discard unsaved changes?';

export interface ToolCleanupControllerOptions {
  readonly urlApi?: UrlApiLike;
  readonly confirmDiscard?: (message: string) => boolean;
}
export interface ToolCleanupController {
  readonly urls: ObjectUrlRegistry;
  readonly isDirty: () => boolean;
  readonly markDirty: () => void;
  readonly markClean: () => void;
  readonly manageWorker: <T extends ManagedWorkerLike>(worker: T) => T;
  readonly onDispose: (callback: () => void) => () => void;
  readonly reset: () => void;
  readonly dispose: () => void;
  readonly confirmLeave: () => boolean;
  readonly handleBeforeUnload: (event: BeforeUnloadEvent) => void;
}

export function createToolCleanupController(
  options: ToolCleanupControllerOptions = {},
): ToolCleanupController {
  const urls = createObjectUrlRegistry(options.urlApi);
  const workers = new Set<ManagedWorkerLike>();
  const disposeCallbacks = new Set<() => void>();
  let dirty = false;
  let disposed = false;

  const confirmDiscard =
    options.confirmDiscard ??
    ((msg: string) =>
      typeof window !== 'undefined' && typeof window.confirm === 'function'
        ? window.confirm(msg)
        : true);

  function reset(): void {
    urls.revokeAll();
    for (const w of workers) w.cancel();
    dirty = false;
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    reset();
    for (const w of workers) w.dispose();
    for (const cb of disposeCallbacks) cb();
  }

  return {
    urls,
    isDirty: () => dirty,
    markDirty: () => {
      dirty = true;
    },
    markClean: () => {
      dirty = false;
    },
    manageWorker<T extends ManagedWorkerLike>(worker: T): T {
      workers.add(worker);
      return worker;
    },
    onDispose(cb) {
      disposeCallbacks.add(cb);
      return () => {
        disposeCallbacks.delete(cb);
      };
    },
    reset,
    dispose,
    confirmLeave() {
      if (!dirty) {
        dispose();
        return true;
      }
      const allowed = confirmDiscard(DISCARD_UNSAVED_PROMPT);
      if (allowed) dispose();
      return allowed;
    },
    handleBeforeUnload(event) {
      if (dirty) event.preventDefault();
    },
  };
}
