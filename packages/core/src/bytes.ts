/**
 * Human-readable byte size formatting shared across all Tools.
 */
export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Copies a Uint8Array slice into an exact-sized standalone ArrayBuffer
 * suitable for Web Crypto and Blob constructors without SharedArrayBuffer issues.
 */
export function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/**
 * Copies plain text to the clipboard using the async Clipboard API.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text || typeof navigator === 'undefined') return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Loads an HTMLImageElement from an object URL or data URL, resolving to null on decode error.
 */
export function loadHtmlImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.addEventListener('load', () => resolve(img), { once: true });
    img.addEventListener('error', () => resolve(null), { once: true });
    img.src = src;
  });
}

/**
 * Triggers a local browser file download for an ObjectURL or data URL via an ephemeral anchor.
 */
export function triggerBrowserDownload(url: string, filename: string): void {
  if (typeof document === 'undefined' || !url) return;
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}

/**
 * Encodes an HTMLCanvasElement to a Blob via `canvas.toBlob`, resolving to null on failure.
 */
export function canvasToBlob(
  canvas: Pick<HTMLCanvasElement, 'toBlob'>,
  type?: string,
  quality?: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });
}

/**
 * Releases Canvas backing store memory immediately (important for iOS Safari's aggregate canvas cap).
 */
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

/**
 * Advances a clockwise quarter-turn rotation by 90 degrees.
 */
export function rotateClockwise90(rotation: QuarterTurnDegrees): QuarterTurnDegrees {
  if (rotation === 0) return 90;
  if (rotation === 90) return 180;
  if (rotation === 180) return 270;
  return 0;
}

/**
 * Rotates a normalized (0..1) box 90 degrees clockwise.
 */
export function rotateNormalizedBox90(box: NormalizedBox): NormalizedBox {
  return {
    x: Math.max(0, 1 - (box.y + box.height)),
    y: box.x,
    width: box.height,
    height: box.width,
  };
}
