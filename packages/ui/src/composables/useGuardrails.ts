import { computed, ref, shallowRef, type ComputedRef } from 'vue';
import {
  detectDeviceProfile,
  evaluateGuardrails,
  type DeviceProfile,
  type GuardrailFatalFlags,
  type GuardrailInput,
  type GuardrailPolicy,
  type GuardrailResult,
  type GuardrailWarning,
} from '@tools/core';

export type GuardrailMetricsInput = Omit<GuardrailInput, 'device'>;

export interface UseGuardrailsOptions {
  readonly device?: DeviceProfile;
}

export interface GuardrailsController {
  readonly device: DeviceProfile;
  readonly warnings: ComputedRef<readonly GuardrailWarning[]>;
  readonly hasWarnings: ComputedRef<boolean>;
  readonly overrideAccepted: ComputedRef<boolean>;
  readonly canProceedWithOverride: ComputedRef<boolean>;
  readonly fatalFlags: ComputedRef<GuardrailFatalFlags>;
  readonly isBlocked: ComputedRef<boolean>;
  readonly evaluate: (metrics: GuardrailMetricsInput) => GuardrailResult;
  readonly acceptOverride: () => void;
  readonly reset: () => void;
}

const EMPTY_FATAL_FLAGS: GuardrailFatalFlags = {
  exceedsIosCanvasLimit: false,
  shouldClampCanvasEdge: false,
  clampMaxEdgePx: null,
};

/**
 * Reactive guardrail state module paired with `ProcessingGuardrailStrip`.
 * Owns device detection, warning evaluation, soft-warning override, and reset lifecycle.
 * Uses `computed()` read-only views instead of Vue's `readonly()` proxy helper so no Proxy
 * handlers are hoisted into the Shell runtime chunk (ADR-0001).
 */
export function useGuardrails(
  policy: GuardrailPolicy,
  options: UseGuardrailsOptions = {},
): GuardrailsController {
  const device = options.device ?? detectDeviceProfile();
  const warnings = shallowRef<readonly GuardrailWarning[]>([]);
  const overrideAccepted = ref(false);
  const canProceedWithOverride = ref(true);
  const fatalFlags = shallowRef<GuardrailFatalFlags>(EMPTY_FATAL_FLAGS);

  const hasWarnings = computed(() => warnings.value.length > 0);
  const isBlocked = computed(
    () => !canProceedWithOverride.value || (warnings.value.length > 0 && !overrideAccepted.value),
  );

  function evaluate(metrics: GuardrailMetricsInput): GuardrailResult {
    const result = evaluateGuardrails(policy, {
      device: options.device ?? detectDeviceProfile(),
      ...metrics,
    });
    warnings.value = result.softWarnings;
    fatalFlags.value = result.fatalFlags;
    canProceedWithOverride.value = result.canProceedWithOverride;
    overrideAccepted.value = result.canProceedWithOverride && !result.hasSoftWarning;
    return result;
  }

  function acceptOverride(): void {
    if (!canProceedWithOverride.value) return;
    overrideAccepted.value = true;
  }

  function reset(): void {
    warnings.value = [];
    overrideAccepted.value = false;
    canProceedWithOverride.value = true;
    fatalFlags.value = EMPTY_FATAL_FLAGS;
  }

  return {
    device,
    warnings: computed(() => warnings.value),
    hasWarnings,
    overrideAccepted: computed(() => overrideAccepted.value),
    canProceedWithOverride: computed(() => canProceedWithOverride.value),
    fatalFlags: computed(() => fatalFlags.value),
    isBlocked,
    evaluate,
    acceptOverride,
    reset,
  };
}
