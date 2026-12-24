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
  readonly onCleanup: (callback: () => void) => () => void;
  readonly cleanup: () => void;
  readonly confirmLeave: () => boolean;
  readonly handleBeforeUnload: (event: BeforeUnloadEvent) => void;
}

/**
 * Tracks a single Tool session's ObjectURLs, cleanup callbacks (e.g., Worker termination),
 * and unexported-edit state so navigation prompts "Discard unsaved changes?" ONLY when dirty.
 */
export function createToolCleanupController(
  options: ToolCleanupControllerOptions = {},
): ToolCleanupController {
  const urls = createObjectUrlRegistry(options.urlApi);
  const cleanupCallbacks = new Set<() => void>();
  let dirty = false;

  const confirmDiscard =
    options.confirmDiscard ??
    ((message: string) => {
      if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
        return window.confirm(message);
      }
      return true;
    });

  function cleanup(): void {
    urls.revokeAll();
    for (const callback of cleanupCallbacks) {
      callback();
    }
    dirty = false;
  }

  function confirmLeave(): boolean {
    if (!dirty) {
      cleanup();
      return true;
    }
    const allowed = confirmDiscard(DISCARD_UNSAVED_PROMPT);
    if (allowed) {
      cleanup();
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
    onCleanup(callback: () => void) {
      cleanupCallbacks.add(callback);
      return () => {
        cleanupCallbacks.delete(callback);
      };
    },
    cleanup,
    confirmLeave,
    handleBeforeUnload,
  };
}
