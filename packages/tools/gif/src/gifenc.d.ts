declare module 'gifenc' {
  export type GifColor =
    | readonly [number, number, number]
    | readonly [number, number, number, number];
  export type GifPalette = readonly GifColor[];

  export interface GifWriteFrameOptions {
    readonly palette?: GifPalette | null;
    readonly delay?: number;
    readonly repeat?: number;
    readonly transparent?: boolean;
    readonly transparentIndex?: number;
    readonly colorDepth?: number;
    readonly dispose?: number;
    readonly first?: boolean;
  }

  export interface GifEncoderInstance {
    reset(): void;
    finish(): void;
    bytes(): Uint8Array;
    bytesView(): Uint8Array;
    writeHeader(): void;
    writeFrame(index: Uint8Array, width: number, height: number, opts?: GifWriteFrameOptions): void;
  }

  export function GIFEncoder(options?: {
    readonly initialCapacity?: number;
    readonly auto?: boolean;
  }): GifEncoderInstance;

  export function quantize(
    rgba: Uint8Array | Uint8ClampedArray,
    maxColors: number,
    options?: {
      readonly format?: 'rgb565' | 'rgb444' | 'rgba4444';
      readonly oneBitAlpha?: boolean | number;
      readonly clearAlpha?: boolean;
      readonly clearAlphaThreshold?: number;
      readonly clearAlphaColor?: number;
    },
  ): GifPalette;

  export function applyPalette(
    rgba: Uint8Array | Uint8ClampedArray,
    palette: GifPalette,
    format?: 'rgb565' | 'rgb444' | 'rgba4444',
  ): Uint8Array;
}
