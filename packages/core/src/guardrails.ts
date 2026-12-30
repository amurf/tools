export const BYTES_PER_MB = 1024 * 1024;
export const IOS_MAX_CANVAS_PIXELS = 16_777_216;
export const MOBILE_EDIT_MAX_EDGE_PX = 4096;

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
export type CanvasFatalMode = 'mobile-ios-pixel-limit' | 'mobile-clamp-edge-or-pixels';
export interface GuardrailPolicy {
  readonly rules: readonly SoftGuardrailRule[];
  readonly canvasFatal?: CanvasFatalMode;
}

export function detectDeviceProfile(env?: {
  readonly userAgent?: string;
  readonly viewportWidth?: number;
  readonly coarsePointer?: boolean;
}): DeviceProfile {
  const ua = env?.userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const width = env?.viewportWidth ?? (typeof window !== 'undefined' ? window.innerWidth : 1280);
  const coarse =
    env?.coarsePointer ??
    (typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches);
  const isIosUa =
    /iPhone|iPad|iPod/i.test(ua) ||
    (/Macintosh/i.test(ua) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1);
  const isSafariUa = /Safari/i.test(ua) && !/Chrome|CriOS|FxiOS|Edg/i.test(ua);
  return {
    isMobile:
      /Android|iPhone|iPad|iPod|Mobile/i.test(ua) ||
      isIosUa ||
      (width > 0 && width < 768) ||
      coarse,
    isIosSafari: isIosUa && (isSafariUa || /AppleWebKit/i.test(ua)),
  };
}

export const PDF_SIZE_GUARDRAIL_RULE: SoftGuardrailRule = {
  code: 'PDF_SIZE',
  metric: 'totalBytes',
  mobileLimit: 25 * BYTES_PER_MB,
  desktopLimit: 100 * BYTES_PER_MB,
  formatMessage: (_limit, isMobile) =>
    `Large PDF input (> ${isMobile ? '25 MB' : '100 MB'}) may be slow or exhaust memory on this device.`,
};

export const createPdfPagesGuardrailRule = (
  mobileLimit = 40,
  desktopLimit = 150,
): SoftGuardrailRule => ({
  code: 'PDF_PAGES',
  metric: 'pageCount',
  mobileLimit,
  desktopLimit,
  formatMessage: (limit) =>
    `Document has over ${limit} pages; processing runs sequentially to protect memory.`,
});

export const createImageMegapixelGuardrailRule = (
  code: string,
  noun: string,
  suffix: string,
): SoftGuardrailRule => ({
  code,
  metric: 'pixels',
  mobileLimit: 12_000_000,
  desktopLimit: 40_000_000,
  formatMessage: (_limit, isMobile) =>
    `High-resolution ${noun} (> ${isMobile ? '12 MP' : '40 MP'}) ${suffix}`,
});

export const createImageSizeGuardrailRule = (code: string): SoftGuardrailRule => ({
  code,
  metric: 'totalBytes',
  mobileLimit: 20 * BYTES_PER_MB,
  desktopLimit: 50 * BYTES_PER_MB,
  formatMessage: (_limit, isMobile) =>
    `Large image file (> ${isMobile ? '20 MB' : '50 MB'}) may pressure browser memory.`,
});

export const STANDARD_PDF_GUARDRAIL_POLICY: GuardrailPolicy = {
  rules: [PDF_SIZE_GUARDRAIL_RULE, createPdfPagesGuardrailRule(40, 150)],
};

export function evaluateGuardrails(
  policy: GuardrailPolicy,
  input: GuardrailInput,
): GuardrailResult {
  const { isMobile } = input.device;
  const w = input.imageWidth ?? 0;
  const h = input.imageHeight ?? 0;
  const pixels = w > 0 && h > 0 ? w * h : 0;
  const metrics: Record<GuardrailMetric, number> = {
    totalBytes: input.totalBytes ?? 0,
    fileCount: input.fileCount ?? 0,
    itemCount: input.itemCount ?? 0,
    pageCount: input.pageCount ?? 0,
    pixels,
    durationSeconds: input.durationSeconds ?? 0,
    clipDurationSeconds: input.clipDurationSeconds ?? 0,
    frameCount: input.frameCount ?? 0,
  };

  const softWarnings: GuardrailWarning[] = [];
  for (const rule of policy.rules) {
    const limit = isMobile ? rule.mobileLimit : rule.desktopLimit;
    if (metrics[rule.metric] > limit) {
      softWarnings.push({ code: rule.code, message: rule.formatMessage(limit, isMobile) });
    }
  }

  const exceedsIosCanvasLimit =
    policy.canvasFatal === 'mobile-ios-pixel-limit' && isMobile && pixels > IOS_MAX_CANVAS_PIXELS;
  const shouldClampCanvasEdge =
    policy.canvasFatal === 'mobile-clamp-edge-or-pixels' &&
    isMobile &&
    (Math.max(w, h) > MOBILE_EDIT_MAX_EDGE_PX || pixels > IOS_MAX_CANVAS_PIXELS);

  return {
    softWarnings,
    hasSoftWarning: softWarnings.length > 0,
    fatalFlags: {
      exceedsIosCanvasLimit,
      shouldClampCanvasEdge,
      clampMaxEdgePx: shouldClampCanvasEdge ? MOBILE_EDIT_MAX_EDGE_PX : null,
    },
    canProceedWithOverride: !exceedsIosCanvasLimit,
  };
}
