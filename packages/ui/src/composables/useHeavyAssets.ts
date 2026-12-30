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

function defaultIsOffline(): boolean {
  return typeof navigator !== 'undefined' && !navigator.onLine;
}

/**
 * Shared reactive controller for Heavy Asset cache status, download progress,
 * cancellation, and consistent offline recovery across Heavy Asset Tools (`/bg`, `/ocr`).
 */
export function useHeavyAssets(
  descriptors: readonly HeavyAssetDescriptor[],
  options: UseHeavyAssetsOptions = {},
): UseHeavyAssetsController {
  const isOffline = options.isOffline ?? defaultIsOffline;
  const fallbackErrorMessage =
    options.fallbackErrorMessage ?? 'Could not download offline assets. Connect and retry.';

  const state = ref<HeavyAssetLoadState>('idle');
  const progress = ref<number | null>(null);
  const errorMessage = ref('');
  const totalBytes = computed(() => getHeavyAssetsTotalBytes(descriptors));
  let abortCtrl: AbortController | null = null;
  let opSeq = 0;

  function idleOrOfflineState(): HeavyAssetLoadState {
    return isOffline() ? 'offline-uncached' : 'idle';
  }

  async function checkCache(): Promise<boolean> {
    if (state.value === 'downloading') return false;
    const seq = ++opSeq;
    try {
      const cached = await isHeavyAssetSetCached(descriptors, {
        cacheStorage: options.cacheStorage,
      });
      if (seq !== opSeq) return cached;
      if (cached) {
        state.value = 'ready';
        errorMessage.value = '';
        return true;
      }
      state.value = idleOrOfflineState();
      return false;
    } catch {
      if (seq !== opSeq) return false;
      state.value = idleOrOfflineState();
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
          if (abortCtrl === ctrl) {
            progress.value = Math.round(p.ratio * 100);
          }
        },
      });
      if (abortCtrl !== ctrl) return false;
      state.value = 'ready';
      progress.value = 100;
      return true;
    } catch (error: unknown) {
      if (abortCtrl !== ctrl) return false;
      progress.value = null;
      if (error instanceof HeavyAssetLoadError) {
        if (error.code === 'ABORTED') {
          state.value = idleOrOfflineState();
        } else if (error.code === 'OFFLINE_UNCACHED') {
          state.value = 'offline-uncached';
        } else {
          state.value = 'error';
          errorMessage.value = error.message;
        }
      } else {
        state.value = 'error';
        errorMessage.value = fallbackErrorMessage;
      }
      return false;
    } finally {
      if (abortCtrl === ctrl) {
        abortCtrl = null;
      }
    }
  }

  function cancel(): void {
    opSeq += 1;
    abortCtrl?.abort();
    abortCtrl = null;
    if (state.value === 'downloading') {
      state.value = idleOrOfflineState();
      progress.value = null;
    }
  }

  function markOfflineUncached(message?: string): void {
    state.value = 'offline-uncached';
    if (message !== undefined) {
      errorMessage.value = message;
    }
  }

  function markError(message: string): void {
    state.value = 'error';
    errorMessage.value = message;
  }

  let unsubscribeCacheChanges: (() => void) | null = null;
  const descriptorUrls = new Set(descriptors.map((item) => item.url));

  onMounted(() => {
    unsubscribeCacheChanges = subscribeAssetCacheChanges((url) => {
      if (state.value === 'downloading') return;
      if (url === undefined || descriptorUrls.has(url)) {
        void checkCache();
      }
    });
    if (options.checkOnMount !== false) {
      void checkCache();
    }
  });

  onBeforeUnmount(() => {
    unsubscribeCacheChanges?.();
    unsubscribeCacheChanges = null;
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
    markOfflineUncached,
    markError,
  };
}
