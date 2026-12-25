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

type GuardrailMetric =
  | 'totalBytes'
  | 'fileCount'
  | 'itemCount'
  | 'pageCount'
  | 'pixels'
  | 'durationSeconds'
  | 'clipDurationSeconds'
  | 'frameCount';

interface SoftGuardrailRule {
  readonly code: GuardrailWarning['code'];
  readonly metric: GuardrailMetric;
  readonly mobileLimit: number;
  readonly desktopLimit: number;
  readonly formatMessage: (limit: number, isMobile: boolean) => string;
}

type CanvasFatalMode =
  | 'mobile-ios-pixel-limit'
  | 'mobile-or-ios-pixel-limit'
  | 'mobile-clamp-edge-or-pixels'
  | 'edit-lossless-aware';

interface ToolGuardrailPolicy {
  readonly rules: readonly SoftGuardrailRule[];
  readonly canvasFatal?: CanvasFatalMode;
  readonly armoredFragmentLimitBytes?: number;
}

const PDF_SIZE_RULE: SoftGuardrailRule = {
  code: 'PDF_SIZE',
  metric: 'totalBytes',
  mobileLimit: 25 * BYTES_PER_MB,
  desktopLimit: 100 * BYTES_PER_MB,
  formatMessage: (_limit, isMobile) =>
    `Large PDF input (> ${isMobile ? '25 MB' : '100 MB'}) may be slow or exhaust memory on this device.`,
};

function pdfPagesRule(mobileLimit: number, desktopLimit: number): SoftGuardrailRule {
  return {
    code: 'PDF_PAGES',
    metric: 'pageCount',
    mobileLimit,
    desktopLimit,
    formatMessage: (limit) =>
      `Document has over ${limit} pages; processing runs sequentially to protect memory.`,
  };
}

function imageMegapixelRule(
  code: 'OCR_MEGAPIXELS' | 'EDIT_MEGAPIXELS' | 'PASSPORT_MEGAPIXELS' | 'BG_MEGAPIXELS',
  noun: string,
  suffix: string,
): SoftGuardrailRule {
  return {
    code,
    metric: 'pixels',
    mobileLimit: 12 * 1_000_000,
    desktopLimit: 40 * 1_000_000,
    formatMessage: (_limit, isMobile) =>
      `High-resolution ${noun} (> ${isMobile ? '12 MP' : '40 MP'}) ${suffix}`,
  };
}

function imageSizeRule(code: 'EDIT_SIZE' | 'PASSPORT_SIZE' | 'BG_SIZE'): SoftGuardrailRule {
  return {
    code,
    metric: 'totalBytes',
    mobileLimit: 20 * BYTES_PER_MB,
    desktopLimit: 50 * BYTES_PER_MB,
    formatMessage: (_limit, isMobile) =>
      `Large image file (> ${isMobile ? '20 MB' : '50 MB'}) may pressure browser memory.`,
  };
}

const STANDARD_PDF_PAGES_RULE = pdfPagesRule(40, 150);

const TOOL_GUARDRAIL_POLICIES: Readonly<Record<ToolId, ToolGuardrailPolicy>> = {
  pdf: {
    rules: [PDF_SIZE_RULE, STANDARD_PDF_PAGES_RULE],
    canvasFatal: 'mobile-ios-pixel-limit',
  },
  'pdf-compress': {
    rules: [
      PDF_SIZE_RULE,
      STANDARD_PDF_PAGES_RULE,
      {
        code: 'PDF_COMPRESS_COUNT',
        metric: 'fileCount',
        mobileLimit: 5,
        desktopLimit: 20,
        formatMessage: (limit) =>
          `Large batch (> ${limit} PDFs) will compress sequentially to protect memory.`,
      },
    ],
  },
  'pdf-to-image': {
    rules: [PDF_SIZE_RULE, pdfPagesRule(30, 150)],
  },
  'pdf-to-md': {
    rules: [PDF_SIZE_RULE, pdfPagesRule(60, 250)],
  },
  sign: {
    rules: [PDF_SIZE_RULE, STANDARD_PDF_PAGES_RULE],
  },
  fill: {
    rules: [PDF_SIZE_RULE, STANDARD_PDF_PAGES_RULE],
  },
  invoice: {
    rules: [
      {
        code: 'INVOICE_LINE_ITEMS',
        metric: 'itemCount',
        mobileLimit: 100,
        desktopLimit: 100,
        formatMessage: () =>
          'Over 100 line items will span multiple PDF pages and may take a moment to render.',
      },
      {
        code: 'INVOICE_LOGO_SIZE',
        metric: 'totalBytes',
        mobileLimit: 5 * BYTES_PER_MB,
        desktopLimit: 5 * BYTES_PER_MB,
        formatMessage: () =>
          'Logo image exceeds 5 MB; it will be downscaled and EXIF-stripped before embedding.',
      },
    ],
  },
  resume: {
    rules: [
      {
        code: 'RESUME_PAGES',
        metric: 'pageCount',
        mobileLimit: 3,
        desktopLimit: 3,
        formatMessage: () =>
          'Resume exceeds 3 pages; most ATS parsers and recruiters prefer 1–2 pages.',
      },
    ],
  },
  ocr: {
    rules: [
      imageMegapixelRule(
        'OCR_MEGAPIXELS',
        'image',
        'may be slow or require scaling on this device.',
      ),
      {
        code: 'OCR_PDF_PAGES',
        metric: 'pageCount',
        mobileLimit: 5,
        desktopLimit: 20,
        formatMessage: (limit) =>
          `Over ${limit} PDF pages selected; OCR runs sequentially to protect memory.`,
      },
    ],
    canvasFatal: 'mobile-clamp-edge-or-pixels',
  },
  compress: {
    rules: [
      {
        code: 'COMPRESS_COUNT',
        metric: 'fileCount',
        mobileLimit: 20,
        desktopLimit: 50,
        formatMessage: (limit) =>
          `Large batch (> ${limit} images) will process one at a time and may take a moment.`,
      },
      {
        code: 'COMPRESS_TOTAL_SIZE',
        metric: 'totalBytes',
        mobileLimit: 50 * BYTES_PER_MB,
        desktopLimit: 250 * BYTES_PER_MB,
        formatMessage: (_limit, isMobile) =>
          `Large total batch size (> ${isMobile ? '50 MB' : '250 MB'}) may pressure browser memory.`,
      },
    ],
    canvasFatal: 'mobile-or-ios-pixel-limit',
  },
  edit: {
    rules: [
      imageMegapixelRule('EDIT_MEGAPIXELS', 'image', 'may require scaling on this device.'),
      imageSizeRule('EDIT_SIZE'),
    ],
    canvasFatal: 'edit-lossless-aware',
  },
  passport: {
    rules: [
      imageMegapixelRule('PASSPORT_MEGAPIXELS', 'photo', 'may require scaling on this device.'),
      imageSizeRule('PASSPORT_SIZE'),
    ],
    canvasFatal: 'mobile-clamp-edge-or-pixels',
  },
  stitch: {
    rules: [
      {
        code: 'STITCH_COUNT',
        metric: 'fileCount',
        mobileLimit: 8,
        desktopLimit: 20,
        formatMessage: (limit) =>
          `Large stitch batch (> ${limit} images) may be slow or scaled down to stay within browser canvas limits.`,
      },
      {
        code: 'STITCH_TOTAL_SIZE',
        metric: 'totalBytes',
        mobileLimit: 30 * BYTES_PER_MB,
        desktopLimit: 100 * BYTES_PER_MB,
        formatMessage: (_limit, isMobile) =>
          `Large total image size (> ${isMobile ? '30 MB' : '100 MB'}) may pressure browser memory.`,
      },
    ],
  },
  scan: {
    rules: [
      {
        code: 'SCAN_PAGES',
        metric: 'pageCount',
        mobileLimit: 12,
        desktopLimit: 30,
        formatMessage: (limit) =>
          `Over ${limit} scanned pages will process sequentially and may pressure device memory.`,
      },
      {
        code: 'SCAN_TOTAL_SIZE',
        metric: 'totalBytes',
        mobileLimit: 30 * BYTES_PER_MB,
        desktopLimit: 100 * BYTES_PER_MB,
        formatMessage: (_limit, isMobile) =>
          `Large photo batch (> ${isMobile ? '30 MB' : '100 MB'}) may be slow or pressure memory on this device.`,
      },
    ],
  },
  bg: {
    rules: [
      imageMegapixelRule('BG_MEGAPIXELS', 'image', 'may require scaling on this device.'),
      imageSizeRule('BG_SIZE'),
    ],
    canvasFatal: 'mobile-clamp-edge-or-pixels',
  },
  gif: {
    rules: [
      {
        code: 'GIF_VIDEO_SIZE',
        metric: 'totalBytes',
        mobileLimit: 50 * BYTES_PER_MB,
        desktopLimit: 200 * BYTES_PER_MB,
        formatMessage: (_limit, isMobile) =>
          `Large video file (> ${isMobile ? '50 MB' : '200 MB'}) may pressure browser memory on this device.`,
      },
      {
        code: 'GIF_CLIP_DURATION',
        metric: 'clipDurationSeconds',
        mobileLimit: 10,
        desktopLimit: 20,
        formatMessage: (limit) =>
          `Trimmed clip exceeds ${limit}s; shorter clips produce much smaller GIFs and encode faster.`,
      },
      {
        code: 'GIF_FRAME_COUNT',
        metric: 'frameCount',
        mobileLimit: 120,
        desktopLimit: 250,
        formatMessage: (limit) =>
          `Clip exceeds ${limit} frames; lower FPS or trim shorter to keep GIF size and RAM safe.`,
      },
    ],
  },
  video: {
    rules: [
      {
        code: 'VIDEO_SIZE',
        metric: 'totalBytes',
        mobileLimit: 100 * BYTES_PER_MB,
        desktopLimit: 500 * BYTES_PER_MB,
        formatMessage: (_limit, isMobile) =>
          `Large video file (> ${isMobile ? '100 MB' : '500 MB'}) may be slow or pressure memory on this device.`,
      },
      {
        code: 'VIDEO_DURATION',
        metric: 'durationSeconds',
        mobileLimit: 60,
        desktopLimit: 300,
        formatMessage: (_limit, isMobile) =>
          `Trimmed clip exceeds ${isMobile ? '60 seconds' : '5 minutes'}; local encoding may take a moment.`,
      },
    ],
  },
  lock: {
    rules: [
      {
        code: 'LOCK_FILE_SIZE',
        metric: 'totalBytes',
        mobileLimit: 50 * BYTES_PER_MB,
        desktopLimit: 200 * BYTES_PER_MB,
        formatMessage: (_limit, isMobile) =>
          `Large encrypted file (> ${isMobile ? '50 MB' : '200 MB'}) may require substantial memory on this device.`,
      },
    ],
    armoredFragmentLimitBytes: LOCK_FRAGMENT_MAX_BYTES,
  },
};

/**
 * Evaluates SPEC §5.1 soft amber guardrail warnings and browser-fatal technical flags.
 */
export function evaluateGuardrails(input: GuardrailInput): GuardrailResult {
  const policy = TOOL_GUARDRAIL_POLICIES[input.toolId];
  const { isMobile, isIosSafari } = input.device;
  const totalBytes = input.totalBytes ?? 0;
  const pixels = computePixels(input.imageWidth, input.imageHeight);
  const maxEdge = Math.max(input.imageWidth ?? 0, input.imageHeight ?? 0);

  const metrics: Record<GuardrailMetric, number> = {
    totalBytes,
    fileCount: input.fileCount ?? 0,
    itemCount: input.itemCount ?? 0,
    pageCount: input.pageCount ?? 0,
    pixels,
    durationSeconds: input.durationSeconds ?? 0,
    clipDurationSeconds: input.clipDurationSeconds ?? 0,
    frameCount: input.frameCount ?? 0,
  };

  const warnings: GuardrailWarning[] = [];
  for (const rule of policy.rules) {
    const limit = isMobile ? rule.mobileLimit : rule.desktopLimit;
    if (metrics[rule.metric] > limit) {
      warnings.push({
        code: rule.code,
        message: rule.formatMessage(limit, isMobile),
      });
    }
  }

  let exceedsIosCanvasLimit = false;
  let shouldClampCanvasEdge = false;
  let clampMaxEdgePx: number | null = null;
  let exceedsLosslessBypassLimit = false;

  switch (policy.canvasFatal) {
    case 'mobile-ios-pixel-limit':
      if (isMobile && pixels > IOS_MAX_CANVAS_PIXELS) {
        exceedsIosCanvasLimit = true;
      }
      break;
    case 'mobile-or-ios-pixel-limit':
      if ((isIosSafari || isMobile) && pixels > IOS_MAX_CANVAS_PIXELS) {
        exceedsIosCanvasLimit = true;
      }
      break;
    case 'mobile-clamp-edge-or-pixels':
      if (isMobile && (maxEdge > MOBILE_EDIT_MAX_EDGE_PX || pixels > IOS_MAX_CANVAS_PIXELS)) {
        shouldClampCanvasEdge = true;
        clampMaxEdgePx = MOBILE_EDIT_MAX_EDGE_PX;
      }
      break;
    case 'edit-lossless-aware':
      if (input.isLosslessMetadataOnly) {
        if (totalBytes > EDIT_LOSSLESS_MAX_BYTES) {
          exceedsLosslessBypassLimit = true;
        }
      } else {
        if (isMobile && maxEdge > MOBILE_EDIT_MAX_EDGE_PX) {
          shouldClampCanvasEdge = true;
          clampMaxEdgePx = MOBILE_EDIT_MAX_EDGE_PX;
        }
        if (isIosSafari && pixels > IOS_MAX_CANVAS_PIXELS) {
          exceedsIosCanvasLimit = true;
        }
      }
      break;
    case undefined:
      break;
  }

  const useArmoredTextBlock =
    policy.armoredFragmentLimitBytes !== undefined &&
    (input.plaintextBytes ?? 0) > policy.armoredFragmentLimitBytes;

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
