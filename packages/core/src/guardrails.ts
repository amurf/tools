import type { ToolId } from './tools.ts';

export const BYTES_PER_MB = 1024 * 1024;
export const IOS_MAX_CANVAS_PIXELS = 16_777_216; // 4096 x 4096
export const MOBILE_EDIT_MAX_EDGE_PX = 4096;
export const LOCK_FRAGMENT_MAX_BYTES = 4096;
export const EDIT_LOSSLESS_MAX_BYTES = 50 * BYTES_PER_MB;

export interface DeviceProfile {
  readonly isMobile: boolean;
  readonly isIosSafari: boolean;
}

export interface GuardrailWarning {
  readonly code:
    | 'PDF_SIZE'
    | 'PDF_PAGES'
    | 'PDF_COMPRESS_COUNT'
    | 'INVOICE_LINE_ITEMS'
    | 'INVOICE_LOGO_SIZE'
    | 'RESUME_PAGES'
    | 'OCR_MEGAPIXELS'
    | 'OCR_PDF_PAGES'
    | 'COMPRESS_COUNT'
    | 'COMPRESS_TOTAL_SIZE'
    | 'EDIT_MEGAPIXELS'
    | 'EDIT_SIZE'
    | 'PASSPORT_MEGAPIXELS'
    | 'PASSPORT_SIZE'
    | 'STITCH_COUNT'
    | 'STITCH_TOTAL_SIZE'
    | 'SCAN_PAGES'
    | 'SCAN_TOTAL_SIZE'
    | 'BG_MEGAPIXELS'
    | 'BG_SIZE'
    | 'GIF_VIDEO_SIZE'
    | 'GIF_CLIP_DURATION'
    | 'GIF_FRAME_COUNT'
    | 'VIDEO_SIZE'
    | 'VIDEO_DURATION'
    | 'LOCK_FILE_SIZE';
  readonly message: string;
}

export interface GuardrailFatalFlags {
  readonly exceedsIosCanvasLimit: boolean;
  readonly shouldClampCanvasEdge: boolean;
  readonly clampMaxEdgePx: number | null;
  readonly useArmoredTextBlock: boolean;
  readonly exceedsLosslessBypassLimit: boolean;
}

export interface GuardrailResult {
  readonly softWarnings: readonly GuardrailWarning[];
  readonly hasSoftWarning: boolean;
  readonly fatalFlags: GuardrailFatalFlags;
  readonly canProceedWithOverride: boolean;
}

export interface GuardrailInput {
  readonly toolId: ToolId;
  readonly device: DeviceProfile;
  readonly totalBytes?: number;
  readonly fileCount?: number;
  readonly itemCount?: number;
  readonly pageCount?: number;
  readonly imageWidth?: number;
  readonly imageHeight?: number;
  readonly durationSeconds?: number;
  readonly clipDurationSeconds?: number;
  readonly frameCount?: number;
  readonly plaintextBytes?: number;
  readonly isLosslessMetadataOnly?: boolean;
}

export function detectDeviceProfile(env?: {
  readonly userAgent?: string;
  readonly viewportWidth?: number;
  readonly coarsePointer?: boolean;
}): DeviceProfile {
  const ua = env?.userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const width = env?.viewportWidth ?? (typeof window !== 'undefined' ? window.innerWidth : 1280);
  const coarsePointer =
    env?.coarsePointer ??
    (typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches);

  const isIosUa =
    /iPhone|iPad|iPod/i.test(ua) ||
    (/Macintosh/i.test(ua) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1);
  const isSafariUa = /Safari/i.test(ua) && !/Chrome|CriOS|FxiOS|Edg/i.test(ua);
  const isIosSafari = isIosUa && (isSafariUa || /AppleWebKit/i.test(ua));
  const isMobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  const isMobile = isMobileUa || isIosUa || (width > 0 && width < 768) || coarsePointer;

  return {
    isMobile,
    isIosSafari,
  };
}

function computePixels(width?: number, height?: number): number {
  if (!width || !height || width <= 0 || height <= 0) {
    return 0;
  }
  return width * height;
}

/**
 * Evaluates SPEC §5.1 soft amber guardrail warnings and browser-fatal technical flags.
 */
export function evaluateGuardrails(input: GuardrailInput): GuardrailResult {
  const warnings: GuardrailWarning[] = [];
  const totalBytes = input.totalBytes ?? 0;
  const fileCount = input.fileCount ?? 0;
  const itemCount = input.itemCount ?? 0;
  const pageCount = input.pageCount ?? 0;
  const durationSeconds = input.durationSeconds ?? 0;
  const pixels = computePixels(input.imageWidth, input.imageHeight);
  const maxEdge = Math.max(input.imageWidth ?? 0, input.imageHeight ?? 0);
  const { isMobile, isIosSafari } = input.device;

  let exceedsIosCanvasLimit = false;
  let shouldClampCanvasEdge = false;
  let clampMaxEdgePx: number | null = null;
  let useArmoredTextBlock = false;
  let exceedsLosslessBypassLimit = false;

  switch (input.toolId) {
    case 'pdf':
    case 'pdf-compress':
    case 'pdf-to-image':
    case 'pdf-to-md':
    case 'sign':
    case 'fill': {
      const maxBytes = (isMobile ? 25 : 100) * BYTES_PER_MB;
      const maxPages =
        input.toolId === 'pdf-to-md'
          ? isMobile
            ? 60
            : 250
          : isMobile
            ? input.toolId === 'pdf-to-image'
              ? 30
              : 40
            : 150;
      if (totalBytes > maxBytes) {
        warnings.push({
          code: 'PDF_SIZE',
          message: `Large PDF input (> ${isMobile ? '25 MB' : '100 MB'}) may be slow or exhaust memory on this device.`,
        });
      }
      if (pageCount > maxPages) {
        warnings.push({
          code: 'PDF_PAGES',
          message: `Document has over ${maxPages} pages; processing runs sequentially to protect memory.`,
        });
      }
      if (input.toolId === 'pdf-compress') {
        const maxFiles = isMobile ? 5 : 20;
        if (fileCount > maxFiles) {
          warnings.push({
            code: 'PDF_COMPRESS_COUNT',
            message: `Large batch (> ${maxFiles} PDFs) will compress sequentially to protect memory.`,
          });
        }
      }
      if (input.toolId === 'pdf' && isMobile && pixels > IOS_MAX_CANVAS_PIXELS) {
        exceedsIosCanvasLimit = true;
      }
      break;
    }

    case 'invoice': {
      if (itemCount > 100) {
        warnings.push({
          code: 'INVOICE_LINE_ITEMS',
          message:
            'Over 100 line items will span multiple PDF pages and may take a moment to render.',
        });
      }
      if (totalBytes > 5 * BYTES_PER_MB) {
        warnings.push({
          code: 'INVOICE_LOGO_SIZE',
          message:
            'Logo image exceeds 5 MB; it will be downscaled and EXIF-stripped before embedding.',
        });
      }
      break;
    }

    case 'resume': {
      if (pageCount > 3) {
        warnings.push({
          code: 'RESUME_PAGES',
          message: 'Resume exceeds 3 pages; most ATS parsers and recruiters prefer 1–2 pages.',
        });
      }
      break;
    }

    case 'ocr': {
      const maxPixels = (isMobile ? 12 : 40) * 1_000_000;
      const maxPages = isMobile ? 5 : 20;
      if (pixels > maxPixels) {
        warnings.push({
          code: 'OCR_MEGAPIXELS',
          message: `High-resolution image (> ${isMobile ? '12 MP' : '40 MP'}) may be slow or require scaling on this device.`,
        });
      }
      if (pageCount > maxPages) {
        warnings.push({
          code: 'OCR_PDF_PAGES',
          message: `Over ${maxPages} PDF pages selected; OCR runs sequentially to protect memory.`,
        });
      }
      if (isMobile && (maxEdge > MOBILE_EDIT_MAX_EDGE_PX || pixels > IOS_MAX_CANVAS_PIXELS)) {
        shouldClampCanvasEdge = true;
        clampMaxEdgePx = MOBILE_EDIT_MAX_EDGE_PX;
      }
      break;
    }

    case 'compress': {
      const maxImages = isMobile ? 20 : 50;
      const maxBytes = (isMobile ? 50 : 250) * BYTES_PER_MB;
      if (fileCount > maxImages) {
        warnings.push({
          code: 'COMPRESS_COUNT',
          message: `Large batch (> ${maxImages} images) will process one at a time and may take a moment.`,
        });
      }
      if (totalBytes > maxBytes) {
        warnings.push({
          code: 'COMPRESS_TOTAL_SIZE',
          message: `Large total batch size (> ${isMobile ? '50 MB' : '250 MB'}) may pressure browser memory.`,
        });
      }
      if ((isIosSafari || isMobile) && pixels > IOS_MAX_CANVAS_PIXELS) {
        exceedsIosCanvasLimit = true;
      }
      break;
    }

    case 'edit': {
      const maxPixels = (isMobile ? 12 : 40) * 1_000_000;
      const maxBytes = (isMobile ? 20 : 50) * BYTES_PER_MB;
      if (pixels > maxPixels) {
        warnings.push({
          code: 'EDIT_MEGAPIXELS',
          message: `High-resolution image (> ${isMobile ? '12 MP' : '40 MP'}) may require scaling on this device.`,
        });
      }
      if (totalBytes > maxBytes) {
        warnings.push({
          code: 'EDIT_SIZE',
          message: `Large image file (> ${isMobile ? '20 MB' : '50 MB'}) may pressure browser memory.`,
        });
      }
      if (input.isLosslessMetadataOnly) {
        if (totalBytes > EDIT_LOSSLESS_MAX_BYTES) {
          exceedsLosslessBypassLimit = true;
        }
      } else if (isMobile && maxEdge > MOBILE_EDIT_MAX_EDGE_PX) {
        shouldClampCanvasEdge = true;
        clampMaxEdgePx = MOBILE_EDIT_MAX_EDGE_PX;
      }
      if (!input.isLosslessMetadataOnly && isIosSafari && pixels > IOS_MAX_CANVAS_PIXELS) {
        exceedsIosCanvasLimit = true;
      }
      break;
    }

    case 'passport': {
      const maxPixels = (isMobile ? 12 : 40) * 1_000_000;
      const maxBytes = (isMobile ? 20 : 50) * BYTES_PER_MB;
      if (pixels > maxPixels) {
        warnings.push({
          code: 'PASSPORT_MEGAPIXELS',
          message: `High-resolution photo (> ${isMobile ? '12 MP' : '40 MP'}) may require scaling on this device.`,
        });
      }
      if (totalBytes > maxBytes) {
        warnings.push({
          code: 'PASSPORT_SIZE',
          message: `Large image file (> ${isMobile ? '20 MB' : '50 MB'}) may pressure browser memory.`,
        });
      }
      if (isMobile && (maxEdge > MOBILE_EDIT_MAX_EDGE_PX || pixels > IOS_MAX_CANVAS_PIXELS)) {
        shouldClampCanvasEdge = true;
        clampMaxEdgePx = MOBILE_EDIT_MAX_EDGE_PX;
      }
      break;
    }

    case 'stitch': {
      const maxImages = isMobile ? 8 : 20;
      const maxBytes = (isMobile ? 30 : 100) * BYTES_PER_MB;
      if (fileCount > maxImages) {
        warnings.push({
          code: 'STITCH_COUNT',
          message: `Large stitch batch (> ${maxImages} images) may be slow or scaled down to stay within browser canvas limits.`,
        });
      }
      if (totalBytes > maxBytes) {
        warnings.push({
          code: 'STITCH_TOTAL_SIZE',
          message: `Large total image size (> ${isMobile ? '30 MB' : '100 MB'}) may pressure browser memory.`,
        });
      }
      break;
    }

    case 'scan': {
      const maxPages = isMobile ? 12 : 30;
      const maxBytes = (isMobile ? 30 : 100) * BYTES_PER_MB;
      if (pageCount > maxPages) {
        warnings.push({
          code: 'SCAN_PAGES',
          message: `Over ${maxPages} scanned pages will process sequentially and may pressure device memory.`,
        });
      }
      if (totalBytes > maxBytes) {
        warnings.push({
          code: 'SCAN_TOTAL_SIZE',
          message: `Large photo batch (> ${isMobile ? '30 MB' : '100 MB'}) may be slow or pressure memory on this device.`,
        });
      }
      break;
    }

    case 'bg': {
      const maxPixels = (isMobile ? 12 : 40) * 1_000_000;
      const maxBytes = (isMobile ? 20 : 50) * BYTES_PER_MB;
      if (pixels > maxPixels) {
        warnings.push({
          code: 'BG_MEGAPIXELS',
          message: `High-resolution image (> ${isMobile ? '12 MP' : '40 MP'}) may require scaling on this device.`,
        });
      }
      if (totalBytes > maxBytes) {
        warnings.push({
          code: 'BG_SIZE',
          message: `Large image file (> ${isMobile ? '20 MB' : '50 MB'}) may pressure browser memory.`,
        });
      }
      if (isMobile && (maxEdge > MOBILE_EDIT_MAX_EDGE_PX || pixels > IOS_MAX_CANVAS_PIXELS)) {
        shouldClampCanvasEdge = true;
        clampMaxEdgePx = MOBILE_EDIT_MAX_EDGE_PX;
      }
      break;
    }

    case 'gif': {
      const maxBytes = (isMobile ? 50 : 200) * BYTES_PER_MB;
      const maxSeconds = isMobile ? 10 : 20;
      const maxFrames = isMobile ? 120 : 250;
      const clipSeconds = input.clipDurationSeconds ?? 0;
      const frameCount = input.frameCount ?? 0;
      if (totalBytes > maxBytes) {
        warnings.push({
          code: 'GIF_VIDEO_SIZE',
          message: `Large video file (> ${isMobile ? '50 MB' : '200 MB'}) may pressure browser memory on this device.`,
        });
      }
      if (clipSeconds > maxSeconds) {
        warnings.push({
          code: 'GIF_CLIP_DURATION',
          message: `Trimmed clip exceeds ${maxSeconds}s; shorter clips produce much smaller GIFs and encode faster.`,
        });
      }
      if (frameCount > maxFrames) {
        warnings.push({
          code: 'GIF_FRAME_COUNT',
          message: `Clip exceeds ${maxFrames} frames; lower FPS or trim shorter to keep GIF size and RAM safe.`,
        });
      }
      break;
    }

    case 'video': {
      const maxBytes = (isMobile ? 100 : 500) * BYTES_PER_MB;
      const maxDurationSec = isMobile ? 60 : 300;
      if (totalBytes > maxBytes) {
        warnings.push({
          code: 'VIDEO_SIZE',
          message: `Large video file (> ${isMobile ? '100 MB' : '500 MB'}) may be slow or pressure memory on this device.`,
        });
      }
      if (durationSeconds > maxDurationSec) {
        warnings.push({
          code: 'VIDEO_DURATION',
          message: `Trimmed clip exceeds ${isMobile ? '60 seconds' : '5 minutes'}; local encoding may take a moment.`,
        });
      }
      break;
    }

    case 'lock': {
      const maxBytes = (isMobile ? 50 : 200) * BYTES_PER_MB;
      if (totalBytes > maxBytes) {
        warnings.push({
          code: 'LOCK_FILE_SIZE',
          message: `Large encrypted file (> ${isMobile ? '50 MB' : '200 MB'}) may require substantial memory on this device.`,
        });
      }
      if ((input.plaintextBytes ?? 0) > LOCK_FRAGMENT_MAX_BYTES) {
        useArmoredTextBlock = true;
      }
      break;
    }
  }

  return {
    softWarnings: warnings,
    hasSoftWarning: warnings.length > 0,
    fatalFlags: {
      exceedsIosCanvasLimit,
      shouldClampCanvasEdge,
      clampMaxEdgePx,
      useArmoredTextBlock,
      exceedsLosslessBypassLimit,
    },
    canProceedWithOverride: !exceedsIosCanvasLimit,
  };
}
