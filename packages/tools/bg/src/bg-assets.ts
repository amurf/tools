import type { HeavyAssetDescriptor } from '@tools/core';
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';

export const U2NETP_MODEL_URL = '/assets/u2netp.onnx';
export const U2NETP_MODEL_BYTES = 4_574_861;
export const ORT_WASM_BYTES = 12_361_745;

export const resolveOrtWasmUrl = (): string => ortWasmUrl;

export const getBgHeavyAssetDescriptors = (
  wasmUrl: string = ortWasmUrl,
): readonly HeavyAssetDescriptor[] => [
  ...(wasmUrl.startsWith('/assets/')
    ? [{ url: wasmUrl, bytes: ORT_WASM_BYTES, label: 'ONNX Runtime WASM' }]
    : []),
  { url: U2NETP_MODEL_URL, bytes: U2NETP_MODEL_BYTES, label: 'U2-Net-P segmentation model' },
];
