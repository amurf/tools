import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { createPwaState } from './pwa.ts';

interface FakeWorker extends EventTarget {
  state: string;
  postMessage: ReturnType<typeof vi.fn>;
}

function makeFakeWorker(initialState: string): FakeWorker {
  const target = new EventTarget();
  return Object.assign(target, {
    state: initialState,
    postMessage: vi.fn(),
  });
}

function setupServiceWorkerEnv(
  initialWorker: FakeWorker | null,
  initialController: FakeWorker | null,
) {
  const swContainer = new EventTarget();
  let controller = initialController;
  const regTarget = new EventTarget();
  const fakeReg = Object.assign(regTarget, {
    installing: initialWorker,
    waiting: null as FakeWorker | null,
    active: null as FakeWorker | null,
  });

  const register = vi.fn(async () => fakeReg);
  Object.defineProperty(swContainer, 'ready', { value: Promise.resolve(fakeReg) });
  Object.defineProperty(swContainer, 'register', { value: register });
  Object.defineProperty(swContainer, 'controller', {
    get: () => controller,
  });

  const reloadSpy = vi.fn();
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: swContainer,
  });
  Object.defineProperty(navigator, 'onLine', {
    configurable: true,
    get: () => false,
  });
  vi.stubGlobal('location', { reload: reloadSpy });

  return {
    swContainer,
    fakeReg,
    register,
    reloadSpy,
    setController(next: FakeWorker | null) {
      controller = next;
    },
  };
}

const origServiceWorkerDesc = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
const origOnLineDesc = Object.getOwnPropertyDescriptor(navigator, 'onLine');

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  if (origServiceWorkerDesc) {
    Object.defineProperty(navigator, 'serviceWorker', origServiceWorkerDesc);
  } else {
    Reflect.deleteProperty(navigator, 'serviceWorker');
  }
  if (origOnLineDesc) {
    Object.defineProperty(navigator, 'onLine', origOnLineDesc);
  } else {
    Reflect.deleteProperty(navigator, 'onLine');
  }
});

describe('createPwaState (native Service Worker registration)', () => {
  it('tracks offline-ready on initial install and update-available + SKIP_WAITING reload on update', async () => {
    const installing = makeFakeWorker('installing');
    const env = setupServiceWorkerEnv(installing, null);

    const pwa = createPwaState({ registerSw: true });
    pwa.start();
    await vi.waitFor(() => {
      expect(env.register).toHaveBeenCalledWith('/sw.js', { scope: '/' });
    });

    // First install (no existing controller) -> offline-ready when offline
    installing.state = 'installed';
    installing.dispatchEvent(new Event('statechange'));
    expect(pwa.status.value).toBe('offline-ready');

    // Subsequent update (controller exists) -> update-available
    env.setController(makeFakeWorker('activated'));
    const nextWorker = makeFakeWorker('installing');
    env.fakeReg.installing = nextWorker;
    env.fakeReg.waiting = nextWorker;
    env.fakeReg.dispatchEvent(new Event('updatefound'));
    nextWorker.state = 'installed';
    nextWorker.dispatchEvent(new Event('statechange'));
    expect(pwa.status.value).toBe('update-available');

    // Trigger reloadForUpdate -> posts SKIP_WAITING and reloads on controllerchange
    await pwa.reloadForUpdate();
    expect(nextWorker.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    expect(env.reloadSpy).not.toHaveBeenCalled();

    env.swContainer.dispatchEvent(new Event('controllerchange'));
    expect(env.reloadSpy).toHaveBeenCalledTimes(1);
  });

  it('detects an already-installed worker immediately and falls back to reload if waiting becomes redundant', async () => {
    const alreadyInstalled = makeFakeWorker('installed');
    const env = setupServiceWorkerEnv(alreadyInstalled, makeFakeWorker('activated'));
    env.fakeReg.waiting = alreadyInstalled;

    const pwa = createPwaState({ registerSw: true, reloadFallbackMs: 500 });
    pwa.start();
    await vi.waitFor(() => {
      expect(env.register).toHaveBeenCalledTimes(1);
    });
    expect(pwa.status.value).toBe('update-available');

    await pwa.reloadForUpdate();
    expect(alreadyInstalled.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });

    alreadyInstalled.state = 'redundant';
    alreadyInstalled.dispatchEvent(new Event('statechange'));
    expect(env.reloadSpy).toHaveBeenCalledTimes(1);
  });
});
