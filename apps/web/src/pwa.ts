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

/**
 * Creates an app-scoped PWA & connectivity state instance (SSR-safe for vite-ssg).
 */
export function createPwaState(): PwaState {
  const isOnline = ref(true);
  const isSwReady = ref(false);
  const needRefresh = ref(false);
  const deferredInstallPrompt = ref<BeforeInstallPromptEvent | null>(null);
  const offlineUi = shallowRef<typeof OfflineUiModule | null>(null);

  let updateServiceWorkerFn: ((reloadPage?: boolean) => Promise<void>) | null = null;
  let started = false;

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

  async function reloadForUpdate(): Promise<void> {
    if (updateServiceWorkerFn) {
      await updateServiceWorkerFn(true);
    } else if (typeof window !== 'undefined') {
      window.location.reload();
    }
  }

  async function promptInstall(): Promise<void> {
    const promptEvent = deferredInstallPrompt.value;
    if (!promptEvent) return;
    await promptEvent.prompt();
    await promptEvent.userChoice;
    deferredInstallPrompt.value = null;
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

    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker.ready.then(() => {
        isSwReady.value = true;
      });
      void import('virtual:pwa-register').then(({ registerSW }) => {
        updateServiceWorkerFn = registerSW({
          immediate: true,
          onNeedRefresh: () => {
            needRefresh.value = true;
          },
          onOfflineReady: () => {
            isSwReady.value = true;
          },
        });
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
