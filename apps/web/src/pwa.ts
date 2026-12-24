import { computed, inject, ref, type ComputedRef, type InjectionKey } from 'vue';
import type { ShellStatus } from '@suite/ui';

export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export interface PwaState {
  readonly status: ComputedRef<ShellStatus>;
  readonly canInstall: ComputedRef<boolean>;
  readonly reloadForUpdate: () => Promise<void>;
  readonly promptInstall: () => Promise<void>;
  readonly start: () => void;
}

export const PWA_STATE_KEY: InjectionKey<PwaState> = Symbol('suite-pwa-state');

function isBeforeInstallPromptEvent(event: Event): event is BeforeInstallPromptEvent {
  return (
    'prompt' in event &&
    typeof event.prompt === 'function' &&
    'userChoice' in event &&
    event.userChoice instanceof Promise
  );
}

/**
 * Creates an app-scoped PWA & connectivity state instance (SSR-safe for vite-ssg).
 */
export function createPwaState(): PwaState {
  const isOnline = ref(true);
  const isSwReady = ref(false);
  const needRefresh = ref(false);
  const deferredInstallPrompt = ref<BeforeInstallPromptEvent | null>(null);

  let registration: ServiceWorkerRegistration | null = null;
  let started = false;

  const status = computed<ShellStatus>(() => {
    if (needRefresh.value) {
      return 'update-available';
    }
    if (!isOnline.value && isSwReady.value) {
      return 'offline-ready';
    }
    return 'idle';
  });

  const canInstall = computed(() => deferredInstallPrompt.value !== null);

  async function reloadForUpdate(): Promise<void> {
    if (typeof window === 'undefined') return;
    const waiting = registration?.waiting;
    if (waiting && 'serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener(
        'controllerchange',
        () => {
          window.location.reload();
        },
        { once: true },
      );
      waiting.postMessage({ type: 'SKIP_WAITING' }, []);
      return;
    }
    window.location.reload();
  }

  async function promptInstall(): Promise<void> {
    const promptEvent = deferredInstallPrompt.value;
    if (!promptEvent) {
      return;
    }
    await promptEvent.prompt();
    await promptEvent.userChoice;
    deferredInstallPrompt.value = null;
  }

  function start(): void {
    if (started || typeof window === 'undefined') {
      return;
    }
    started = true;

    isOnline.value = navigator.onLine;

    window.addEventListener('online', () => {
      isOnline.value = true;
    });

    window.addEventListener('offline', () => {
      isOnline.value = false;
    });

    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      if (isBeforeInstallPromptEvent(event)) {
        deferredInstallPrompt.value = event;
      }
    });

    window.addEventListener('appinstalled', () => {
      deferredInstallPrompt.value = null;
    });

    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker.ready.then(() => {
        isSwReady.value = true;
      });

      if (import.meta.env.PROD) {
        void navigator.serviceWorker
          .register('/sw.js')
          .then((reg) => {
            registration = reg;
            if (reg.waiting) {
              needRefresh.value = true;
            }
            reg.addEventListener('updatefound', () => {
              const installing = reg.installing;
              if (!installing) return;
              installing.addEventListener('statechange', () => {
                if (installing.state !== 'installed') return;
                if (navigator.serviceWorker.controller) {
                  needRefresh.value = true;
                } else {
                  isSwReady.value = true;
                }
              });
            });
          })
          .catch(() => {
            // Registration can be blocked in private/sandboxed contexts; degrade quietly.
          });
      }
    }
  }

  return {
    status,
    canInstall,
    reloadForUpdate,
    promptInstall,
    start,
  };
}

export function usePwaState(): PwaState {
  const state = inject(PWA_STATE_KEY);
  if (!state) {
    throw new Error('usePwaState() called without PWA_STATE_KEY provided on the Vue app.');
  }
  return state;
}
