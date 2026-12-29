import {
  computed,
  inject,
  ref,
  shallowRef,
  type ComputedRef,
  type InjectionKey,
  type ShallowRef,
} from 'vue';
import type { ShellStatus } from '@suite/ui';
import type * as OfflineUiModule from './offline-ui.ts';

export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export interface PwaState {
  readonly status: ComputedRef<ShellStatus>;
  readonly canInstall: ComputedRef<boolean>;
  readonly offlineUi: ShallowRef<typeof OfflineUiModule | null>;
  readonly loadOfflineUi: () => Promise<typeof OfflineUiModule | null>;
  readonly reloadForUpdate: () => Promise<void>;
  readonly promptInstall: () => Promise<void>;
  readonly start: () => void;
}

export const PWA_STATE_KEY: InjectionKey<PwaState> = Symbol('suite-pwa-state');

function isBeforeInstallPromptEvent(event: Event): event is BeforeInstallPromptEvent {
  return 'prompt' in event && typeof event.prompt === 'function' && 'userChoice' in event;
}

export interface CreatePwaStateOptions {
  readonly registerSw?: boolean;
  readonly reloadFallbackMs?: number;
}

/**
 * Creates an app-scoped PWA & connectivity state instance (SSR-safe for vite-ssg).
 * Uses native Service Worker APIs instead of workbox-window to save ~1.4 KB gz
 * and eliminate 2 chained startup network requests on initial load.
 */
export function createPwaState(options: CreatePwaStateOptions = {}): PwaState {
  const registerSw = options.registerSw ?? !import.meta.env.DEV;
  const reloadFallbackMs = options.reloadFallbackMs ?? 1500;
  const isOnline = ref(true);
  const isSwReady = ref(false);
  const needRefresh = ref(false);
  const deferredInstallPrompt = ref<BeforeInstallPromptEvent | null>(null);
  const offlineUi = shallowRef<typeof OfflineUiModule | null>(null);

  let registration: ServiceWorkerRegistration | null = null;
  let started = false;
  let reloading = false;

  async function loadOfflineUi(): Promise<typeof OfflineUiModule | null> {
    if (!offlineUi.value) {
      try {
        offlineUi.value = await import('./offline-ui.ts');
      } catch {
        return null;
      }
    }
    return offlineUi.value;
  }

  const status = computed<ShellStatus>(() =>
    needRefresh.value
      ? 'update-available'
      : !isOnline.value && isSwReady.value
        ? 'offline-ready'
        : 'idle',
  );

  const canInstall = computed(() => deferredInstallPrompt.value !== null);

  function triggerReloadOnce(): void {
    if (reloading || typeof window === 'undefined') return;
    reloading = true;
    window.location.reload();
  }

  async function reloadForUpdate(): Promise<void> {
    if (typeof window === 'undefined') return;
    const waiting = registration?.waiting;
    if (waiting && waiting.state !== 'redundant' && 'serviceWorker' in navigator) {
      const fallbackTimer = setTimeout(triggerReloadOnce, reloadFallbackMs);
      const finalize = (): void => {
        clearTimeout(fallbackTimer);
        triggerReloadOnce();
      };
      navigator.serviceWorker.addEventListener('controllerchange', finalize, { once: true });
      waiting.addEventListener('statechange', () => {
        if (waiting.state === 'redundant') {
          finalize();
        }
      });
      waiting.postMessage({ type: 'SKIP_WAITING' });
      return;
    }
    triggerReloadOnce();
  }

  async function promptInstall(): Promise<void> {
    const promptEvent = deferredInstallPrompt.value;
    if (!promptEvent) return;
    await promptEvent.prompt();
    await promptEvent.userChoice;
    deferredInstallPrompt.value = null;
  }

  function handleInstalledWorker(): void {
    if (navigator.serviceWorker.controller) {
      needRefresh.value = true;
    } else {
      isSwReady.value = true;
    }
  }

  function trackInstallingWorker(worker: ServiceWorker | null): void {
    if (!worker) return;
    if (worker.state === 'installed') {
      handleInstalledWorker();
      return;
    }
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed') {
        handleInstalledWorker();
      }
    });
  }

  function start(): void {
    if (started || typeof window === 'undefined') return;
    started = true;

    isOnline.value = navigator.onLine;
    const setOnline = (): void => {
      isOnline.value = navigator.onLine;
    };
    window.addEventListener('online', setOnline);
    window.addEventListener('offline', setOnline);
    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      if (isBeforeInstallPromptEvent(event)) deferredInstallPrompt.value = event;
    });
    window.addEventListener('appinstalled', () => {
      deferredInstallPrompt.value = null;
    });

    if ('serviceWorker' in navigator && registerSw) {
      void navigator.serviceWorker.ready.then(() => {
        isSwReady.value = true;
      });
      void navigator.serviceWorker
        .register('/sw.js', { scope: '/' })
        .then((reg) => {
          registration = reg;
          if (reg.waiting) {
            needRefresh.value = true;
          }
          trackInstallingWorker(reg.installing);
          reg.addEventListener('updatefound', () => {
            trackInstallingWorker(reg.installing);
          });
        })
        .catch(() => {
          // Ignore SW registration errors in restricted browsing contexts.
        });
    }
  }

  return {
    status,
    canInstall,
    offlineUi,
    loadOfflineUi,
    reloadForUpdate,
    promptInstall,
    start,
  };
}

export function usePwaState(): PwaState {
  const state = inject(PWA_STATE_KEY);
  if (!state) {
    throw new Error('Missing PWA_STATE_KEY');
  }
  return state;
}
