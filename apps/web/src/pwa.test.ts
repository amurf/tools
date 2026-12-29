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

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('createPwaState (native Service Worker registration)', () => {
  it('tracks offline-ready on initial install and update-available + SKIP_WAITING reload on update', async () => {
    const swContainer = new EventTarget();
    let controller: FakeWorker | null = null;
    const installing = makeFakeWorker('installing');
    const regTarget = new EventTarget();
    const fakeReg = Object.assign(regTarget, {
      installing,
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

    const pwa = createPwaState({ registerSw: true });
    pwa.start();
    await vi.waitFor(() => {
      expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/' });
    });

    // First install (no existing controller) -> offline-ready when offline
    installing.state = 'installed';
    installing.dispatchEvent(new Event('statechange'));
    expect(pwa.status.value).toBe('offline-ready');

    // Subsequent update (controller exists) -> update-available
    controller = makeFakeWorker('activated');
    const nextWorker = makeFakeWorker('installing');
    fakeReg.installing = nextWorker;
    fakeReg.waiting = nextWorker;
    fakeReg.dispatchEvent(new Event('updatefound'));
    nextWorker.state = 'installed';
    nextWorker.dispatchEvent(new Event('statechange'));
    expect(pwa.status.value).toBe('update-available');

    // Trigger reloadForUpdate -> posts SKIP_WAITING and reloads on controllerchange
    await pwa.reloadForUpdate();
    expect(nextWorker.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    expect(reloadSpy).not.toHaveBeenCalled();

    swContainer.dispatchEvent(new Event('controllerchange'));
    expect(reloadSpy).toHaveBeenCalledTimes(1);
  });
});
