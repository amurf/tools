import { describe, expect, it } from 'vite-plus/test';
import { BYTES_PER_MB, STANDARD_PDF_GUARDRAIL_POLICY, type GuardrailPolicy } from '@suite/core';
import { useGuardrails } from './useGuardrails.ts';

describe('useGuardrails', () => {
  it('evaluates soft warnings, blocks until acceptOverride, and resets cleanly', () => {
    const ctrl = useGuardrails(STANDARD_PDF_GUARDRAIL_POLICY, {
      device: { isMobile: true, isIosSafari: true },
    });

    expect(ctrl.hasWarnings.value).toBe(false);
    expect(ctrl.isBlocked.value).toBe(false);

    const warn = ctrl.evaluate({ totalBytes: 30 * BYTES_PER_MB, pageCount: 5 });
    expect(warn.hasSoftWarning).toBe(true);
    expect(ctrl.warnings.value).toHaveLength(1);
    expect(ctrl.isBlocked.value).toBe(true);

    ctrl.acceptOverride();
    expect(ctrl.overrideAccepted.value).toBe(true);
    expect(ctrl.isBlocked.value).toBe(false);

    ctrl.reset();
    expect(ctrl.warnings.value).toEqual([]);
    expect(ctrl.overrideAccepted.value).toBe(false);
    expect(ctrl.isBlocked.value).toBe(false);
  });

  it('refuses override when a browser-fatal canvas limit is exceeded', () => {
    const policy: GuardrailPolicy = {
      rules: [],
      canvasFatal: 'mobile-ios-pixel-limit',
    };
    const ctrl = useGuardrails(policy, {
      device: { isMobile: true, isIosSafari: true },
    });

    ctrl.evaluate({ imageWidth: 5000, imageHeight: 4000 });
    expect(ctrl.fatalFlags.value.exceedsIosCanvasLimit).toBe(true);
    expect(ctrl.canProceedWithOverride.value).toBe(false);
    expect(ctrl.isBlocked.value).toBe(true);

    ctrl.acceptOverride();
    expect(ctrl.overrideAccepted.value).toBe(false);
    expect(ctrl.isBlocked.value).toBe(true);
  });
});
