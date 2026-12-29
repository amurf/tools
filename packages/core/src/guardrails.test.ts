import { describe, expect, it } from 'vite-plus/test';
import {
  BYTES_PER_MB,
  LOCK_FRAGMENT_MAX_BYTES,
  MOBILE_EDIT_MAX_EDGE_PX,
  PDF_SIZE_GUARDRAIL_RULE,
  STANDARD_PDF_GUARDRAIL_POLICY,
  createImageMegapixelGuardrailRule,
  createImageSizeGuardrailRule,
  createPdfPagesGuardrailRule,
  evaluateGuardrails,
  type DeviceProfile,
  type GuardrailPolicy,
} from './guardrails.ts';

const mobileIos: DeviceProfile = { isMobile: true, isIosSafari: true };
const desktop: DeviceProfile = { isMobile: false, isIosSafari: false };

describe('generic guardrail policy evaluator', () => {
  it('evaluates reusable PDF size & page rules for mobile and desktop thresholds', () => {
    expect(
      evaluateGuardrails(STANDARD_PDF_GUARDRAIL_POLICY, {
        device: mobileIos,
        totalBytes: 25 * BYTES_PER_MB,
        pageCount: 40,
      }).hasSoftWarning,
    ).toBe(false);

    const mobileWarn = evaluateGuardrails(STANDARD_PDF_GUARDRAIL_POLICY, {
      device: mobileIos,
      totalBytes: 26 * BYTES_PER_MB,
      pageCount: 41,
    });
    expect(mobileWarn.softWarnings.map((w) => w.code)).toEqual(['PDF_SIZE', 'PDF_PAGES']);
    expect(mobileWarn.canProceedWithOverride).toBe(true);

    const customPdfPolicy: GuardrailPolicy = {
      rules: [PDF_SIZE_GUARDRAIL_RULE, createPdfPagesGuardrailRule(30, 150)],
      canvasFatal: 'mobile-ios-pixel-limit',
    };
    const pageWarn = evaluateGuardrails(customPdfPolicy, {
      device: mobileIos,
      pageCount: 31,
      imageWidth: 5000,
      imageHeight: 4000,
    });
    expect(pageWarn.softWarnings.map((w) => w.code)).toEqual(['PDF_PAGES']);
    expect(pageWarn.fatalFlags.exceedsIosCanvasLimit).toBe(true);
    expect(pageWarn.canProceedWithOverride).toBe(false);
  });

  it('evaluates image megapixel/size rules and mobile-clamp-edge-or-pixels fatal mode', () => {
    const policy: GuardrailPolicy = {
      rules: [
        createImageMegapixelGuardrailRule('IMG_MP', 'photo', 'may require scaling on this device.'),
        createImageSizeGuardrailRule('IMG_SIZE'),
      ],
      canvasFatal: 'mobile-clamp-edge-or-pixels',
    };

    const mobileWarn = evaluateGuardrails(policy, {
      device: mobileIos,
      totalBytes: 21 * BYTES_PER_MB,
      imageWidth: 5000,
      imageHeight: 3000,
    });
    expect(mobileWarn.softWarnings.map((w) => w.code)).toEqual(['IMG_MP', 'IMG_SIZE']);
    expect(mobileWarn.fatalFlags.shouldClampCanvasEdge).toBe(true);
    expect(mobileWarn.fatalFlags.clampMaxEdgePx).toBe(MOBILE_EDIT_MAX_EDGE_PX);
    expect(mobileWarn.canProceedWithOverride).toBe(true);

    const desktopOk = evaluateGuardrails(policy, {
      device: desktop,
      totalBytes: 50 * BYTES_PER_MB,
      imageWidth: 8000,
      imageHeight: 5000,
    });
    expect(desktopOk.hasSoftWarning).toBe(false);
    expect(desktopOk.fatalFlags.shouldClampCanvasEdge).toBe(false);
  });

  it('evaluates mobile-or-ios-pixel-limit and edit-lossless-aware fatal modes', () => {
    const batchPolicy: GuardrailPolicy = {
      rules: [
        {
          code: 'BATCH_COUNT',
          metric: 'fileCount',
          mobileLimit: 20,
          desktopLimit: 50,
          formatMessage: (limit) => `Over ${limit} files`,
        },
      ],
      canvasFatal: 'mobile-or-ios-pixel-limit',
    };

    const mobileBatch = evaluateGuardrails(batchPolicy, {
      device: mobileIos,
      fileCount: 21,
      imageWidth: 5000,
      imageHeight: 4000,
    });
    expect(mobileBatch.softWarnings.map((w) => w.code)).toEqual(['BATCH_COUNT']);
    expect(mobileBatch.fatalFlags.exceedsIosCanvasLimit).toBe(true);
    expect(mobileBatch.canProceedWithOverride).toBe(false);

    const editPolicy: GuardrailPolicy = {
      rules: [createImageSizeGuardrailRule('EDIT_SIZE')],
      canvasFatal: 'edit-lossless-aware',
    };
    const losslessOk = evaluateGuardrails(editPolicy, {
      device: mobileIos,
      totalBytes: 45 * BYTES_PER_MB,
      imageWidth: 8000,
      imageHeight: 6000,
      isLosslessMetadataOnly: true,
    });
    expect(losslessOk.fatalFlags.shouldClampCanvasEdge).toBe(false);
    expect(losslessOk.fatalFlags.exceedsIosCanvasLimit).toBe(false);
    expect(losslessOk.fatalFlags.exceedsLosslessBypassLimit).toBe(false);

    const losslessOver = evaluateGuardrails(editPolicy, {
      device: desktop,
      totalBytes: 51 * BYTES_PER_MB,
      imageWidth: 8000,
      imageHeight: 6000,
      isLosslessMetadataOnly: true,
    });
    expect(losslessOver.fatalFlags.exceedsLosslessBypassLimit).toBe(true);
  });

  it('evaluates armoredFragmentLimitBytes for Secret Locker text payloads', () => {
    const lockPolicy: GuardrailPolicy = {
      rules: [],
      armoredFragmentLimitBytes: LOCK_FRAGMENT_MAX_BYTES,
    };

    expect(
      evaluateGuardrails(lockPolicy, {
        device: desktop,
        plaintextBytes: LOCK_FRAGMENT_MAX_BYTES,
      }).fatalFlags.useArmoredTextBlock,
    ).toBe(false);

    expect(
      evaluateGuardrails(lockPolicy, {
        device: desktop,
        plaintextBytes: LOCK_FRAGMENT_MAX_BYTES + 1,
      }).fatalFlags.useArmoredTextBlock,
    ).toBe(true);
  });
});
