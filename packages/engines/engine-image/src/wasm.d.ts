declare module '*.wasm?url' {
  const url: string;
  export default url;
}

declare module '@jsquash/jpeg/codec/enc/mozjpeg_enc.js' {
  interface MozJpegModule {
    encode(
      data: Uint8ClampedArray,
      width: number,
      height: number,
      options: Record<string, unknown>,
    ): Uint8Array | null;
  }
  export default function mozjpegEnc(options?: {
    noInitialRun?: boolean;
    locateFile?: (path: string) => string;
  }): Promise<MozJpegModule>;
}

declare module '@jsquash/webp/codec/enc/webp_enc.js' {
  interface WebpEncModule {
    encode(
      data: Uint8ClampedArray,
      width: number,
      height: number,
      options: Record<string, unknown>,
    ): Uint8Array | null;
  }
  export default function webpEnc(options?: {
    noInitialRun?: boolean;
    locateFile?: (path: string) => string;
  }): Promise<WebpEncModule>;
}
