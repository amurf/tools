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

function restoreProp(target: object, key: PropertyKey, desc: PropertyDescriptor | undefined): void {
  if (desc) {
    Object.defineProperty(target, key, desc);
  } else {
    Reflect.deleteProperty(target, key);
  }
}

describe('OcrWorkbench', () => {
  const createdUrls: string[] = [];
  const revokedUrls: string[] = [];
  let origWorkerDescriptor: PropertyDescriptor | undefined;
  let origImageDescriptor: PropertyDescriptor | undefined;
  let origCachesDescriptor: PropertyDescriptor | undefined;
  let origOnLineDescriptor: PropertyDescriptor | undefined;
  let origClipboardDescriptor: PropertyDescriptor | undefined;
  let origGetContextDescriptor: PropertyDescriptor | undefined;

  beforeEach(() => {
    activeWorkers.length = 0;
    createdUrls.length = 0;
    revokedUrls.length = 0;
    autoResolveWorker = true;
    workerResponseText = 'Invoice #4021\nTotal: $99.00\n';

    origWorkerDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
    origImageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'Image');
    origCachesDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'caches');
    origOnLineDescriptor = Object.getOwnPropertyDescriptor(navigator, 'onLine');
    origClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    origGetContextDescriptor = Object.getOwnPropertyDescriptor(
      HTMLCanvasElement.prototype,
      'getContext',
    );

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
    restoreProp(globalThis, 'Worker', origWorkerDescriptor);
    restoreProp(globalThis, 'Image', origImageDescriptor);
    restoreProp(globalThis, 'caches', origCachesDescriptor);
    restoreProp(navigator, 'onLine', origOnLineDescriptor);
    restoreProp(navigator, 'clipboard', origClipboardDescriptor);
    restoreProp(HTMLCanvasElement.prototype, 'getContext', origGetContextDescriptor);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('shows English-only cue on Stage 1, runs OCR when cached, toggles paragraph unwrap, and cleans up ObjectURLs & Workers on Reset', async () => {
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
    expect(textbox.className).toContain('text-sm');
    await waitFor(() => {
      expect(textbox.value).toBe('Invoice #4021\nTotal: $99.00');
    });
    expect(activeWorkers).toHaveLength(1);
    expect(activeWorkers[0]?.terminated).toBe(true);

    // Static Language | English (v1) inspector box is removed
    expect(screen.queryByText('Language')).toBeNull();
    expect(screen.queryByText('English (v1)')).toBeNull();

    // Re-run OCR is exposed directly in the main stage / action bar (outside the aside inspector)
    const rerunButton = screen.getByRole('button', { name: 'Re-run OCR' });
    const inspector = screen.getByRole('complementary', { name: 'OCR options' });
    expect(inspector.contains(rerunButton)).toBe(false);

    // Clicking Re-run OCR directly from the action bar runs OCR again
    workerResponseText = 'Re-run line\n';
    await user.click(rerunButton);
    await waitFor(() => {
      expect(textbox.value).toBe('Re-run line');
    });
    expect(activeWorkers).toHaveLength(2);

    // Toggle Unwrap paragraphs -> live reformat without spawning a third Worker
    workerResponseText = 'Invoice #4021\nTotal: $99.00\n';
    await user.click(screen.getByRole('button', { name: 'Re-run OCR' }));
    await waitFor(() => {
      expect(textbox.value).toBe('Invoice #4021\nTotal: $99.00');
    });
    await user.click(screen.getByRole('switch', { name: /unwrap paragraphs/i }));
    await waitFor(() => {
      expect(textbox.value).toBe('Invoice #4021 Total: $99.00');
    });
    expect(activeWorkers).toHaveLength(3);

    // 1-click Reset returns to Stage 1 and revokes every created ObjectURL
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(screen.getByLabelText('Choose image or PDF')).toBeTruthy();
    for (const url of createdUrls) {
      expect(revokedUrls).toContain(url);
    }
  });

  it('places Stage 1 HeavyAssetCue below FileDropzone with outline CTA, keeps primary in Stage 2, and handles offline recovery', async () => {
    installFakeCaches([]);
    const user = userEvent.setup();
    const onlineView = render(OcrWorkbench, { global: ROUTER_LINK_STUB });

    // Online uncached: Stage 1 HeavyAssetCue uses outline CTA and sits beneath FileDropzone
    const stage1DownloadBtn = await screen.findByRole('button', {
      name: /download ocr engine \(\d+\.\d{2} mb\)/i,
    });
    const stage1ChooseBtn = screen.getByRole('button', { name: 'Choose image or PDF' });
    expect(
      stage1ChooseBtn.compareDocumentPosition(stage1DownloadBtn) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(stage1DownloadBtn.className).toContain('bg-surface');
    expect(stage1DownloadBtn.className).not.toContain('bg-accent');
    expect(activeWorkers).toHaveLength(0);

    // Stage 2 HeavyAssetCue promotes CTA to primary
    const fileInput = screen.getByLabelText('Choose image or PDF');
    const pngFile = new File([new Uint8Array([137, 80, 78, 71])], 'stage2.png', {
      type: 'image/png',
    });
    await user.upload(fileInput, pngFile);
    const stage2DownloadBtn = await screen.findByRole('button', {
      name: /download ocr & extract \(\d+\.\d{2} mb\)/i,
    });
    expect(stage2DownloadBtn.className).toContain('bg-accent');
    onlineView.unmount();

    // Offline uncached: shows offline recovery alert + Retry and spawns zero workers
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    render(OcrWorkbench, { global: ROUTER_LINK_STUB });

    expect(await screen.findByRole('alert')).toBeTruthy();

    const offlineFileInput = screen.getByLabelText('Choose image or PDF');
    const offlinePng = new File([new Uint8Array([137, 80, 78, 71])], 'offline.png', {
      type: 'image/png',
    });
    await user.upload(offlineFileInput, offlinePng);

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
    const formatGroup = screen.getByRole('radiogroup', { name: 'Export format' });
    const fontGroup = screen.getByRole('radiogroup', { name: 'Text font' });
    expect(formatGroup.className).toContain('w-full');
    expect(fontGroup.className).toContain('w-full');

    await user.click(screen.getByRole('radio', { name: /markdown \(\.md\)/i }));
    await waitFor(() => {
      const downloadLink = screen.getByRole('link', { name: 'Download .md' });
      expect(downloadLink.getAttribute('download')).toBe('receipt-ocr.md');
      // Primary Copy text renders before secondary outline Download link
      const copyBtn = screen.getByRole('button', { name: /copy text/i });
      expect(
        copyBtn.compareDocumentPosition(downloadLink) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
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

  it('does not double-fetch when Cache Storage is unavailable and recovers cleanly on Retry', async () => {
    const user = userEvent.setup();
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      value: {
        open: vi.fn(async () => {
          throw new DOMException('SecurityError', 'SecurityError');
        }),
      },
    });

    let fetchAttempt = 0;
    const fetchSpy = vi.fn<typeof fetch>(async () => {
      fetchAttempt += 1;
      if (fetchAttempt === 1) {
        return new Response(null, { status: 503 });
      }
      return new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: { 'Content-Type': 'application/octet-stream' },
      });
    });
    vi.stubGlobal('fetch', fetchSpy);

    render(OcrWorkbench, { global: ROUTER_LINK_STUB });

    const fileInput = screen.getByLabelText('Choose image or PDF');
    const pngFile = new File([new Uint8Array([137, 80, 78, 71])], 'lan.png', {
      type: 'image/png',
    });
    await user.upload(fileInput, pngFile);

    // First attempt fails with 503 -> displays error alert and Retry button
    await user.click(await screen.findByRole('button', { name: /download ocr & extract/i }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Clicking Retry refetches once (no double-fetch despite caches.open throwing SecurityError) and completes OCR
    await user.click(screen.getByRole('button', { name: 'Retry' }));

    const textbox = await screen.findByRole('textbox', { name: 'Extracted text' });
    if (!(textbox instanceof HTMLTextAreaElement)) {
      throw new Error('Expected textarea');
    }
    await waitFor(() => {
      expect(textbox.value).toBe('Invoice #4021\nTotal: $99.00');
    });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('uses non-success toast tones for OCR cancellation and clipboard copy errors', async () => {
    installFakeCaches(['/assets/eng_fast.traineddata']);
    autoResolveWorker = false;
    const user = userEvent.setup();
    render(OcrWorkbench, { global: ROUTER_LINK_STUB });

    const fileInput = screen.getByLabelText('Choose image or PDF');
    const pngFile = new File([new Uint8Array([137, 80, 78, 71])], 'cancel-job.png', {
      type: 'image/png',
    });
    await user.upload(fileInput, pngFile);

    await waitFor(() => {
      expect(activeWorkers).toHaveLength(1);
    });

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    const cancelToast = await screen.findByText('OCR cancelled.');
    const cancelStatus = cancelToast.closest('[role="status"]');
    expect(cancelStatus?.querySelector('.bg-success')).toBeNull();

    // Run OCR to completion, then trigger a clipboard failure
    autoResolveWorker = true;
    await user.click(screen.getByRole('button', { name: 'Extract text' }));
    await waitFor(() => {
      const box = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Extracted text' });
      expect(box.value).toBe('Invoice #4021\nTotal: $99.00');
    });

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: vi.fn(async () => {
          throw new DOMException('Denied', 'NotAllowedError');
        }),
      },
    });

    await user.click(screen.getByRole('button', { name: /copy text/i }));
    const copyErrorToast = await screen.findByText(/copy blocked/i);
    const copyErrorStatus = copyErrorToast.closest('[role="status"]');
    expect(copyErrorStatus?.querySelector('.bg-warning')).toBeTruthy();
    expect(copyErrorStatus?.querySelector('.bg-success')).toBeNull();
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
