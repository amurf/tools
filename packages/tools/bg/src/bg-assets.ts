import type { HeavyAssetDescriptor } from '@tools/core';
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';

export const U2NETP_MODEL_URL = '/assets/u2netp.onnx';
export const U2NETP_MODEL_BYTES = 4_574_861;
export const ORT_WASM_BYTES = 12_361_745;

export function resolveOrtWasmUrl(): string {
  return ortWasmUrl;
}

/**
 * Returns the Heavy Asset descriptors cached in Service Worker Cache Storage (`tools-lazy-assets`)
 * before running local segmentation. Includes both the self-hosted ORT single-threaded SIMD WASM
 * binary and the `u2netp.onnx` weights when served under `/assets/`.
 */
export function getBgHeavyAssetDescriptors(
  wasmUrl: string = ortWasmUrl,
): readonly HeavyAssetDescriptor[] {
  const descriptors: HeavyAssetDescriptor[] = [];
  if (wasmUrl.startsWith('/assets/')) {
    descriptors.push({
      url: wasmUrl,
      bytes: ORT_WASM_BYTES,
      label: 'ONNX Runtime WASM',
    });
  }
  descriptors.push({
    url: U2NETP_MODEL_URL,
    bytes: U2NETP_MODEL_BYTES,
    label: 'U2-Net-P segmentation model',
  });
  return descriptors;
}
