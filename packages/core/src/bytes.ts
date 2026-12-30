export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text || typeof navigator === 'undefined') return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function loadHtmlImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.addEventListener('load', () => resolve(img), { once: true });
    img.addEventListener('error', () => resolve(null), { once: true });
    img.src = src;
  });
}

export function triggerBrowserDownload(url: string, filename: string): void {
  if (typeof document === 'undefined' || !url) return;
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}

export function canvasToBlob(
  canvas: Pick<HTMLCanvasElement, 'toBlob'>,
  type?: string,
  quality?: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });
}

export function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

export type QuarterTurnDegrees = 0 | 90 | 180 | 270;

export interface NormalizedBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const NEXT_ROTATION: Record<QuarterTurnDegrees, QuarterTurnDegrees> = {
  0: 90,
  90: 180,
  180: 270,
  270: 0,
};

export const rotateClockwise90 = (rotation: QuarterTurnDegrees): QuarterTurnDegrees =>
  NEXT_ROTATION[rotation];

export const rotateNormalizedBox90 = (box: NormalizedBox): NormalizedBox => ({
  x: Math.max(0, 1 - (box.y + box.height)),
  y: box.x,
  width: box.height,
  height: box.width,
});
