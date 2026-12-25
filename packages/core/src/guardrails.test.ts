import { describe, expect, it } from 'vite-plus/test';
import {
  BYTES_PER_MB,
  evaluateGuardrails,
  LOCK_FRAGMENT_MAX_BYTES,
  MOBILE_EDIT_MAX_EDGE_PX,
  type DeviceProfile,
} from './guardrails.ts';
import { SUITE_TOOLS } from './tools.ts';

const mobileIos: DeviceProfile = { isMobile: true, isIosSafari: true };
const desktop: DeviceProfile = { isMobile: false, isIosSafari: false };

describe('guardrail policy evaluator', () => {
  it('enforces PDF mobile (>25 MB / >40 pages) and desktop (>100 MB / >150 pages) soft thresholds', () => {
    expect(
      evaluateGuardrails({
        toolId: 'pdf',
        device: mobileIos,
        totalBytes: 25 * BYTES_PER_MB,
        pageCount: 40,
      }).hasSoftWarning,
    ).toBe(false);

    const mobileWarn = evaluateGuardrails({
      toolId: 'pdf',
      device: mobileIos,
      totalBytes: 26 * BYTES_PER_MB,
      pageCount: 41,
    });
    expect(mobileWarn.softWarnings.map((w) => w.code)).toEqual(['PDF_SIZE', 'PDF_PAGES']);
    expect(mobileWarn.canProceedWithOverride).toBe(true);

    expect(
      evaluateGuardrails({
        toolId: 'pdf',
        device: desktop,
        totalBytes: 100 * BYTES_PER_MB,
        pageCount: 150,
      }).hasSoftWarning,
    ).toBe(false);

    const desktopWarn = evaluateGuardrails({
      toolId: 'pdf',
      device: desktop,
      totalBytes: 101 * BYTES_PER_MB,
      pageCount: 151,
    });
    expect(desktopWarn.softWarnings.map((w) => w.code)).toEqual(['PDF_SIZE', 'PDF_PAGES']);

    // /sign mirrors PDF mobile/desktop size and page ceilings
    const signMobileWarn = evaluateGuardrails({
      toolId: 'sign',
      device: mobileIos,
      totalBytes: 26 * BYTES_PER_MB,
      pageCount: 41,
    });
    expect(signMobileWarn.softWarnings.map((w) => w.code)).toEqual(['PDF_SIZE', 'PDF_PAGES']);
    expect(signMobileWarn.canProceedWithOverride).toBe(true);

    // /fill enforces mobile (>25 MB / >40 pages) and desktop (>100 MB / >150 pages) soft ceilings
    expect(
      evaluateGuardrails({
        toolId: 'fill',
        device: mobileIos,
        totalBytes: 25 * BYTES_PER_MB,
        pageCount: 40,
      }).hasSoftWarning,
    ).toBe(false);
    const fillMobileWarn = evaluateGuardrails({
      toolId: 'fill',
      device: mobileIos,
      totalBytes: 26 * BYTES_PER_MB,
      pageCount: 41,
    });
    expect(fillMobileWarn.softWarnings.map((w) => w.code)).toEqual(['PDF_SIZE', 'PDF_PAGES']);
    expect(fillMobileWarn.canProceedWithOverride).toBe(true);

    const fillDesktopWarn = evaluateGuardrails({
      toolId: 'fill',
      device: desktop,
      totalBytes: 101 * BYTES_PER_MB,
      pageCount: 151,
    });
    expect(fillDesktopWarn.softWarnings.map((w) => w.code)).toEqual(['PDF_SIZE', 'PDF_PAGES']);
  });

  it('enforces Image Compress mobile (>20 images / >50 MB), desktop (>50 images / >250 MB), and iOS 16 MP canvas guard', () => {
    expect(
      evaluateGuardrails({
        toolId: 'compress',
        device: mobileIos,
        fileCount: 20,
        totalBytes: 50 * BYTES_PER_MB,
        imageWidth: 4096,
        imageHeight: 4096,
      }).hasSoftWarning,
    ).toBe(false);

    const mobileWarn = evaluateGuardrails({
      toolId: 'compress',
      device: mobileIos,
      fileCount: 21,
      totalBytes: 51 * BYTES_PER_MB,
      imageWidth: 5000,
      imageHeight: 4000,
    });
    expect(mobileWarn.softWarnings.map((w) => w.code)).toEqual([
      'COMPRESS_COUNT',
      'COMPRESS_TOTAL_SIZE',
    ]);
    expect(mobileWarn.fatalFlags.exceedsIosCanvasLimit).toBe(true);
    expect(mobileWarn.canProceedWithOverride).toBe(false);

    const desktopWarn = evaluateGuardrails({
      toolId: 'compress',
      device: desktop,
      fileCount: 51,
      totalBytes: 251 * BYTES_PER_MB,
      imageWidth: 6000,
      imageHeight: 4000,
    });
    expect(desktopWarn.softWarnings.map((w) => w.code)).toEqual([
      'COMPRESS_COUNT',
      'COMPRESS_TOTAL_SIZE',
    ]);
    expect(desktopWarn.fatalFlags.exceedsIosCanvasLimit).toBe(false);
    expect(desktopWarn.canProceedWithOverride).toBe(true);
  });

  it('enforces Image Edit mobile (>12 MP / >20 MB, 4096 px clamp), desktop (>40 MP / >50 MB), and lossless bypass', () => {
    const mobileVisual = evaluateGuardrails({
      toolId: 'edit',
      device: mobileIos,
      totalBytes: 21 * BYTES_PER_MB,
      imageWidth: 5000,
      imageHeight: 3000,
      isLosslessMetadataOnly: false,
    });
    expect(mobileVisual.softWarnings.map((w) => w.code)).toEqual(['EDIT_MEGAPIXELS', 'EDIT_SIZE']);
    expect(mobileVisual.fatalFlags.shouldClampCanvasEdge).toBe(true);
    expect(mobileVisual.fatalFlags.clampMaxEdgePx).toBe(MOBILE_EDIT_MAX_EDGE_PX);

    const mobileLossless = evaluateGuardrails({
      toolId: 'edit',
      device: mobileIos,
      totalBytes: 45 * BYTES_PER_MB,
      imageWidth: 8000,
      imageHeight: 6000,
      isLosslessMetadataOnly: true,
    });
    expect(mobileLossless.fatalFlags.shouldClampCanvasEdge).toBe(false);
    expect(mobileLossless.fatalFlags.exceedsIosCanvasLimit).toBe(false);
    expect(mobileLossless.fatalFlags.exceedsLosslessBypassLimit).toBe(false);

    const desktopWarn = evaluateGuardrails({
      toolId: 'edit',
      device: desktop,
      totalBytes: 51 * BYTES_PER_MB,
      imageWidth: 8000,
      imageHeight: 6000,
      isLosslessMetadataOnly: true,
    });
    expect(desktopWarn.softWarnings.map((w) => w.code)).toEqual(['EDIT_MEGAPIXELS', 'EDIT_SIZE']);
    expect(desktopWarn.fatalFlags.shouldClampCanvasEdge).toBe(false);
    expect(desktopWarn.fatalFlags.exceedsLosslessBypassLimit).toBe(true);
    expect(desktopWarn.canProceedWithOverride).toBe(true);
  });

  it('enforces Secret Locker file size thresholds (>50 MB mobile / >200 MB desktop) and >4 KB armored text switch', () => {
    const mobileFile = evaluateGuardrails({
      toolId: 'lock',
      device: mobileIos,
      totalBytes: 51 * BYTES_PER_MB,
    });
    expect(mobileFile.softWarnings.map((w) => w.code)).toEqual(['LOCK_FILE_SIZE']);

    expect(
      evaluateGuardrails({
        toolId: 'lock',
        device: desktop,
        totalBytes: 200 * BYTES_PER_MB,
      }).hasSoftWarning,
    ).toBe(false);

    const desktopFile = evaluateGuardrails({
      toolId: 'lock',
      device: desktop,
      totalBytes: 201 * BYTES_PER_MB,
    });
    expect(desktopFile.softWarnings.map((w) => w.code)).toEqual(['LOCK_FILE_SIZE']);

    expect(
      evaluateGuardrails({
        toolId: 'lock',
        device: desktop,
        plaintextBytes: LOCK_FRAGMENT_MAX_BYTES,
      }).fatalFlags.useArmoredTextBlock,
    ).toBe(false);

    expect(
      evaluateGuardrails({
        toolId: 'lock',
        device: desktop,
        plaintextBytes: LOCK_FRAGMENT_MAX_BYTES + 1,
      }).fatalFlags.useArmoredTextBlock,
    ).toBe(true);
  });

  it('enforces PDF to Image mobile (>25 MB / >30 pages) and desktop (>100 MB / >150 pages) soft thresholds', () => {
    expect(
      evaluateGuardrails({
        toolId: 'pdf-to-image',
        device: mobileIos,
        totalBytes: 25 * BYTES_PER_MB,
        pageCount: 30,
      }).hasSoftWarning,
    ).toBe(false);

    const mobileWarn = evaluateGuardrails({
      toolId: 'pdf-to-image',
      device: mobileIos,
      totalBytes: 26 * BYTES_PER_MB,
      pageCount: 31,
    });
    expect(mobileWarn.softWarnings.map((w) => w.code)).toEqual(['PDF_SIZE', 'PDF_PAGES']);
    expect(mobileWarn.canProceedWithOverride).toBe(true);

    expect(
      evaluateGuardrails({
        toolId: 'pdf-to-image',
        device: desktop,
        totalBytes: 100 * BYTES_PER_MB,
        pageCount: 150,
      }).hasSoftWarning,
    ).toBe(false);

    const desktopWarn = evaluateGuardrails({
      toolId: 'pdf-to-image',
      device: desktop,
      totalBytes: 101 * BYTES_PER_MB,
      pageCount: 151,
    });
    expect(desktopWarn.softWarnings.map((w) => w.code)).toEqual(['PDF_SIZE', 'PDF_PAGES']);
    expect(desktopWarn.canProceedWithOverride).toBe(true);
  });

  it('enforces PDF to Markdown mobile (>25 MB / >60 pages) and desktop (>100 MB / >250 pages) soft thresholds', () => {
    expect(
      evaluateGuardrails({
        toolId: 'pdf-to-md',
        device: mobileIos,
        totalBytes: 25 * BYTES_PER_MB,
        pageCount: 60,
      }).hasSoftWarning,
    ).toBe(false);

    const mobileWarn = evaluateGuardrails({
      toolId: 'pdf-to-md',
      device: mobileIos,
      totalBytes: 26 * BYTES_PER_MB,
      pageCount: 61,
    });
    expect(mobileWarn.softWarnings.map((w) => w.code)).toEqual(['PDF_SIZE', 'PDF_PAGES']);
    expect(mobileWarn.canProceedWithOverride).toBe(true);

    expect(
      evaluateGuardrails({
        toolId: 'pdf-to-md',
        device: desktop,
        totalBytes: 100 * BYTES_PER_MB,
        pageCount: 250,
      }).hasSoftWarning,
    ).toBe(false);

    const desktopWarn = evaluateGuardrails({
      toolId: 'pdf-to-md',
      device: desktop,
      totalBytes: 101 * BYTES_PER_MB,
      pageCount: 251,
    });
    expect(desktopWarn.softWarnings.map((w) => w.code)).toEqual(['PDF_SIZE', 'PDF_PAGES']);
    expect(desktopWarn.canProceedWithOverride).toBe(true);
  });

  it('enforces Invoice soft thresholds (>100 line items and >5 MB logo)', () => {
    expect(
      evaluateGuardrails({
        toolId: 'invoice',
        device: desktop,
        itemCount: 100,
        totalBytes: 5 * BYTES_PER_MB,
      }).hasSoftWarning,
    ).toBe(false);

    const warn = evaluateGuardrails({
      toolId: 'invoice',
      device: mobileIos,
      itemCount: 101,
      totalBytes: 5 * BYTES_PER_MB + 1,
    });
    expect(warn.softWarnings.map((w) => w.code)).toEqual([
      'INVOICE_LINE_ITEMS',
      'INVOICE_LOGO_SIZE',
    ]);
    expect(warn.canProceedWithOverride).toBe(true);
  });

  it('enforces Resume ATS soft warning when rendered pages exceed 3', () => {
    expect(
      evaluateGuardrails({
        toolId: 'resume',
        device: desktop,
        pageCount: 3,
      }).hasSoftWarning,
    ).toBe(false);

    const warn = evaluateGuardrails({
      toolId: 'resume',
      device: mobileIos,
      pageCount: 4,
    });
    expect(warn.softWarnings.map((w) => w.code)).toEqual(['RESUME_PAGES']);
    expect(warn.canProceedWithOverride).toBe(true);
  });

  it('enforces Passport mobile (>12 MP / >20 MB, 4096 px clamp) and desktop (>40 MP / >50 MB) guardrails', () => {
    expect(
      evaluateGuardrails({
        toolId: 'passport',
        device: mobileIos,
        totalBytes: 20 * BYTES_PER_MB,
        imageWidth: 4000,
        imageHeight: 3000,
      }).hasSoftWarning,
    ).toBe(false);

    const mobileWarn = evaluateGuardrails({
      toolId: 'passport',
      device: mobileIos,
      totalBytes: 21 * BYTES_PER_MB,
      imageWidth: 5000,
      imageHeight: 3000,
    });
    expect(mobileWarn.softWarnings.map((w) => w.code)).toEqual([
      'PASSPORT_MEGAPIXELS',
      'PASSPORT_SIZE',
    ]);
    expect(mobileWarn.fatalFlags.shouldClampCanvasEdge).toBe(true);
    expect(mobileWarn.fatalFlags.clampMaxEdgePx).toBe(MOBILE_EDIT_MAX_EDGE_PX);
    expect(mobileWarn.canProceedWithOverride).toBe(true);

    expect(
      evaluateGuardrails({
        toolId: 'passport',
        device: desktop,
        totalBytes: 50 * BYTES_PER_MB,
        imageWidth: 8000,
        imageHeight: 5000,
      }).hasSoftWarning,
    ).toBe(false);

    const desktopWarn = evaluateGuardrails({
      toolId: 'passport',
      device: desktop,
      totalBytes: 51 * BYTES_PER_MB,
      imageWidth: 8001,
      imageHeight: 5000,
    });
    expect(desktopWarn.softWarnings.map((w) => w.code)).toEqual([
      'PASSPORT_MEGAPIXELS',
      'PASSPORT_SIZE',
    ]);
    expect(desktopWarn.fatalFlags.shouldClampCanvasEdge).toBe(false);
    expect(desktopWarn.canProceedWithOverride).toBe(true);
  });

  it('enforces Stitch mobile (>8 images / >30 MB) and desktop (>20 images / >100 MB) soft thresholds', () => {
    expect(
      evaluateGuardrails({
        toolId: 'stitch',
        device: mobileIos,
        fileCount: 8,
        totalBytes: 30 * BYTES_PER_MB,
      }).hasSoftWarning,
    ).toBe(false);

    const mobileWarn = evaluateGuardrails({
      toolId: 'stitch',
      device: mobileIos,
      fileCount: 9,
      totalBytes: 31 * BYTES_PER_MB,
    });
    expect(mobileWarn.softWarnings.map((w) => w.code)).toEqual([
      'STITCH_COUNT',
      'STITCH_TOTAL_SIZE',
    ]);
    expect(mobileWarn.canProceedWithOverride).toBe(true);

    expect(
      evaluateGuardrails({
        toolId: 'stitch',
        device: desktop,
        fileCount: 20,
        totalBytes: 100 * BYTES_PER_MB,
      }).hasSoftWarning,
    ).toBe(false);

    const desktopWarn = evaluateGuardrails({
      toolId: 'stitch',
      device: desktop,
      fileCount: 21,
      totalBytes: 101 * BYTES_PER_MB,
    });
    expect(desktopWarn.softWarnings.map((w) => w.code)).toEqual([
      'STITCH_COUNT',
      'STITCH_TOTAL_SIZE',
    ]);
    expect(desktopWarn.canProceedWithOverride).toBe(true);
  });

  it('enforces PDF Size Compressor mobile (>25 MB / >40 pages / >5 files) and desktop (>100 MB / >150 pages / >20 files) soft thresholds', () => {
    expect(
      evaluateGuardrails({
        toolId: 'pdf-compress',
        device: mobileIos,
        totalBytes: 25 * BYTES_PER_MB,
        pageCount: 40,
        fileCount: 5,
      }).hasSoftWarning,
    ).toBe(false);

    const mobileWarn = evaluateGuardrails({
      toolId: 'pdf-compress',
      device: mobileIos,
      totalBytes: 26 * BYTES_PER_MB,
      pageCount: 41,
      fileCount: 6,
    });
    expect(mobileWarn.softWarnings.map((w) => w.code)).toEqual([
      'PDF_SIZE',
      'PDF_PAGES',
      'PDF_COMPRESS_COUNT',
    ]);
    expect(mobileWarn.canProceedWithOverride).toBe(true);

    expect(
      evaluateGuardrails({
        toolId: 'pdf-compress',
        device: desktop,
        totalBytes: 100 * BYTES_PER_MB,
        pageCount: 150,
        fileCount: 20,
      }).hasSoftWarning,
    ).toBe(false);

    const desktopWarn = evaluateGuardrails({
      toolId: 'pdf-compress',
      device: desktop,
      totalBytes: 101 * BYTES_PER_MB,
      pageCount: 151,
      fileCount: 21,
    });
    expect(desktopWarn.softWarnings.map((w) => w.code)).toEqual([
      'PDF_SIZE',
      'PDF_PAGES',
      'PDF_COMPRESS_COUNT',
    ]);
    expect(desktopWarn.canProceedWithOverride).toBe(true);
  });

  it('enforces Document Scanner mobile (>12 pages / >30 MB) and desktop (>30 pages / >100 MB) soft thresholds', () => {
    expect(
      evaluateGuardrails({
        toolId: 'scan',
        device: mobileIos,
        pageCount: 12,
        totalBytes: 30 * BYTES_PER_MB,
      }).hasSoftWarning,
    ).toBe(false);

    const mobileWarn = evaluateGuardrails({
      toolId: 'scan',
      device: mobileIos,
      pageCount: 13,
      totalBytes: 31 * BYTES_PER_MB,
    });
    expect(mobileWarn.softWarnings.map((w) => w.code)).toEqual(['SCAN_PAGES', 'SCAN_TOTAL_SIZE']);
    expect(mobileWarn.canProceedWithOverride).toBe(true);

    expect(
      evaluateGuardrails({
        toolId: 'scan',
        device: desktop,
        pageCount: 30,
        totalBytes: 100 * BYTES_PER_MB,
      }).hasSoftWarning,
    ).toBe(false);

    const desktopWarn = evaluateGuardrails({
      toolId: 'scan',
      device: desktop,
      pageCount: 31,
      totalBytes: 101 * BYTES_PER_MB,
    });
    expect(desktopWarn.softWarnings.map((w) => w.code)).toEqual(['SCAN_PAGES', 'SCAN_TOTAL_SIZE']);
    expect(desktopWarn.canProceedWithOverride).toBe(true);
  });

  it('enforces Video mobile (>100 MB / >60 s) and desktop (>500 MB / >300 s) soft thresholds', () => {
    expect(
      evaluateGuardrails({
        toolId: 'video',
        device: mobileIos,
        totalBytes: 100 * BYTES_PER_MB,
        durationSeconds: 60,
      }).hasSoftWarning,
    ).toBe(false);

    const mobileWarn = evaluateGuardrails({
      toolId: 'video',
      device: mobileIos,
      totalBytes: 101 * BYTES_PER_MB,
      durationSeconds: 61,
    });
    expect(mobileWarn.softWarnings.map((w) => w.code)).toEqual(['VIDEO_SIZE', 'VIDEO_DURATION']);
    expect(mobileWarn.canProceedWithOverride).toBe(true);

    expect(
      evaluateGuardrails({
        toolId: 'video',
        device: desktop,
        totalBytes: 500 * BYTES_PER_MB,
        durationSeconds: 300,
      }).hasSoftWarning,
    ).toBe(false);

    const desktopWarn = evaluateGuardrails({
      toolId: 'video',
      device: desktop,
      totalBytes: 501 * BYTES_PER_MB,
      durationSeconds: 301,
    });
    expect(desktopWarn.softWarnings.map((w) => w.code)).toEqual(['VIDEO_SIZE', 'VIDEO_DURATION']);
    expect(desktopWarn.canProceedWithOverride).toBe(true);
  });

  it('enforces Video-to-GIF mobile (>50 MB / >10s / >120 frames) and desktop (>200 MB / >20s / >250 frames) soft thresholds', () => {
    expect(
      evaluateGuardrails({
        toolId: 'gif',
        device: mobileIos,
        totalBytes: 50 * BYTES_PER_MB,
        clipDurationSeconds: 10,
        frameCount: 120,
      }).hasSoftWarning,
    ).toBe(false);

    const mobileWarn = evaluateGuardrails({
      toolId: 'gif',
      device: mobileIos,
      totalBytes: 51 * BYTES_PER_MB,
      clipDurationSeconds: 10.1,
      frameCount: 121,
    });
    expect(mobileWarn.softWarnings.map((w) => w.code)).toEqual([
      'GIF_VIDEO_SIZE',
      'GIF_CLIP_DURATION',
      'GIF_FRAME_COUNT',
    ]);
    expect(mobileWarn.canProceedWithOverride).toBe(true);

    expect(
      evaluateGuardrails({
        toolId: 'gif',
        device: desktop,
        totalBytes: 200 * BYTES_PER_MB,
        clipDurationSeconds: 20,
        frameCount: 250,
      }).hasSoftWarning,
    ).toBe(false);

    const desktopWarn = evaluateGuardrails({
      toolId: 'gif',
      device: desktop,
      totalBytes: 201 * BYTES_PER_MB,
      clipDurationSeconds: 20.5,
      frameCount: 251,
    });
    expect(desktopWarn.softWarnings.map((w) => w.code)).toEqual([
      'GIF_VIDEO_SIZE',
      'GIF_CLIP_DURATION',
      'GIF_FRAME_COUNT',
    ]);
    expect(desktopWarn.canProceedWithOverride).toBe(true);
  });

  it('enforces OCR mobile (>12 MP / >5 PDF pages, 4096 px clamp) and desktop (>40 MP / >20 PDF pages) guardrails', () => {
    expect(
      evaluateGuardrails({
        toolId: 'ocr',
        device: mobileIos,
        imageWidth: 4000,
        imageHeight: 3000,
        pageCount: 5,
      }).hasSoftWarning,
    ).toBe(false);

    const mobileWarn = evaluateGuardrails({
      toolId: 'ocr',
      device: mobileIos,
      imageWidth: 5000,
      imageHeight: 3000,
      pageCount: 6,
    });
    expect(mobileWarn.softWarnings.map((w) => w.code)).toEqual(['OCR_MEGAPIXELS', 'OCR_PDF_PAGES']);
    expect(mobileWarn.fatalFlags.shouldClampCanvasEdge).toBe(true);
    expect(mobileWarn.fatalFlags.clampMaxEdgePx).toBe(MOBILE_EDIT_MAX_EDGE_PX);
    expect(mobileWarn.canProceedWithOverride).toBe(true);

    expect(
      evaluateGuardrails({
        toolId: 'ocr',
        device: desktop,
        imageWidth: 8000,
        imageHeight: 5000,
        pageCount: 20,
      }).hasSoftWarning,
    ).toBe(false);

    const desktopWarn = evaluateGuardrails({
      toolId: 'ocr',
      device: desktop,
      imageWidth: 8001,
      imageHeight: 5000,
      pageCount: 21,
    });
    expect(desktopWarn.softWarnings.map((w) => w.code)).toEqual([
      'OCR_MEGAPIXELS',
      'OCR_PDF_PAGES',
    ]);
    expect(desktopWarn.fatalFlags.shouldClampCanvasEdge).toBe(false);
    expect(desktopWarn.canProceedWithOverride).toBe(true);
  });

  it('enforces Background Remover mobile (>12 MP / >20 MB, 4096 px clamp) and desktop (>40 MP / >50 MB) guardrails', () => {
    expect(
      evaluateGuardrails({
        toolId: 'bg',
        device: mobileIos,
        totalBytes: 20 * BYTES_PER_MB,
        imageWidth: 4000,
        imageHeight: 3000,
      }).hasSoftWarning,
    ).toBe(false);

    const mobileWarn = evaluateGuardrails({
      toolId: 'bg',
      device: mobileIos,
      totalBytes: 21 * BYTES_PER_MB,
      imageWidth: 5000,
      imageHeight: 3000,
    });
    expect(mobileWarn.softWarnings.map((w) => w.code)).toEqual(['BG_MEGAPIXELS', 'BG_SIZE']);
    expect(mobileWarn.fatalFlags.shouldClampCanvasEdge).toBe(true);
    expect(mobileWarn.fatalFlags.clampMaxEdgePx).toBe(MOBILE_EDIT_MAX_EDGE_PX);
    expect(mobileWarn.canProceedWithOverride).toBe(true);

    expect(
      evaluateGuardrails({
        toolId: 'bg',
        device: desktop,
        totalBytes: 50 * BYTES_PER_MB,
        imageWidth: 8000,
        imageHeight: 5000,
      }).hasSoftWarning,
    ).toBe(false);

    const desktopWarn = evaluateGuardrails({
      toolId: 'bg',
      device: desktop,
      totalBytes: 51 * BYTES_PER_MB,
      imageWidth: 8001,
      imageHeight: 5000,
    });
    expect(desktopWarn.softWarnings.map((w) => w.code)).toEqual(['BG_MEGAPIXELS', 'BG_SIZE']);
    expect(desktopWarn.fatalFlags.shouldClampCanvasEdge).toBe(false);
    expect(desktopWarn.canProceedWithOverride).toBe(true);
  });

  it('defines a guardrail policy for every registered Tool in SUITE_TOOLS', () => {
    for (const tool of SUITE_TOOLS) {
      const result = evaluateGuardrails({ toolId: tool.id, device: desktop });
      expect(result.hasSoftWarning).toBe(false);
      expect(result.canProceedWithOverride).toBe(true);
    }
  });
});
