import { clampNumber, createEphemeralWorkerRunner, isRecord } from '@tools/core';

export interface OverlapStripInput {
  readonly rgba: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

export interface OverlapDetectOptions {
  readonly minOverlapPx?: number;
  readonly maxOverlapPx?: number;
  readonly maxMeanDiff?: number;
  readonly minRowVariance?: number;
}

export interface OverlapDetectResult {
  readonly overlapPx: number;
  readonly meanDiff: number;
  readonly confidence: number;
}

export interface OverlapWorkerRequest {
  readonly upperRgba: ArrayBuffer;
  readonly upperWidth: number;
  readonly upperHeight: number;
  readonly lowerRgba: ArrayBuffer;
  readonly lowerWidth: number;
  readonly lowerHeight: number;
  readonly minOverlapPx: number;
  readonly maxOverlapPx: number;
}

const NO_MATCH: OverlapDetectResult = { overlapPx: 0, meanDiff: 255, confidence: 0 };

const pixelLuma = (rgba: Uint8ClampedArray, idx: number): number =>
  (rgba[idx] ?? 0) * 0.299 + (rgba[idx + 1] ?? 0) * 0.587 + (rgba[idx + 2] ?? 0) * 0.114;

function rowMeanLuma(rgba: Uint8ClampedArray, width: number, y: number): number {
  const rowOffset = y * width * 4;
  let sum = 0;
  for (let x = 0; x < width; x++) sum += pixelLuma(rgba, rowOffset + x * 4);
  return sum / Math.max(1, width);
}

function hasSufficientTexture(
  rgba: Uint8ClampedArray,
  width: number,
  rows: number,
  minRowVariance: number,
): boolean {
  if (rows > 1) {
    let totalDiff = 0;
    let prev = rowMeanLuma(rgba, width, 0);
    for (let r = 1; r < rows; r++) {
      const cur = rowMeanLuma(rgba, width, r);
      totalDiff += Math.abs(cur - prev);
      prev = cur;
    }
    if (totalDiff / (rows - 1) >= minRowVariance * 0.5) return true;
  }

  const stepX = Math.max(1, Math.floor(width / 32));
  const samples: number[] = [];
  let sum = 0;
  for (let r = 0; r < rows; r++) {
    const rowOffset = r * width * 4;
    for (let x = 0; x < width; x += stepX) {
      const luma = pixelLuma(rgba, rowOffset + x * 4);
      samples.push(luma);
      sum += luma;
    }
  }
  if (samples.length === 0) return false;
  const mean = sum / samples.length;
  let mad = 0;
  for (const luma of samples) mad += Math.abs(luma - mean);
  return mad / samples.length >= minRowVariance;
}

export function detectVerticalOverlapRgba(
  upper: OverlapStripInput,
  lower: OverlapStripInput,
  options: OverlapDetectOptions = {},
): OverlapDetectResult {
  const width = Math.min(upper.width, lower.width);
  if (width <= 0 || upper.height < 8 || lower.height < 8) return NO_MATCH;

  const minOverlap = Math.max(8, Math.round(options.minOverlapPx ?? 12));
  const maxOverlap = Math.min(
    Math.floor(upper.height * 0.55),
    Math.floor(lower.height * 0.55),
    Math.round(options.maxOverlapPx ?? Math.min(upper.height, lower.height)),
  );
  if (maxOverlap < minOverlap) return NO_MATCH;

  const maxMeanDiff = options.maxMeanDiff ?? 8;
  const minRowVariance = options.minRowVariance ?? 3;
  const stepX = Math.max(1, Math.floor(width / 48));

  let bestOverlap = 0;
  let bestDiff = Number.POSITIVE_INFINITY;

  for (let k = maxOverlap; k >= minOverlap; k--) {
    const upperStartY = upper.height - k;
    let absDiffSum = 0;
    let samples = 0;
    let aborted = false;

    for (let r = 0; r < k; r++) {
      const uRow = (upperStartY + r) * upper.width * 4;
      const lRow = r * lower.width * 4;
      for (let x = 0; x < width; x += stepX) {
        const u = uRow + x * 4;
        const l = lRow + x * 4;
        absDiffSum +=
          Math.abs((upper.rgba[u] ?? 0) - (lower.rgba[l] ?? 0)) +
          Math.abs((upper.rgba[u + 1] ?? 0) - (lower.rgba[l + 1] ?? 0)) +
          Math.abs((upper.rgba[u + 2] ?? 0) - (lower.rgba[l + 2] ?? 0));
        samples += 3;
      }
      if (r >= 6 && absDiffSum / samples > maxMeanDiff * 1.6) {
        aborted = true;
        break;
      }
    }

    if (aborted || samples === 0) continue;
    const meanDiff = absDiffSum / samples;
    if (meanDiff > maxMeanDiff) continue;
    if (!hasSufficientTexture(lower.rgba, lower.width, k, minRowVariance)) continue;

    if (meanDiff < bestDiff - 0.35 || (Math.abs(meanDiff - bestDiff) <= 0.35 && k > bestOverlap)) {
      bestDiff = meanDiff;
      bestOverlap = k;
    }
  }

  if (bestOverlap === 0 || !Number.isFinite(bestDiff)) return NO_MATCH;
  return {
    overlapPx: bestOverlap,
    meanDiff: bestDiff,
    confidence: clampNumber(1 - bestDiff / (maxMeanDiff * 1.5), 0, 1),
  };
}

function parseOverlapResult(raw: unknown): OverlapDetectResult {
  if (
    isRecord(raw) &&
    typeof raw.overlapPx === 'number' &&
    typeof raw.meanDiff === 'number' &&
    typeof raw.confidence === 'number'
  ) {
    return { overlapPx: raw.overlapPx, meanDiff: raw.meanDiff, confidence: raw.confidence };
  }
  throw new Error('Malformed overlap worker response.');
}

export interface OverlapDetectorRunner {
  readonly detect: (
    upper: OverlapStripInput,
    lower: OverlapStripInput,
    options?: { readonly minOverlapPx?: number; readonly maxOverlapPx?: number },
  ) => Promise<OverlapDetectResult>;
  readonly cancel: () => void;
  readonly dispose: () => void;
}

export function createOverlapDetectorRunner(): OverlapDetectorRunner {
  const runner = createEphemeralWorkerRunner<OverlapWorkerRequest, OverlapDetectResult>(
    () => new Worker(new URL('./overlap.worker.ts', import.meta.url), { type: 'module' }),
    parseOverlapResult,
  );

  return {
    async detect(upper, lower, options = {}): Promise<OverlapDetectResult> {
      const minOverlapPx = Math.max(8, Math.round(options.minOverlapPx ?? 12));
      const maxOverlapPx = Math.max(
        minOverlapPx,
        Math.round(options.maxOverlapPx ?? Math.min(upper.height, lower.height)),
      );
      if (typeof Worker === 'undefined') {
        return detectVerticalOverlapRgba(upper, lower, { minOverlapPx, maxOverlapPx });
      }
      const upperCopy = new Uint8ClampedArray(upper.rgba);
      const lowerCopy = new Uint8ClampedArray(lower.rgba);
      return runner.run(
        {
          upperRgba: upperCopy.buffer,
          upperWidth: upper.width,
          upperHeight: upper.height,
          lowerRgba: lowerCopy.buffer,
          lowerWidth: lower.width,
          lowerHeight: lower.height,
          minOverlapPx,
          maxOverlapPx,
        },
        { transfer: [upperCopy.buffer, lowerCopy.buffer] },
      );
    },
    cancel: () => runner.cancel(),
    dispose: () => runner.dispose(),
  };
}
