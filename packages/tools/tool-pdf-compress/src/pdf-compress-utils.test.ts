import { describe, expect, it } from 'vite-plus/test';
import {
  buildCompressedPdfName,
  buildTargetCompressionLadder,
  computeCompressionTelemetry,
  computeDownsampledImageDimensions,
  getDefaultModeSettings,
  getTargetSizeBytes,
  makeUniquePdfZipNames,
} from './pdf-compress-utils.ts';

describe('pdf-compress-utils', () => {
  it('returns canonical defaults for lossless, balanced, and smallest modes', () => {
    const lossless = getDefaultModeSettings('lossless');
    expect(lossless.mode).toBe('lossless');
    expect(lossless.stripMetadata).toBe(true);
    expect(lossless.keepLargerOutput).toBe(false);

    const balanced = getDefaultModeSettings('balanced');
    expect(balanced.mode).toBe('balanced');
    expect(balanced.dpi).toBe(150);
    expect(balanced.jpegQuality).toBe(78);
    expect(balanced.grayscale).toBe(false);

    const smallest = getDefaultModeSettings('smallest');
    expect(smallest.mode).toBe('smallest');
    expect(smallest.dpi).toBe(110);
    expect(smallest.jpegQuality).toBe(58);
    expect(smallest.grayscale).toBe(false);
  });

  it('maps target-size presets to exact MiB caps', () => {
    expect(getTargetSizeBytes('none')).toBeNull();
    expect(getTargetSizeBytes('1mb')).toBe(1 * 1024 * 1024);
    expect(getTargetSizeBytes('2mb')).toBe(2 * 1024 * 1024);
    expect(getTargetSizeBytes('5mb')).toBe(5 * 1024 * 1024);
    expect(getTargetSizeBytes('10mb')).toBe(10 * 1024 * 1024);
  });

  it('builds a bounded descending DPI/quality ladder when targeting a portal size cap', () => {
    const noTarget = buildTargetCompressionLadder({
      mode: 'balanced',
      dpi: 150,
      jpegQuality: 78,
      grayscale: false,
      stripMetadata: true,
      targetPreset: 'none',
      keepLargerOutput: false,
    });
    expect(noTarget).toEqual([{ dpi: 150, jpegQuality: 78, grayscale: false }]);

    const withTarget = buildTargetCompressionLadder({
      mode: 'balanced',
      dpi: 150,
      jpegQuality: 78,
      grayscale: false,
      stripMetadata: true,
      targetPreset: '2mb',
      keepLargerOutput: false,
    });
    expect(withTarget.length).toBeGreaterThanOrEqual(2);
    expect(withTarget.length).toBeLessThanOrEqual(3);
    expect(withTarget[0]).toEqual({ dpi: 150, jpegQuality: 78, grayscale: false });
    const [first, second] = withTarget;
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    if (first && second) {
      expect(second.dpi).toBeLessThan(first.dpi);
      expect(second.jpegQuality).toBeLessThan(first.jpegQuality);
    }
  });

  it('computes honest savings telemetry and guards against inflating already-optimal PDFs', () => {
    const shrunk = computeCompressionTelemetry(8_420_000, 1_380_000, {
      targetBytes: 2 * 1024 * 1024,
      keepLargerOutput: false,
    });
    expect(shrunk.wasAlreadyOptimal).toBe(false);
    expect(shrunk.keptOriginal).toBe(false);
    expect(shrunk.finalBytes).toBe(1_380_000);
    expect(shrunk.savedBytes).toBe(7_040_000);
    expect(shrunk.percentLabel).toBe('-83.6%');
    expect(shrunk.meetsTarget).toBe(true);

    const alreadyOptimal = computeCompressionTelemetry(50_000, 52_400, {
      targetBytes: 1 * 1024 * 1024,
      keepLargerOutput: false,
    });
    expect(alreadyOptimal.wasAlreadyOptimal).toBe(true);
    expect(alreadyOptimal.keptOriginal).toBe(true);
    expect(alreadyOptimal.finalBytes).toBe(50_000);
    expect(alreadyOptimal.savedBytes).toBe(0);
    expect(alreadyOptimal.percentLabel).toBe('0.0%');
    expect(alreadyOptimal.meetsTarget).toBe(true);

    const optedInLarger = computeCompressionTelemetry(50_000, 52_400, {
      targetBytes: null,
      keepLargerOutput: true,
    });
    expect(optedInLarger.wasAlreadyOptimal).toBe(true);
    expect(optedInLarger.keptOriginal).toBe(false);
    expect(optedInLarger.finalBytes).toBe(52_400);
    expect(optedInLarger.percentLabel).toBe('+4.8%');
    expect(optedInLarger.meetsTarget).toBeNull();
  });

  it('computes DPI-clamped embedded image dimensions without ever upscaling', () => {
    // Letter page (612 x 792 pt = 8.5 x 11 in) at 150 DPI -> max 1275 x 1650 px
    const downscaled = computeDownsampledImageDimensions(3000, 4000, 612, 792, 150);
    expect(downscaled.wasDownscaled).toBe(true);
    expect(downscaled.width).toBeLessThanOrEqual(1275);
    expect(downscaled.height).toBeLessThanOrEqual(1650);
    expect(Math.abs(downscaled.width / downscaled.height - 3000 / 4000)).toBeLessThan(0.02);

    // Small icon inside a Letter page must never be upscaled
    const small = computeDownsampledImageDimensions(320, 240, 612, 792, 150);
    expect(small.wasDownscaled).toBe(false);
    expect(small.width).toBe(320);
    expect(small.height).toBe(240);
  });

  it('builds safe -compressed.pdf filenames and deduplicates batch ZIP entries', () => {
    expect(buildCompressedPdfName('tax-return-2026.pdf')).toBe('tax-return-2026-compressed.pdf');
    expect(buildCompressedPdfName('VISA PACKET.PDF')).toBe('VISA PACKET-compressed.pdf');
    expect(buildCompressedPdfName('report')).toBe('report-compressed.pdf');

    expect(
      makeUniquePdfZipNames(['scan-compressed.pdf', 'scan-compressed.pdf', 'notes-compressed.pdf']),
    ).toEqual(['scan-compressed.pdf', 'scan-compressed-2.pdf', 'notes-compressed.pdf']);
  });
});
