import { computed, getCurrentInstance, ref, type App, type ComputedRef, type Ref } from 'vue';
import { HeavyAssetLoadError } from '@suite/core';
import {
  fetchOfflineAssetsManifest,
  findManifestToolById,
  getAllManifestTools,
  getCachedToolIds,
  warmUpAllHeavyTools,
  warmUpStandardTools,
  warmUpTool,
  type HeavyToolOfflineEntry,
  type OfflineAssetsManifest,
  type ToolOfflineEntry,
} from './offline-warmup.ts';

export type OfflineTierState = 'idle' | 'running' | 'ready' | 'error' | 'cancelled';

export interface ToolOfflineProgress {
  readonly state: OfflineTierState;
  readonly done: number;
  readonly total: number;
}

export interface OfflineStore {
  readonly manifest: Ref<OfflineAssetsManifest | null>;
  readonly manifestState: Ref<'idle' | 'loading' | 'ready' | 'error'>;
  readonly isOnline: Ref<boolean>;
  readonly standardState: Ref<OfflineTierState>;
  readonly standardDone: Ref<number>;
  readonly standardTotal: Ref<number>;
  readonly bulkHeavyState: Ref<OfflineTierState>;
  readonly bulkHeavyDone: Ref<number>;
  readonly bulkHeavyTotal: Ref<number>;
  readonly toolStates: Ref<Readonly<Record<string, ToolOfflineProgress>>>;
  readonly standardTools: ComputedRef<readonly ToolOfflineEntry[]>;
  readonly heavyTools: ComputedRef<readonly HeavyToolOfflineEntry[]>;
  readonly standardToolCount: ComputedRef<number>;
  readonly standardTotalBytes: ComputedRef<number>;
  readonly heavyTotalBytes: ComputedRef<number>;
  readonly allStandardReady: ComputedRef<boolean>;
  readonly allHeavyReady: ComputedRef<boolean>;
  readonly ensureLoaded: () => Promise<OfflineAssetsManifest | null>;
  readonly getToolEntry: (toolId: string) => ToolOfflineEntry | null;
  readonly getToolState: (toolId: string) => ToolOfflineProgress;
  readonly downloadTool: (toolId: string) => Promise<void>;
  readonly cancelTool: (toolId: string) => void;
  readonly downloadAllStandard: () => Promise<void>;
  readonly cancelAllStandard: () => void;
  readonly downloadAllHeavy: () => Promise<void>;
  readonly cancelAllHeavy: () => void;
  readonly cancelAll: () => void;
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof HeavyAssetLoadError && error.code === 'ABORTED')
  );
}

const IDLE_PROGRESS: ToolOfflineProgress = { state: 'idle', done: 0, total: 0 };

function createOfflineStore(): { readonly store: OfflineStore; readonly cleanup: () => void } {
  const manifest = ref<OfflineAssetsManifest | null>(null);
  const manifestState = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const isOnline = ref<boolean>(typeof navigator === 'undefined' ? true : navigator.onLine);
  const standardState = ref<OfflineTierState>('idle');
  const standardDone = ref<number>(0);
  const standardTotal = ref<number>(0);
  const bulkHeavyState = ref<OfflineTierState>('idle');
  const bulkHeavyDone = ref<number>(0);
  const bulkHeavyTotal = ref<number>(0);
  const toolStates = ref<Record<string, ToolOfflineProgress>>({});

  let loadPromise: Promise<OfflineAssetsManifest | null> | null = null;
  let standardAbortCtrl: AbortController | null = null;
  let bulkHeavyAbortCtrl: AbortController | null = null;
  let disposed = false;
  const isDisposed = (): boolean => disposed;
  const toolAbortCtrls = new Map<string, AbortController>();

  const standardTools = computed<readonly ToolOfflineEntry[]>(
    () => manifest.value?.standard.tools ?? [],
  );
  const heavyTools = computed<readonly HeavyToolOfflineEntry[]>(() => manifest.value?.heavy ?? []);
  const standardToolCount = computed<number>(() => manifest.value?.standard.routes.length ?? 0);
  const standardTotalBytes = computed<number>(() => manifest.value?.standard.totalBytes ?? 0);
  const heavyTotalBytes = computed<number>(() =>
    heavyTools.value.reduce((sum, entry) => sum + entry.totalBytes, 0),
  );
  const allStandardReady = computed<boolean>(
    () =>
      standardTools.value.length > 0 &&
      standardTools.value.every((entry) => toolStates.value[entry.toolId]?.state === 'ready'),
  );
  const allHeavyReady = computed<boolean>(
    () =>
      heavyTools.value.length > 0 &&
      heavyTools.value.every((entry) => toolStates.value[entry.toolId]?.state === 'ready'),
  );

  function setToolState(toolId: string, next: ToolOfflineProgress): void {
    toolStates.value = { ...toolStates.value, [toolId]: next };
  }

  function getToolEntry(toolId: string): ToolOfflineEntry | null {
    return manifest.value ? findManifestToolById(manifest.value, toolId) : null;
  }

  function getToolState(toolId: string): ToolOfflineProgress {
    return toolStates.value[toolId] ?? IDLE_PROGRESS;
  }

  async function inspectCachedTools(loaded: OfflineAssetsManifest): Promise<void> {
    if (isDisposed()) return;
    const allTools = getAllManifestTools(loaded);
    if (allTools.length === 0) return;
    const cachedIds = await getCachedToolIds(allTools);
    if (isDisposed()) return;
    const updates: Record<string, ToolOfflineProgress> = {};
    for (const tool of allTools) {
      if (toolStates.value[tool.toolId]?.state === 'running') continue;
      if (cachedIds.has(tool.toolId)) {
        const total = tool.assets.length + 1;
        updates[tool.toolId] = { state: 'ready', done: total, total };
      }
    }
    if (Object.keys(updates).length > 0) {
      toolStates.value = { ...toolStates.value, ...updates };
    }
    if (
      standardState.value === 'idle' &&
      loaded.standard.tools.length > 0 &&
      loaded.standard.tools.every((entry) => toolStates.value[entry.toolId]?.state === 'ready')
    ) {
      standardState.value = 'ready';
    }
  }

  async function ensureLoaded(): Promise<OfflineAssetsManifest | null> {
    if (manifest.value) return manifest.value;
    if (loadPromise) return loadPromise;

    manifestState.value = 'loading';
    loadPromise = (async () => {
      try {
        const loaded = await fetchOfflineAssetsManifest();
        manifest.value = loaded;
        manifestState.value = 'ready';
        await inspectCachedTools(loaded);
        return loaded;
      } catch {
        manifestState.value = isOnline.value ? 'error' : 'idle';
        return null;
      } finally {
        loadPromise = null;
      }
    })();

    return loadPromise;
  }

  async function downloadTool(toolId: string): Promise<void> {
    const loaded = manifest.value ?? (await ensureLoaded());
    if (!loaded) {
      setToolState(toolId, { state: 'error', done: 0, total: 0 });
      return;
    }
    const tool = findManifestToolById(loaded, toolId);
    if (!tool) return;

    toolAbortCtrls.get(toolId)?.abort();
    const ctrl = new AbortController();
    toolAbortCtrls.set(toolId, ctrl);
    const totalCount = tool.assets.length + 1;
    setToolState(toolId, { state: 'running', done: 0, total: totalCount });

    try {
      await warmUpTool(tool, {
        signal: ctrl.signal,
        onProgress: ({ completed, total }) => {
          setToolState(toolId, { state: 'running', done: completed, total });
        },
      });
      setToolState(toolId, { state: 'ready', done: totalCount, total: totalCount });
      if (
        loaded.standard.tools.length > 0 &&
        loaded.standard.tools.every((entry) => toolStates.value[entry.toolId]?.state === 'ready')
      ) {
        standardState.value = 'ready';
      }
    } catch (error: unknown) {
      if (isAbortError(error)) {
        setToolState(toolId, { state: 'cancelled', done: 0, total: 0 });
      } else {
        setToolState(toolId, { state: 'error', done: 0, total: 0 });
      }
    } finally {
      if (toolAbortCtrls.get(toolId) === ctrl) {
        toolAbortCtrls.delete(toolId);
      }
    }
  }

  function cancelTool(toolId: string): void {
    toolAbortCtrls.get(toolId)?.abort();
  }

  async function downloadAllStandard(): Promise<void> {
    standardAbortCtrl?.abort();
    const ctrl = new AbortController();
    standardAbortCtrl = ctrl;
    standardState.value = 'running';
    standardDone.value = 0;
    standardTotal.value = 0;

    try {
      const loaded = manifest.value ?? (await fetchOfflineAssetsManifest({ signal: ctrl.signal }));
      manifest.value = loaded;
      manifestState.value = 'ready';
      const inspectPromise = inspectCachedTools(loaded);
      await warmUpStandardTools({
        manifest: loaded,
        signal: ctrl.signal,
        onProgress: ({ completed, total }) => {
          standardDone.value = completed;
          standardTotal.value = total;
        },
      });
      await inspectPromise;
      const updates: Record<string, ToolOfflineProgress> = { ...toolStates.value };
      for (const tool of loaded.standard.tools) {
        const total = tool.assets.length + 1;
        updates[tool.toolId] = { state: 'ready', done: total, total };
      }
      toolStates.value = updates;
      standardState.value = 'ready';
    } catch (error: unknown) {
      if (isAbortError(error)) {
        standardState.value = 'cancelled';
      } else {
        standardState.value = 'error';
      }
    } finally {
      if (standardAbortCtrl === ctrl) {
        standardAbortCtrl = null;
      }
    }
  }

  function cancelAllStandard(): void {
    standardAbortCtrl?.abort();
  }

  async function downloadAllHeavy(): Promise<void> {
    const loaded = manifest.value ?? (await ensureLoaded());
    const targets = loaded?.heavy ?? [];
    if (targets.length === 0) return;

    bulkHeavyAbortCtrl?.abort();
    const ctrl = new AbortController();
    bulkHeavyAbortCtrl = ctrl;
    bulkHeavyState.value = 'running';
    bulkHeavyDone.value = 0;
    bulkHeavyTotal.value = 0;

    try {
      await warmUpAllHeavyTools(targets, {
        signal: ctrl.signal,
        onProgress: ({ completed, total }) => {
          bulkHeavyDone.value = completed;
          bulkHeavyTotal.value = total;
        },
      });
      const updates: Record<string, ToolOfflineProgress> = { ...toolStates.value };
      for (const tool of targets) {
        const total = tool.assets.length + 1;
        updates[tool.toolId] = { state: 'ready', done: total, total };
      }
      toolStates.value = updates;
      bulkHeavyState.value = 'ready';
    } catch (error: unknown) {
      if (isAbortError(error)) {
        bulkHeavyState.value = 'cancelled';
      } else {
        bulkHeavyState.value = 'error';
      }
    } finally {
      if (bulkHeavyAbortCtrl === ctrl) {
        bulkHeavyAbortCtrl = null;
      }
    }
  }

  function cancelAllHeavy(): void {
    bulkHeavyAbortCtrl?.abort();
  }

  function cancelAll(): void {
    standardAbortCtrl?.abort();
    bulkHeavyAbortCtrl?.abort();
    for (const ctrl of toolAbortCtrls.values()) {
      ctrl.abort();
    }
    toolAbortCtrls.clear();
  }

  const onOnline = (): void => {
    isOnline.value = true;
    if (!manifest.value) {
      void ensureLoaded();
    }
  };
  const onOffline = (): void => {
    isOnline.value = false;
  };
  const onPageHide = (): void => {
    disposed = true;
    cancelAll();
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('pagehide', onPageHide);
  }

  return {
    store: {
      manifest,
      manifestState,
      isOnline,
      standardState,
      standardDone,
      standardTotal,
      bulkHeavyState,
      bulkHeavyDone,
      bulkHeavyTotal,
      toolStates,
      standardTools,
      heavyTools,
      standardToolCount,
      standardTotalBytes,
      heavyTotalBytes,
      allStandardReady,
      allHeavyReady,
      ensureLoaded,
      getToolEntry,
      getToolState,
      downloadTool,
      cancelTool,
      downloadAllStandard,
      cancelAllStandard,
      downloadAllHeavy,
      cancelAllHeavy,
      cancelAll,
    },
    cleanup() {
      disposed = true;
      cancelAll();
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
        window.removeEventListener('pagehide', onPageHide);
      }
    },
  };
}

const storesByApp = new WeakMap<App, OfflineStore>();

/**
 * Returns the app-scoped reactive offline download store (SSR-safe & test-isolated via WeakMap).
 */
export function useOfflineStore(): OfflineStore {
  const app = getCurrentInstance()?.appContext.app;
  if (!app) {
    return createOfflineStore().store;
  }
  let store = storesByApp.get(app);
  if (!store) {
    const created = createOfflineStore();
    store = created.store;
    storesByApp.set(app, store);
    app.onUnmount(created.cleanup);
  }
  return store;
}
