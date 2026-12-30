import type { HeavyAssetDescriptor } from '@tools/core';
import tesseractLstmWasmUrl from 'tesseract.js-core/tesseract-core-lstm.wasm?url';

export const OCR_TRAINEDDATA_URL = '/assets/eng_fast.traineddata';
export const OCR_TRAINEDDATA_BYTES = 4_113_088;
export const OCR_WASM_BYTES = 2_871_085;
export const OCR_TOTAL_DISPLAY_BYTES = OCR_TRAINEDDATA_BYTES + OCR_WASM_BYTES;

export function getOcrWasmUrl(): string {
  return tesseractLstmWasmUrl;
}

/**
 * Returns the same-origin `/assets/*` Heavy Asset descriptors for Cache Storage warm-up
 * via `@tools/core`'s `isHeavyAssetSetCached` and `ensureHeavyAssetsCached`.
 */
export function getOcrHeavyAssetDescriptors(): readonly HeavyAssetDescriptor[] {
  const descriptors: HeavyAssetDescriptor[] = [
    {
      url: OCR_TRAINEDDATA_URL,
      bytes: OCR_TRAINEDDATA_BYTES,
      label: 'English OCR language data',
    },
  ];

  // In production builds Vite resolves `?url` to `/assets/tesseract-core-lstm-<hash>.wasm`.
  if (tesseractLstmWasmUrl.startsWith('/assets/')) {
    descriptors.push({
      url: tesseractLstmWasmUrl,
      bytes: OCR_WASM_BYTES,
      label: 'OCR WebAssembly engine',
    });
  }

  return descriptors;
}
