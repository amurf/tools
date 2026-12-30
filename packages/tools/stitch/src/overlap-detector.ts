import { createEphemeralWorkerRunner } from '@tools/core';

export interface OverlapStripInput {
  readonly rgba: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

export interface OverlapDetectOptions {
  readonly minOverlapPx?: number;
  readonly maxOverlapPx?: number;
  /** Maximum mean absolute RGB channel difference (0..255) to accept a match. */
  readonly maxMeanDiff?: number;
  /** Minimum row-to-row luma energy to reject flat solid bands. */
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

function rowMeanLuma(rgba: Uint8ClampedArray, width: number, y: number): number {
  const rowOffset = y * width * 4;
  let sum = 0;
  for (let x = 0; x < width; x++) {
    const idx = rowOffset + x * 4;
    sum += (rgba[idx] ?? 0) * 0.299 + (rgba[idx + 1] ?? 0) * 0.587 + (rgba[idx + 2] ?? 0) * 0.114;
  }
  return sum / Math.max(1, width);
}

function computeRegionRowEnergy(
  rgba: Uint8ClampedArray,
  width: number,
  startY: number,
  rows: number,
): number {
  if (rows <= 1) return 0;
  let totalDiff = 0;
  let prev = rowMeanLuma(rgba, width, startY);
  for (let r = 1; r < rows; r++) {
    const cur = rowMeanLuma(rgba, width, startY + r);
    totalDiff += Math.abs(cur - prev);
    prev = cur;
  }
  return totalDiff / (rows - 1);
}

function computeRegionPixelVariance(
  rgba: Uint8ClampedArray,
  width: number,
  startY: number,
  rows: number,
): number {
  const stepX = Math.max(1, Math.floor(width / 32));
  let sum = 0;
  let count = 0;
  for (let r = 0; r < rows; r++) {
    const rowOffset = (startY + r) * width * 4;
    for (let x = 0; x < width; x += stepX) {
      const idx = rowOffset + x * 4;
      sum += (rgba[idx] ?? 0) * 0.299 + (rgba[idx + 1] ?? 0) * 0.587 + (rgba[idx + 2] ?? 0) * 0.114;
      count += 1;
    }
  }
  if (count === 0) return 0;
  const mean = sum / count;
  let mad = 0;
  for (let r = 0; r < rows; r++) {
    const rowOffset = (startY + r) * width * 4;
    for (let x = 0; x < width; x += stepX) {
      const idx = rowOffset + x * 4;
      const luma =
        (rgba[idx] ?? 0) * 0.299 + (rgba[idx + 1] ?? 0) * 0.587 + (rgba[idx + 2] ?? 0) * 0.114;
      mad += Math.abs(luma - mean);
    }
  }
  return mad / count;
}

/**
 * Pure vertical scroll-overlap detector comparing the bottom `k` rows of `upper`
 * against the top `k` rows of `lower`. Rejects flat solid-color margins.
 */
export function detectVerticalOverlapRgba(
  upper: OverlapStripInput,
  lower: OverlapStripInput,
  options: OverlapDetectOptions = {},
): OverlapDetectResult {
  const width = Math.min(upper.width, lower.width);
  if (width <= 0 || upper.height < 8 || lower.height < 8) {
    return { overlapPx: 0, meanDiff: 255, confidence: 0 };
  }

  const minOverlap = Math.max(8, Math.round(options.minOverlapPx ?? 12));
  const maxOverlap = Math.min(
    Math.floor(upper.height * 0.55),
    Math.floor(lower.height * 0.55),
    Math.round(options.maxOverlapPx ?? Math.min(upper.height, lower.height)),
  );
  if (maxOverlap < minOverlap) {
    return { overlapPx: 0, meanDiff: 255, confidence: 0 };
  }

  const maxMeanDiff = options.maxMeanDiff ?? 8;
  const minRowVariance = options.minRowVariance ?? 3;
  const sampleStepX = Math.max(1, Math.floor(width / 48));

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
      for (let x = 0; x < width; x += sampleStepX) {
        const uIdx = uRow + x * 4;
        const lIdx = lRow + x * 4;
        absDiffSum +=
          Math.abs((upper.rgba[uIdx] ?? 0) - (lower.rgba[lIdx] ?? 0)) +
          Math.abs((upper.rgba[uIdx + 1] ?? 0) - (lower.rgba[lIdx + 1] ?? 0)) +
          Math.abs((upper.rgba[uIdx + 2] ?? 0) - (lower.rgba[lIdx + 2] ?? 0));
        samples += 3;
      }
      // Early exit if partial mean already exceeds threshold by a safe margin
      if (r >= 6 && absDiffSum / samples > maxMeanDiff * 1.6) {
        aborted = true;
        break;
      }
    }

    if (aborted || samples === 0) continue;
    const meanDiff = absDiffSum / samples;
    if (meanDiff > maxMeanDiff) continue;

    const rowEnergy = computeRegionRowEnergy(lower.rgba, lower.width, 0, k);
    const pixelMad = computeRegionPixelVariance(lower.rgba, lower.width, 0, k);
    if (rowEnergy < minRowVariance * 0.5 && pixelMad < minRowVariance) {
      continue;
    }

    if (meanDiff < bestDiff - 0.35 || (Math.abs(meanDiff - bestDiff) <= 0.35 && k > bestOverlap)) {
      bestDiff = meanDiff;
      bestOverlap = k;
    }
  }

  if (bestOverlap === 0 || !Number.isFinite(bestDiff)) {
    return { overlapPx: 0, meanDiff: 255, confidence: 0 };
  }

  const confidence = Math.max(0, Math.min(1, 1 - bestDiff / (maxMeanDiff * 1.5)));
  return {
    overlapPx: bestOverlap,
    meanDiff: bestDiff,
    confidence,
  };
}

function parseOverlapResult(raw: unknown): OverlapDetectResult {
  if (
    typeof raw === 'object' &&
    raw !== null &&
    'overlapPx' in raw &&
    'meanDiff' in raw &&
    'confidence' in raw &&
    typeof raw.overlapPx === 'number' &&
    typeof raw.meanDiff === 'number' &&
    typeof raw.confidence === 'number'
  ) {
    return {
      overlapPx: raw.overlapPx,
      meanDiff: raw.meanDiff,
      confidence: raw.confidence,
    };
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

/**
 * Runs vertical scroll-overlap matching inside an ephemeral Web Worker terminated
 * immediately on finish, cancel, error, or unmount (falls back to synchronous pure
 * detection in non-Worker environments).
 */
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
