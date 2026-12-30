import { computed, onBeforeUnmount, onMounted, ref, type ComputedRef, type Ref } from 'vue';
import {
  ensureHeavyAssetsCached,
  getHeavyAssetsTotalBytes,
  HeavyAssetLoadError,
  isHeavyAssetSetCached,
  subscribeAssetCacheChanges,
  type HeavyAssetDescriptor,
  type HeavyAssetLoadState,
} from '@tools/core';

export interface UseHeavyAssetsOptions {
  readonly isOffline?: () => boolean;
  readonly fallbackErrorMessage?: string;
  readonly checkOnMount?: boolean;
  readonly cacheStorage?: CacheStorage;
  readonly fetchImpl?: typeof fetch;
}

export interface UseHeavyAssetsController {
  readonly state: Ref<HeavyAssetLoadState>;
  readonly progress: Ref<number | null>;
  readonly errorMessage: Ref<string>;
  readonly totalBytes: ComputedRef<number>;
  readonly checkCache: () => Promise<boolean>;
  readonly download: (opts?: { readonly forceRefresh?: boolean }) => Promise<boolean>;
  readonly cancel: () => void;
  readonly markOfflineUncached: (message?: string) => void;
  readonly markError: (message: string) => void;
}

const defaultIsOffline = (): boolean => typeof navigator !== 'undefined' && !navigator.onLine;

export function useHeavyAssets(
  descriptors: readonly HeavyAssetDescriptor[],
  options: UseHeavyAssetsOptions = {},
): UseHeavyAssetsController {
  const isOffline = options.isOffline ?? defaultIsOffline;
  const fallbackMsg =
    options.fallbackErrorMessage ?? 'Could not download offline assets. Connect and retry.';

  const state = ref<HeavyAssetLoadState>('idle');
  const progress = ref<number | null>(null);
  const errorMessage = ref('');
  const totalBytes = computed(() => getHeavyAssetsTotalBytes(descriptors));
  let abortCtrl: AbortController | null = null;
  let opSeq = 0;

  const idleState = (): HeavyAssetLoadState => (isOffline() ? 'offline-uncached' : 'idle');

  async function checkCache(): Promise<boolean> {
    if (state.value === 'downloading') return false;
    const seq = ++opSeq;
    try {
      const cached = await isHeavyAssetSetCached(descriptors, {
        cacheStorage: options.cacheStorage,
      });
      if (seq !== opSeq) return cached;
      state.value = cached ? 'ready' : idleState();
      if (cached) errorMessage.value = '';
      return cached;
    } catch {
      if (seq === opSeq) state.value = idleState();
      return false;
    }
  }

  async function download(opts: { readonly forceRefresh?: boolean } = {}): Promise<boolean> {
    if (!opts.forceRefresh && state.value === 'ready') return true;
    if (!opts.forceRefresh && state.value === 'downloading') return false;

    abortCtrl?.abort();
    opSeq += 1;
    const ctrl = new AbortController();
    abortCtrl = ctrl;
    state.value = 'downloading';
    progress.value = 0;
    errorMessage.value = '';

    try {
      await ensureHeavyAssetsCached(descriptors, {
        cacheStorage: options.cacheStorage,
        fetchImpl: options.fetchImpl,
        isOffline,
        signal: ctrl.signal,
        forceRefresh: opts.forceRefresh,
        onProgress: (p) => {
          if (abortCtrl === ctrl) progress.value = Math.round(p.ratio * 100);
        },
      });
      if (abortCtrl !== ctrl) return false;
      state.value = 'ready';
      progress.value = 100;
      return true;
    } catch (error: unknown) {
      if (abortCtrl !== ctrl) return false;
      progress.value = null;
      if (error instanceof HeavyAssetLoadError && error.code === 'ABORTED') {
        state.value = idleState();
      } else if (error instanceof HeavyAssetLoadError && error.code === 'OFFLINE_UNCACHED') {
        state.value = 'offline-uncached';
      } else {
        state.value = 'error';
        errorMessage.value = error instanceof HeavyAssetLoadError ? error.message : fallbackMsg;
      }
      return false;
    } finally {
      if (abortCtrl === ctrl) abortCtrl = null;
    }
  }

  function cancel(): void {
    opSeq += 1;
    abortCtrl?.abort();
    abortCtrl = null;
    if (state.value === 'downloading') {
      state.value = idleState();
      progress.value = null;
    }
  }

  let unsub: (() => void) | null = null;
  const urls = new Set(descriptors.map((d) => d.url));

  onMounted(() => {
    unsub = subscribeAssetCacheChanges((url) => {
      if (state.value !== 'downloading' && (url === undefined || urls.has(url))) void checkCache();
    });
    if (options.checkOnMount !== false) void checkCache();
  });

  onBeforeUnmount(() => {
    unsub?.();
    unsub = null;
    cancel();
  });

  return {
    state,
    progress,
    errorMessage,
    totalBytes,
    checkCache,
    download,
    cancel,
    markOfflineUncached(msg) {
      state.value = 'offline-uncached';
      if (msg !== undefined) errorMessage.value = msg;
    },
    markError(msg) {
      state.value = 'error';
      errorMessage.value = msg;
    },
  };
}
