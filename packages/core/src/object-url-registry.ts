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
  const activeUrls = new Set<string>();

  return {
    create(obj: Blob | MediaSource): string {
      const url = urlApi.createObjectURL(obj);
      activeUrls.add(url);
      return url;
    },

    revoke(url: string): void {
      if (activeUrls.delete(url)) {
        urlApi.revokeObjectURL(url);
      }
    },

    revokeAll(): number {
      const count = activeUrls.size;
      for (const url of activeUrls) {
        urlApi.revokeObjectURL(url);
      }
      activeUrls.clear();
      return count;
    },

    size(): number {
      return activeUrls.size;
    },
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
  /** Registers an ephemeral Worker handle: `reset()` cancels it, `dispose()` permanently disposes it. */
  readonly manageWorker: <T extends ManagedWorkerLike>(worker: T) => T;
  /** Registers a terminal teardown callback invoked once on route-leave or unmount (`dispose()`). */
  readonly onDispose: (callback: () => void) => () => void;
  /** Reversible Wipe/Reset: revokes ObjectURLs, cancels managed Workers, marks clean. */
  readonly reset: () => void;
  /** Idempotent terminal unmount/route-leave: runs `reset()`, disposes managed Workers, runs `onDispose` hooks once. */
  readonly dispose: () => void;
  readonly confirmLeave: () => boolean;
  readonly handleBeforeUnload: (event: BeforeUnloadEvent) => void;
}

/**
 * Tracks a single Tool session's ObjectURLs, managed ephemeral Workers,
 * terminal disposal hooks, and unexported-edit state so navigation prompts
 * "Discard unsaved changes?" ONLY when dirty.
 */
export function createToolCleanupController(
  options: ToolCleanupControllerOptions = {},
): ToolCleanupController {
  const urls = createObjectUrlRegistry(options.urlApi);
  const managedWorkers = new Set<ManagedWorkerLike>();
  const disposeCallbacks = new Set<() => void>();
  let dirty = false;
  let disposed = false;

  const confirmDiscard =
    options.confirmDiscard ??
    ((message: string) => {
      if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
        return window.confirm(message);
      }
      return true;
    });

  function reset(): void {
    urls.revokeAll();
    for (const worker of managedWorkers) {
      worker.cancel();
    }
    dirty = false;
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    reset();
    for (const worker of managedWorkers) {
      worker.dispose();
    }
    for (const callback of disposeCallbacks) {
      callback();
    }
  }

  function confirmLeave(): boolean {
    if (!dirty) {
      dispose();
      return true;
    }
    const allowed = confirmDiscard(DISCARD_UNSAVED_PROMPT);
    if (allowed) {
      dispose();
    }
    return allowed;
  }

  function handleBeforeUnload(event: BeforeUnloadEvent): void {
    if (!dirty) {
      return;
    }
    event.preventDefault();
  }

  return {
    urls,
    isDirty: () => dirty,
    markDirty() {
      dirty = true;
    },
    markClean() {
      dirty = false;
    },
    manageWorker<T extends ManagedWorkerLike>(worker: T): T {
      managedWorkers.add(worker);
      return worker;
    },
    onDispose(callback: () => void) {
      disposeCallbacks.add(callback);
      return () => {
        disposeCallbacks.delete(callback);
      };
    },
    reset,
    dispose,
    confirmLeave,
    handleBeforeUnload,
  };
}
