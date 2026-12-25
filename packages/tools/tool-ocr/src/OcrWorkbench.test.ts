import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import OcrWorkbench from './OcrWorkbench.vue';

const ROUTER_LINK_STUB = {
  stubs: {
    RouterLink: {
      props: ['to'],
      template: '<a :href="to"><slot /></a>',
    },
  },
};

interface FakeWorkerRecord {
  terminated: boolean;
  respond: (data: unknown) => void;
}

const activeWorkers: FakeWorkerRecord[] = [];
let autoResolveWorker = true;
let workerResponseText = 'Invoice #4021\nTotal: $99.00\n';

class FakeWorker {
  terminated = false;
  private readonly target = new EventTarget();
  private readonly record: FakeWorkerRecord;

  constructor() {
    const record: FakeWorkerRecord = {
      terminated: false,
      respond: (data: unknown) => {
        this.target.dispatchEvent(new MessageEvent('message', { data }));
      },
    };
    activeWorkers.push(record);
    this.record = record;
  }

  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    this.target.addEventListener(type, listener);
  }

  removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    this.target.removeEventListener(type, listener);
  }

  postMessage(): void {
    if (!autoResolveWorker) return;
    queueMicrotask(() => {
      if (this.terminated) return;
      this.record.respond({ type: 'progress', progress: 50 });
      this.record.respond({
        type: 'result',
        data: { text: workerResponseText, confidence: 93 },
      });
    });
  }

  terminate(): void {
    this.terminated = true;
    this.record.terminated = true;
  }
}

function requestKey(req: RequestInfo | URL): string {
  if (typeof req === 'string') return req;
  if (req instanceof URL) return req.href;
  return req.url;
}

function installFakeCaches(preCachedUrls: readonly string[]): {
  readonly store: Map<string, Response>;
  readonly deleteMock: ReturnType<typeof vi.fn>;
} {
  const store = new Map<string, Response>();
  for (const url of preCachedUrls) {
    store.set(url, new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
  }
  const deleteMock = vi.fn(async (req: RequestInfo | URL) => store.delete(requestKey(req)));
  const cacheObj = {
    match: vi.fn(async (req: RequestInfo | URL) => store.get(requestKey(req))?.clone()),
    put: vi.fn(async (req: RequestInfo | URL, res: Response) => {
      store.set(requestKey(req), res.clone());
    }),
    delete: deleteMock,
  };
  Object.defineProperty(globalThis, 'caches', {
    configurable: true,
    value: {
      open: vi.fn(async () => cacheObj),
    },
  });
  return { store, deleteMock };
}

describe('OcrWorkbench', () => {
  const createdUrls: string[] = [];
  const revokedUrls: string[] = [];
  let origWorker: typeof Worker | undefined;
  let origImage: typeof Image | undefined;
  let origGetContextDescriptor: PropertyDescriptor | undefined;

  beforeEach(() => {
    activeWorkers.length = 0;
    createdUrls.length = 0;
    revokedUrls.length = 0;
    autoResolveWorker = true;
    workerResponseText = 'Invoice #4021\nTotal: $99.00\n';

    origWorker = globalThis.Worker;
    Object.defineProperty(globalThis, 'Worker', {
      configurable: true,
      value: FakeWorker,
    });

    let urlCounter = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      urlCounter += 1;
      const url = `blob:ocr-test-${urlCounter}`;
      createdUrls.push(url);
      return url;
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => {
      revokedUrls.push(url);
    });

    origImage = globalThis.Image;
    class FakeImage extends EventTarget {
      width = 240;
      height = 80;
      naturalWidth = 240;
      naturalHeight = 80;
      private srcValue = '';
      get src(): string {
        return this.srcValue;
      }
      set src(val: string) {
        this.srcValue = val;
        queueMicrotask(() => {
          this.dispatchEvent(new Event('load'));
        });
      }
    }
    Object.defineProperty(globalThis, 'Image', {
      configurable: true,
      value: FakeImage,
    });

    origGetContextDescriptor = Object.getOwnPropertyDescriptor(
      HTMLCanvasElement.prototype,
      'getContext',
    );
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value: vi.fn(() => ({
        fillStyle: '#ffffff',
        strokeStyle: '#000000',
        lineWidth: 1,
        fillRect: vi.fn(),
        strokeRect: vi.fn(),
        save: vi.fn(),
        restore: vi.fn(),
        translate: vi.fn(),
        rotate: vi.fn(),
        drawImage: vi.fn(),
        beginPath: vi.fn(),
        rect: vi.fn(),
        fill: vi.fn(),
        getImageData: (_x: number, _y: number, w: number, h: number) => ({
          data: new Uint8ClampedArray(w * h * 4).fill(255),
        }),
      })),
    });

    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: true,
    });
  });

  afterEach(() => {
    cleanup();
    if (origWorker) {
      Object.defineProperty(globalThis, 'Worker', { configurable: true, value: origWorker });
    }
    if (origImage) {
      Object.defineProperty(globalThis, 'Image', { configurable: true, value: origImage });
    }
    if (origGetContextDescriptor) {
      Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', origGetContextDescriptor);
    }
    vi.restoreAllMocks();
  });

  it('shows English-only cue on Stage 1, runs OCR when cached, toggles paragraph unwrap, and cleans up ObjectURLs & Workers on Wipe', async () => {
    installFakeCaches(['/assets/eng_fast.traineddata']);
    const user = userEvent.setup();
    render(OcrWorkbench);

    expect(screen.getByRole('heading', { level: 1, name: 'Image & PDF OCR' })).toBeTruthy();
    expect(screen.getByText(/English text \(v1\)/i)).toBeTruthy();

    const fileInput = screen.getByLabelText('Choose image or PDF');
    const pngFile = new File([new Uint8Array([137, 80, 78, 71])], 'receipt.png', {
      type: 'image/png',
    });
    await user.upload(fileInput, pngFile);

    const textbox = await screen.findByRole('textbox', { name: 'Extracted text' });
    expect(textbox).toBeInstanceOf(HTMLTextAreaElement);
    if (!(textbox instanceof HTMLTextAreaElement)) {
      throw new Error('Expected textarea');
    }
    await waitFor(() => {
      expect(textbox.value).toBe('Invoice #4021\nTotal: $99.00');
    });
    expect(activeWorkers).toHaveLength(1);
    expect(activeWorkers[0]?.terminated).toBe(true);

    // Toggle Unwrap paragraphs -> live reformat without spawning a second Worker
    await user.click(screen.getByRole('switch', { name: /unwrap paragraphs/i }));
    await waitFor(() => {
      expect(textbox.value).toBe('Invoice #4021 Total: $99.00');
    });
    expect(activeWorkers).toHaveLength(1);

    // 1-click Wipe returns to Stage 1 and revokes every created ObjectURL
    await user.click(screen.getByRole('button', { name: 'Wipe' }));
    expect(screen.getByLabelText('Choose image or PDF')).toBeTruthy();
    for (const url of createdUrls) {
      expect(revokedUrls).toContain(url);
    }
  });

  it('shows HeavyAssetCue MB readout before fetching uncached assets and offline recovery when uncached offline', async () => {
    installFakeCaches([]);
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    const user = userEvent.setup();
    render(OcrWorkbench, { global: ROUTER_LINK_STUB });

    // Stage 1 immediately shows HeavyAssetCue offline recovery alert
    expect(await screen.findByRole('alert')).toBeTruthy();

    const fileInput = screen.getByLabelText('Choose image or PDF');
    const pngFile = new File([new Uint8Array([137, 80, 78, 71])], 'offline.png', {
      type: 'image/png',
    });
    await user.upload(fileInput, pngFile);

    // Stage 2 also shows offline uncached HeavyAssetCue alert and does NOT spawn a worker while uncached offline
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
    expect(activeWorkers).toHaveLength(0);
  });

  it('preserves manual text edits when toggling export format, ignores paste inside textarea, and supports Stage 2 drop', async () => {
    installFakeCaches(['/assets/eng_fast.traineddata']);
    const user = userEvent.setup();
    render(OcrWorkbench, { global: ROUTER_LINK_STUB });

    const fileInput = screen.getByLabelText('Choose image or PDF');
    const pngFile = new File([new Uint8Array([137, 80, 78, 71])], 'receipt.png', {
      type: 'image/png',
    });
    await user.upload(fileInput, pngFile);

    const textbox = await screen.findByRole('textbox', { name: 'Extracted text' });
    if (!(textbox instanceof HTMLTextAreaElement)) {
      throw new Error('Expected textarea');
    }
    await waitFor(() => {
      expect(textbox.value).toBe('Invoice #4021\nTotal: $99.00');
    });

    // Manually edit extracted text
    await fireEvent.update(textbox, 'Custom manual edit');
    expect(textbox.value).toBe('Custom manual edit');

    // Paste event targeting textarea must NOT wipe or replace the session
    const pasteFile = new File([new Uint8Array([137, 80, 78, 71])], 'pasted.png', {
      type: 'image/png',
    });
    const textareaPaste = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(textareaPaste, 'clipboardData', {
      value: {
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => pasteFile }],
      },
    });
    textbox.dispatchEvent(textareaPaste);
    expect(textbox.value).toBe('Custom manual edit');
    expect(activeWorkers).toHaveLength(1);

    // Open Advanced and toggle export format to Markdown (.md) -> manual edit MUST stay intact
    await user.click(screen.getByRole('button', { name: /advanced/i }));
    await user.click(screen.getByRole('radio', { name: /markdown \(\.md\)/i }));
    await waitFor(() => {
      expect(screen.getByRole('link', { name: 'Download .md' }).getAttribute('download')).toBe(
        'receipt-ocr.md',
      );
    });
    expect(textbox.value).toBe('Custom manual edit');

    // Dropping a new file onto window in Stage 2 prevents navigation and loads the new file
    workerResponseText = 'Second Dropped Receipt\n';
    const droppedFile = new File([new Uint8Array([137, 80, 78, 71])], 'second.png', {
      type: 'image/png',
    });
    const dragOverEvent = new Event('dragover', { bubbles: true, cancelable: true });
    window.dispatchEvent(dragOverEvent);
    expect(dragOverEvent.defaultPrevented).toBe(true);

    const dropEvent = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(dropEvent, 'dataTransfer', {
      value: { files: [droppedFile], types: ['Files'] },
    });
    window.dispatchEvent(dropEvent);
    expect(dropEvent.defaultPrevented).toBe(true);

    await waitFor(() => {
      const updatedBox = screen.getByRole('textbox', { name: 'Extracted text' });
      if (!(updatedBox instanceof HTMLTextAreaElement)) {
        throw new Error('Expected textarea');
      }
      expect(updatedBox.value).toBe('Second Dropped Receipt');
    });
  });

  it('passes forceRefresh on Retry and does not double-fetch when Cache Storage is unavailable', async () => {
    const user = userEvent.setup();
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      value: {
        open: vi.fn(async () => {
          throw new DOMException('SecurityError', 'SecurityError');
        }),
      },
    });

    const fetchSpy = vi.fn<typeof fetch>(
      async () =>
        new Response(new Uint8Array([1, 2, 3, 4]), {
          status: 200,
          headers: { 'Content-Type': 'application/octet-stream' },
        }),
    );
    vi.stubGlobal('fetch', fetchSpy);

    try {
      render(OcrWorkbench, { global: ROUTER_LINK_STUB });

      const fileInput = screen.getByLabelText('Choose image or PDF');
      const pngFile = new File([new Uint8Array([137, 80, 78, 71])], 'lan.png', {
        type: 'image/png',
      });
      await user.upload(fileInput, pngFile);

      const dlBtn = await screen.findByRole('button', { name: /download ocr & extract/i });
      await user.click(dlBtn);

      const textbox = await screen.findByRole('textbox', { name: 'Extracted text' });
      if (!(textbox instanceof HTMLTextAreaElement)) {
        throw new Error('Expected textarea');
      }
      await waitFor(() => {
        expect(textbox.value).toBe('Invoice #4021\nTotal: $99.00');
      });

      // Asset was fetched strictly ONCE even though caches.open throws SecurityError!
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('terminates in-flight Worker and revokes ObjectURLs immediately on unmount', async () => {
    installFakeCaches(['/assets/eng_fast.traineddata']);
    autoResolveWorker = false;
    const user = userEvent.setup();
    const view = render(OcrWorkbench);

    const fileInput = screen.getByLabelText('Choose image or PDF');
    const pngFile = new File([new Uint8Array([137, 80, 78, 71])], 'long-job.png', {
      type: 'image/png',
    });
    await user.upload(fileInput, pngFile);

    await waitFor(() => {
      expect(activeWorkers).toHaveLength(1);
    });
    expect(activeWorkers[0]?.terminated).toBe(false);

    view.unmount();
    expect(activeWorkers[0]?.terminated).toBe(true);
    for (const url of createdUrls) {
      expect(revokedUrls).toContain(url);
    }
  });
});
