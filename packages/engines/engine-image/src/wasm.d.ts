declare module '*.wasm?url' {
  const url: string;
  export default url;
}

declare module '@jsquash/jpeg/codec/enc/mozjpeg_enc.js' {
  type EncOpts = { noInitialRun?: boolean; locateFile?: (path: string) => string };
  type EncFn = (
    d: Uint8ClampedArray,
    w: number,
    h: number,
    o: Record<string, unknown>,
  ) => Uint8Array | null;
  export default function mozjpegEnc(options?: EncOpts): Promise<{ encode: EncFn }>;
}

declare module '@jsquash/webp/codec/enc/webp_enc.js' {
  type EncOpts = { noInitialRun?: boolean; locateFile?: (path: string) => string };
  type EncFn = (
    d: Uint8ClampedArray,
    w: number,
    h: number,
    o: Record<string, unknown>,
  ) => Uint8Array | null;
  export default function webpEnc(options?: EncOpts): Promise<{ encode: EncFn }>;
}
