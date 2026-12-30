import { computed, inject, ref, shallowRef, type InjectionKey } from 'vue';
import type { ShellStatus } from '@tools/ui';
import type * as OfflineUiModule from './offline-ui.ts';

export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export type CreatePwaStateOptions = Readonly<{ registerSw?: boolean; reloadFallbackMs?: number }>;
export type PwaState = ReturnType<typeof createPwaState>;
export const PWA_STATE_KEY: InjectionKey<PwaState> = Symbol('tools-pwa-state');

const isInstallPromptEvent = (e: Event): e is BeforeInstallPromptEvent =>
  'prompt' in e && typeof e.prompt === 'function' && 'userChoice' in e;

export function createPwaState(options: CreatePwaStateOptions = {}) {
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

  const status = computed<ShellStatus>(() =>
    needRefresh.value
      ? 'update-available'
      : !isOnline.value && isSwReady.value
        ? 'offline-ready'
        : 'idle',
  );
  const canInstall = computed(() => deferredInstallPrompt.value !== null);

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

  function triggerReloadOnce(): void {
    if (reloading || typeof window === 'undefined') return;
    reloading = true;
    window.location.reload();
  }

  async function reloadForUpdate(): Promise<void> {
    if (typeof window === 'undefined') return;
    const waiting = registration?.waiting;
    if (!waiting || waiting.state === 'redundant' || !('serviceWorker' in navigator)) {
      triggerReloadOnce();
      return;
    }
    const timer = setTimeout(triggerReloadOnce, reloadFallbackMs);
    const finalize = (): void => {
      clearTimeout(timer);
      triggerReloadOnce();
    };
    navigator.serviceWorker.addEventListener('controllerchange', finalize, { once: true });
    waiting.addEventListener('statechange', () => {
      if (waiting.state === 'redundant') finalize();
    });
    waiting.postMessage({ type: 'SKIP_WAITING' });
  }

  async function promptInstall(): Promise<void> {
    const promptEvent = deferredInstallPrompt.value;
    if (!promptEvent) return;
    await promptEvent.prompt();
    await promptEvent.userChoice;
    deferredInstallPrompt.value = null;
  }

  const onInstalled = (): void => {
    if (navigator.serviceWorker.controller) needRefresh.value = true;
    else isSwReady.value = true;
  };
  const syncOnline = (): void => {
    isOnline.value = navigator.onLine;
  };

  function trackWorker(worker: ServiceWorker | null): void {
    if (!worker) return;
    if (worker.state === 'installed') onInstalled();
    else
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed') onInstalled();
      });
  }

  function start(): void {
    if (started || typeof window === 'undefined') return;
    started = true;
    syncOnline();
    window.addEventListener('online', syncOnline);
    window.addEventListener('offline', syncOnline);
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      if (isInstallPromptEvent(e)) deferredInstallPrompt.value = e;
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
          if (reg.waiting) needRefresh.value = true;
          trackWorker(reg.installing);
          reg.addEventListener('updatefound', () => trackWorker(reg.installing));
        })
        .catch(() => {});
    }
  }

  return { status, canInstall, offlineUi, loadOfflineUi, reloadForUpdate, promptInstall, start };
}

export function usePwaState(): PwaState {
  const state = inject(PWA_STATE_KEY);
  if (!state) throw new Error('Missing PWA_STATE_KEY');
  return state;
}
