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
  readonly code: string;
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

export type GuardrailMetric =
  | 'totalBytes'
  | 'fileCount'
  | 'itemCount'
  | 'pageCount'
  | 'pixels'
  | 'durationSeconds'
  | 'clipDurationSeconds'
  | 'frameCount';

export interface SoftGuardrailRule {
  readonly code: string;
  readonly metric: GuardrailMetric;
  readonly mobileLimit: number;
  readonly desktopLimit: number;
  readonly formatMessage: (limit: number, isMobile: boolean) => string;
}

export type CanvasFatalMode =
  | 'mobile-ios-pixel-limit'
  | 'mobile-or-ios-pixel-limit'
  | 'mobile-clamp-edge-or-pixels'
  | 'edit-lossless-aware';

export interface GuardrailPolicy {
  readonly rules: readonly SoftGuardrailRule[];
  readonly canvasFatal?: CanvasFatalMode;
  readonly armoredFragmentLimitBytes?: number;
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

export const PDF_SIZE_GUARDRAIL_RULE: SoftGuardrailRule = {
  code: 'PDF_SIZE',
  metric: 'totalBytes',
  mobileLimit: 25 * BYTES_PER_MB,
  desktopLimit: 100 * BYTES_PER_MB,
  formatMessage: (_limit, isMobile) =>
    `Large PDF input (> ${isMobile ? '25 MB' : '100 MB'}) may be slow or exhaust memory on this device.`,
};

export function createPdfPagesGuardrailRule(
  mobileLimit = 40,
  desktopLimit = 150,
): SoftGuardrailRule {
  return {
    code: 'PDF_PAGES',
    metric: 'pageCount',
    mobileLimit,
    desktopLimit,
    formatMessage: (limit) =>
      `Document has over ${limit} pages; processing runs sequentially to protect memory.`,
  };
}

export function createImageMegapixelGuardrailRule(
  code: string,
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

export function createImageSizeGuardrailRule(code: string): SoftGuardrailRule {
  return {
    code,
    metric: 'totalBytes',
    mobileLimit: 20 * BYTES_PER_MB,
    desktopLimit: 50 * BYTES_PER_MB,
    formatMessage: (_limit, isMobile) =>
      `Large image file (> ${isMobile ? '20 MB' : '50 MB'}) may pressure browser memory.`,
  };
}

export const STANDARD_PDF_GUARDRAIL_POLICY: GuardrailPolicy = {
  rules: [PDF_SIZE_GUARDRAIL_RULE, createPdfPagesGuardrailRule(40, 150)],
};

/**
 * Evaluates a Tool-owned declarative guardrail policy into soft amber warnings
 * and browser-fatal technical flags (SPEC §5.1).
 */
export function evaluateGuardrails(
  policy: GuardrailPolicy,
  input: GuardrailInput,
): GuardrailResult {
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
