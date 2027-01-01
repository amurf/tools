import { computed, ref, shallowRef, watch, type ComputedRef } from 'vue';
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
  readonly metrics?: () => GuardrailMetricsInput | null;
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

const EMPTY_FATAL: GuardrailFatalFlags = {
  exceedsIosCanvasLimit: false,
  shouldClampCanvasEdge: false,
  clampMaxEdgePx: null,
};

const EMPTY_RESULT: GuardrailResult = {
  softWarnings: [],
  hasSoftWarning: false,
  fatalFlags: EMPTY_FATAL,
  canProceedWithOverride: true,
};

export function useGuardrails(
  policy: GuardrailPolicy,
  options: UseGuardrailsOptions = {},
): GuardrailsController {
  const device = options.device ?? detectDeviceProfile();
  const manualWarnings = shallowRef<readonly GuardrailWarning[]>([]);
  const overrideAccepted = ref(false);
  const manualCanProceed = ref(true);
  const manualFatalFlags = shallowRef<GuardrailFatalFlags>(EMPTY_FATAL);

  const reactiveResult = options.metrics
    ? computed<GuardrailResult>(() => {
        const m = options.metrics?.();
        if (!m) return EMPTY_RESULT;
        return evaluateGuardrails(policy, {
          device: options.device ?? detectDeviceProfile(),
          ...m,
        });
      })
    : null;

  const warnings = computed(() =>
    reactiveResult ? reactiveResult.value.softWarnings : manualWarnings.value,
  );
  const canProceedWithOverride = computed(() =>
    reactiveResult ? reactiveResult.value.canProceedWithOverride : manualCanProceed.value,
  );
  const fatalFlags = computed(() =>
    reactiveResult ? reactiveResult.value.fatalFlags : manualFatalFlags.value,
  );

  if (reactiveResult) {
    watch(
      () => reactiveResult.value.softWarnings.map((w) => w.code).join(','),
      (next, prev) => {
        if (next !== prev) overrideAccepted.value = false;
      },
    );
  }

  return {
    device,
    warnings,
    hasWarnings: computed(() => warnings.value.length > 0),
    overrideAccepted: computed(() => overrideAccepted.value),
    canProceedWithOverride,
    fatalFlags,
    isBlocked: computed(
      () => !canProceedWithOverride.value || (warnings.value.length > 0 && !overrideAccepted.value),
    ),
    evaluate(metrics) {
      const result = evaluateGuardrails(policy, {
        device: options.device ?? detectDeviceProfile(),
        ...metrics,
      });
      manualWarnings.value = result.softWarnings;
      manualFatalFlags.value = result.fatalFlags;
      manualCanProceed.value = result.canProceedWithOverride;
      overrideAccepted.value = result.canProceedWithOverride && !result.hasSoftWarning;
      return result;
    },
    acceptOverride: () => {
      if (canProceedWithOverride.value) overrideAccepted.value = true;
    },
    reset: () => {
      manualWarnings.value = [];
      overrideAccepted.value = false;
      manualCanProceed.value = true;
      manualFatalFlags.value = EMPTY_FATAL;
    },
  };
}
