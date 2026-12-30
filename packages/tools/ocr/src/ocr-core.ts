export interface TesseractFsLike {
  readonly mkdir: (path: string) => void;
  readonly writeFile: (path: string, data: Uint8Array) => void;
  readonly unlink: (path: string) => void;
}

export interface TessBaseApiInstance {
  readonly Init: (datapath: string, language: string, oem: number) => number;
  readonly SetImage: (
    dataPtr: number,
    width: number,
    height: number,
    bytesPerPixel: number,
    bytesPerLine: number,
  ) => void;
  readonly SetImageFile: (exif?: number, angle?: number) => void;
  readonly SetSourceResolution: (ppi: number) => void;
  readonly Recognize: (monitor: number) => number;
  readonly GetUTF8Text: () => string;
  readonly MeanTextConf: () => number;
  readonly Clear: () => void;
  readonly End: () => void;
}

export interface TesseractCoreModule {
  readonly FS: TesseractFsLike;
  readonly HEAPU8: Uint8Array;
  readonly _malloc: (size: number) => number;
  readonly _free: (ptr: number) => void;
  readonly TessBaseAPI: new () => TessBaseApiInstance;
  readonly destroy: (instance: unknown) => void;
}

export interface TesseractCoreInitOptions {
  readonly wasmBinary: Uint8Array;
  readonly TesseractProgress?: (percent: number) => void;
  readonly print?: (line: string) => void;
  readonly printErr?: (line: string) => void;
}

export type TesseractCoreFactory = (
  options: TesseractCoreInitOptions,
) => Promise<TesseractCoreModule>;

export type OcrImageInput =
  | {
      readonly kind: 'rgba';
      readonly rgba: Uint8ClampedArray | Uint8Array;
      readonly width: number;
      readonly height: number;
    }
  | {
      readonly kind: 'encoded';
      readonly bytes: Uint8Array;
    };

export interface RunTesseractLstmOcrOptions {
  readonly image: OcrImageInput;
  readonly wasmBinary: Uint8Array;
  readonly trainedData: Uint8Array;
  readonly createCore: TesseractCoreFactory;
  readonly dpi?: number;
  readonly onProgress?: (percent: number) => void;
}

export interface OcrRecognitionResult {
  readonly text: string;
  readonly confidence: number;
}

// Tesseract OEM_LSTM_ONLY = 1 (matches tesseract-core-lstm.wasm + tessdata_fast)
const OEM_LSTM_ONLY = 1;
const TESSDATA_DIR = '/tessdata';
const TESSDATA_FILE = '/tessdata/eng.traineddata';
const INPUT_IMAGE_FILE = '/input';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function isTesseractCoreModule(value: unknown): value is TesseractCoreModule {
  if (!isRecord(value)) return false;
  return (
    isRecord(value['FS']) &&
    typeof value['FS']['mkdir'] === 'function' &&
    typeof value['FS']['writeFile'] === 'function' &&
    typeof value['FS']['unlink'] === 'function' &&
    value['HEAPU8'] instanceof Uint8Array &&
    typeof value['_malloc'] === 'function' &&
    typeof value['_free'] === 'function' &&
    typeof value['TessBaseAPI'] === 'function' &&
    typeof value['destroy'] === 'function'
  );
}

/**
 * Executes single-threaded English LSTM OCR via `tesseract.js-core` with deterministic
 * WASM heap & virtual filesystem cleanup and zero IndexedDB writes.
 */
export async function runTesseractLstmOcr(
  options: RunTesseractLstmOcrOptions,
): Promise<OcrRecognitionResult> {
  const mod = await options.createCore({
    wasmBinary: options.wasmBinary,
    TesseractProgress: (percent: number) => {
      if (Number.isFinite(percent)) {
        const clamped = Math.max(0, Math.min(100, Math.round(percent)));
        options.onProgress?.(clamped);
      }
    },
    print: () => {},
    printErr: () => {},
  });

  try {
    mod.FS.mkdir(TESSDATA_DIR);
  } catch {
    // Directory may already exist in reused environments
  }

  mod.FS.writeFile(TESSDATA_FILE, options.trainedData);
  const api = new mod.TessBaseAPI();
  let imagePtr = 0;
  let wroteInputFile = false;

  try {
    const initCode = api.Init(TESSDATA_DIR, 'eng', OEM_LSTM_ONLY);
    if (initCode !== 0) {
      throw new Error(`Tesseract LSTM initialization failed (code ${initCode}).`);
    }

    if (options.image.kind === 'rgba') {
      const { rgba, width, height } = options.image;
      const expectedBytes = width * height * 4;
      if (width <= 0 || height <= 0 || rgba.byteLength < expectedBytes) {
        throw new Error('Invalid RGBA image buffer for OCR.');
      }
      imagePtr = mod['_malloc'](expectedBytes);
      if (imagePtr === 0) {
        throw new Error('Could not allocate WASM memory for image.');
      }
      const sourceView = new Uint8Array(rgba.buffer, rgba.byteOffset, expectedBytes);
      mod.HEAPU8.set(sourceView, imagePtr);
      api.SetImage(imagePtr, width, height, 4, width * 4);
    } else {
      if (options.image.bytes.byteLength === 0) {
        throw new Error('Empty image buffer for OCR.');
      }
      mod.FS.writeFile(INPUT_IMAGE_FILE, options.image.bytes);
      wroteInputFile = true;
      api.SetImageFile(1, 0);
    }

    api.SetSourceResolution(options.dpi ?? 150);

    const recCode = api.Recognize(0);
    if (recCode !== 0) {
      throw new Error(`Tesseract recognition failed (code ${recCode}).`);
    }

    const rawText = api.GetUTF8Text();
    const rawConf = api.MeanTextConf();
    const confidence = Number.isFinite(rawConf)
      ? Math.max(0, Math.min(100, Math.round(rawConf)))
      : 0;

    return {
      text: typeof rawText === 'string' ? rawText : '',
      confidence,
    };
  } finally {
    if (imagePtr !== 0) {
      mod['_free'](imagePtr);
    }
    try {
      api.Clear();
    } catch {
      // ignore cleanup error
    }
    try {
      api.End();
    } catch {
      // ignore cleanup error
    }
    try {
      mod.destroy(api);
    } catch {
      // ignore cleanup error
    }
    if (wroteInputFile) {
      try {
        mod.FS.unlink(INPUT_IMAGE_FILE);
      } catch {
        // ignore cleanup error
      }
    }
    try {
      mod.FS.unlink(TESSDATA_FILE);
    } catch {
      // ignore cleanup error
    }
  }
}
