import { clampNumber, isRecord } from '@tools/core';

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
  | { readonly kind: 'encoded'; readonly bytes: Uint8Array };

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

const OEM_LSTM_ONLY = 1;
const TESSDATA_DIR = '/tessdata';
const TESSDATA_FILE = '/tessdata/eng.traineddata';
const INPUT_IMAGE_FILE = '/input';

const tryIgnore = (fn: () => void): void => {
  try {
    fn();
  } catch {
    // ignore cleanup error
  }
};

export function isTesseractCoreModule(value: unknown): value is TesseractCoreModule {
  if (!isRecord(value) || !isRecord(value['FS'])) return false;
  const fs = value['FS'];
  return (
    typeof fs['mkdir'] === 'function' &&
    typeof fs['writeFile'] === 'function' &&
    typeof fs['unlink'] === 'function' &&
    value['HEAPU8'] instanceof Uint8Array &&
    typeof value['_malloc'] === 'function' &&
    typeof value['_free'] === 'function' &&
    typeof value['TessBaseAPI'] === 'function' &&
    typeof value['destroy'] === 'function'
  );
}

export async function runTesseractLstmOcr(
  options: RunTesseractLstmOcrOptions,
): Promise<OcrRecognitionResult> {
  const mod = await options.createCore({
    wasmBinary: options.wasmBinary,
    TesseractProgress: (percent: number) => {
      if (Number.isFinite(percent)) options.onProgress?.(clampNumber(Math.round(percent), 0, 100));
    },
    print: () => {},
    printErr: () => {},
  });

  tryIgnore(() => mod.FS.mkdir(TESSDATA_DIR));
  mod.FS.writeFile(TESSDATA_FILE, options.trainedData);

  const api = new mod.TessBaseAPI();
  let imagePtr = 0;
  let wroteInputFile = false;

  try {
    const initCode = api.Init(TESSDATA_DIR, 'eng', OEM_LSTM_ONLY);
    if (initCode !== 0) throw new Error(`Tesseract LSTM initialization failed (code ${initCode}).`);

    if (options.image.kind === 'rgba') {
      const { rgba, width, height } = options.image;
      const expectedBytes = width * height * 4;
      if (width <= 0 || height <= 0 || rgba.byteLength < expectedBytes) {
        throw new Error('Invalid RGBA image buffer for OCR.');
      }
      imagePtr = mod['_malloc'](expectedBytes);
      if (imagePtr === 0) throw new Error('Could not allocate WASM memory for image.');
      mod.HEAPU8.set(new Uint8Array(rgba.buffer, rgba.byteOffset, expectedBytes), imagePtr);
      api.SetImage(imagePtr, width, height, 4, width * 4);
    } else {
      if (options.image.bytes.byteLength === 0) throw new Error('Empty image buffer for OCR.');
      mod.FS.writeFile(INPUT_IMAGE_FILE, options.image.bytes);
      wroteInputFile = true;
      api.SetImageFile(1, 0);
    }

    api.SetSourceResolution(options.dpi ?? 150);
    const recCode = api.Recognize(0);
    if (recCode !== 0) throw new Error(`Tesseract recognition failed (code ${recCode}).`);

    const rawText = api.GetUTF8Text();
    const rawConf = api.MeanTextConf();
    return {
      text: typeof rawText === 'string' ? rawText : '',
      confidence: Number.isFinite(rawConf) ? clampNumber(Math.round(rawConf), 0, 100) : 0,
    };
  } finally {
    if (imagePtr !== 0) mod['_free'](imagePtr);
    tryIgnore(() => api.Clear());
    tryIgnore(() => api.End());
    tryIgnore(() => mod.destroy(api));
    if (wroteInputFile) tryIgnore(() => mod.FS.unlink(INPUT_IMAGE_FILE));
    tryIgnore(() => mod.FS.unlink(TESSDATA_FILE));
  }
}
