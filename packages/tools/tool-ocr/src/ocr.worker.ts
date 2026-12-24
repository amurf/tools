import { HEAVY_ASSET_CACHE_NAME, isHtmlContentType, isValidHeavyAssetPayload } from '@suite/core';
import {
  isTesseractCoreModule,
  runTesseractLstmOcr,
  type TesseractCoreInitOptions,
  type TesseractCoreModule,
} from './ocr-core.ts';

interface OcrWorkerRequest {
  readonly rgba: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  readonly wasmUrl: string;
  readonly trainedDataUrl: string;
  readonly dpi?: number;
}

function isOcrWorkerRequest(value: unknown): value is OcrWorkerRequest {
  if (typeof value !== 'object' || value === null) return false;
  return (
    'rgba' in value &&
    value.rgba instanceof Uint8ClampedArray &&
    'width' in value &&
    typeof value.width === 'number' &&
    'height' in value &&
    typeof value.height === 'number' &&
    'wasmUrl' in value &&
    typeof value.wasmUrl === 'string' &&
    'trainedDataUrl' in value &&
    typeof value.trainedDataUrl === 'string'
  );
}

type RawFactoryFn = (options?: Record<string, unknown>) => Promise<unknown>;

function isRawFactory(value: unknown): value is RawFactoryFn {
  return typeof value === 'function';
}

function resolveRawFactory(mod: unknown): RawFactoryFn {
  if (isRawFactory(mod)) {
    return mod;
  }
  if (typeof mod === 'object' && mod !== null && 'default' in mod) {
    const first = mod.default;
    if (isRawFactory(first)) {
      return first;
    }
    if (typeof first === 'object' && first !== null && 'default' in first) {
      const nested = first.default;
      if (isRawFactory(nested)) {
        return nested;
      }
    }
  }
  throw new Error('HEAVY_ASSET_UNAVAILABLE: Could not resolve Tesseract LSTM core loader.');
}

async function loadSameOriginBinary(url: string, label: string): Promise<Uint8Array> {
  if (!url.startsWith('/') || url.startsWith('//') || url.includes('..')) {
    throw new Error(`HEAVY_ASSET_UNAVAILABLE: Invalid same-origin asset URL for ${label}.`);
  }

  // Prefer Cache Storage (`suite-lazy-assets`) populated by HeavyAssetCue or `/about` warm-up
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(HEAVY_ASSET_CACHE_NAME);
      const cached = await cache.match(url);
      if (cached?.ok) {
        if (isHtmlContentType(cached.headers)) {
          await cache.delete(url).catch(() => {});
        } else {
          const cachedBytes = new Uint8Array(await cached.arrayBuffer());
          if (isValidHeavyAssetPayload(url, cached.headers, cachedBytes)) {
            return cachedBytes;
          }
          await cache.delete(url).catch(() => {});
        }
      }
    } catch {
      // Fall through to same-origin fetch
    }
  }

  let response: Response;
  try {
    response = await fetch(url, { credentials: 'same-origin' });
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : 'network error';
    throw new Error(`HEAVY_ASSET_UNAVAILABLE: Could not load ${label} (${detail}).`, {
      cause: error,
    });
  }

  if (!response.ok) {
    throw new Error(`HEAVY_ASSET_UNAVAILABLE: HTTP ${response.status} loading ${label}.`);
  }

  if (isHtmlContentType(response.headers)) {
    throw new Error(`HEAVY_ASSET_UNAVAILABLE: Unexpected HTML response loading ${label}.`);
  }

  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!isValidHeavyAssetPayload(url, response.headers, bytes)) {
    throw new Error(`HEAVY_ASSET_UNAVAILABLE: Invalid or empty payload loading ${label}.`);
  }

  return bytes;
}

async function createWorkerCore(options: TesseractCoreInitOptions): Promise<TesseractCoreModule> {
  const coreMod: unknown = await import('tesseract.js-core/tesseract-core-lstm.js');
  const factory = resolveRawFactory(coreMod);
  const instance = await factory({
    wasmBinary: options.wasmBinary,
    TesseractProgress: options.TesseractProgress,
    print: options.print,
    printErr: options.printErr,
  });
  if (!isTesseractCoreModule(instance)) {
    throw new Error('HEAVY_ASSET_UNAVAILABLE: Invalid Tesseract LSTM module runtime.');
  }
  return instance;
}

self.addEventListener('message', (event: MessageEvent<unknown>) => {
  void (async () => {
    try {
      if (!isOcrWorkerRequest(event.data)) {
        self.postMessage({ type: 'error', message: 'Invalid OCR worker request.' });
        return;
      }

      const { rgba, width, height, wasmUrl, trainedDataUrl, dpi } = event.data;
      const [wasmBinary, trainedData] = await Promise.all([
        loadSameOriginBinary(wasmUrl, 'OCR WebAssembly engine'),
        loadSameOriginBinary(trainedDataUrl, 'English OCR language data'),
      ]);

      const result = await runTesseractLstmOcr({
        image: { kind: 'rgba', rgba, width, height },
        wasmBinary,
        trainedData,
        dpi: dpi ?? 150,
        createCore: createWorkerCore,
        onProgress: (progress) => {
          self.postMessage({ type: 'progress', progress });
        },
      });

      self.postMessage({ type: 'result', data: result });
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : 'OCR recognition failed in Web Worker.';
      self.postMessage({ type: 'error', message });
    }
  })();
});
