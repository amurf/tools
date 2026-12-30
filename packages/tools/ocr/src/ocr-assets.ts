import type { HeavyAssetDescriptor } from '@tools/core';
import tesseractLstmWasmUrl from 'tesseract.js-core/tesseract-core-lstm.wasm?url';

export const OCR_TRAINEDDATA_URL = '/assets/eng_fast.traineddata';
export const OCR_TRAINEDDATA_BYTES = 4_113_088;
export const OCR_WASM_BYTES = 2_871_085;
export const OCR_TOTAL_DISPLAY_BYTES = OCR_TRAINEDDATA_BYTES + OCR_WASM_BYTES;

export const getOcrWasmUrl = (): string => tesseractLstmWasmUrl;

export function getOcrHeavyAssetDescriptors(): readonly HeavyAssetDescriptor[] {
  const base: HeavyAssetDescriptor[] = [
    { url: OCR_TRAINEDDATA_URL, bytes: OCR_TRAINEDDATA_BYTES, label: 'English OCR language data' },
  ];
  if (tesseractLstmWasmUrl.startsWith('/assets/')) {
    base.push({
      url: tesseractLstmWasmUrl,
      bytes: OCR_WASM_BYTES,
      label: 'OCR WebAssembly engine',
    });
  }
  return base;
}
