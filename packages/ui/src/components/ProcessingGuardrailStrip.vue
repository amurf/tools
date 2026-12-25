<script setup lang="ts">
import type { GuardrailWarning } from '@suite/core';
import SuiteButton from './SuiteButton.vue';

const {
  active = false,
  statusLabel = 'Processing locally…',
  progress = null,
  cancellable = true,
  warnings = [],
  canProceedWithOverride = true,
  overrideAccepted = false,
  fatalMessage = '',
} = defineProps<{
  active?: boolean;
  statusLabel?: string;
  progress?: number | null;
  cancellable?: boolean;
  warnings?: readonly GuardrailWarning[];
  canProceedWithOverride?: boolean;
  overrideAccepted?: boolean;
  fatalMessage?: string;
}>();

const emit = defineEmits<{
  cancel: [];
  override: [];
}>();
</script>

<template>
  <div class="space-y-2.5">
    <!-- Active progress + immediate Cancel strip -->
    <div
      v-if="active"
      role="status"
      aria-live="polite"
      class="flex flex-wrap items-center gap-3 rounded-md border border-border bg-surface-subtle px-3.5 py-2.5"
    >
      <div class="min-w-0 flex-1 space-y-1.5">
        <div class="flex items-center justify-between gap-2 text-xs">
          <span class="font-medium text-ink">{{ statusLabel }}</span>
          <span v-if="progress !== null" class="font-mono text-ink-secondary tabular-nums">
            {{ Math.round(progress) }}%
          </span>
        </div>
        <progress
          :value="progress !== null ? progress : undefined"
          max="100"
          class="h-1.5 w-full overflow-hidden rounded-full accent-accent"
        />
      </div>
      <SuiteButton v-if="cancellable" variant="outline" compact @click="emit('cancel')">
        Cancel
      </SuiteButton>
    </div>

    <!-- Browser-fatal guardrail alert -->
    <div
      v-if="fatalMessage"
      role="alert"
      class="rounded-md border border-danger bg-surface-subtle px-3.5 py-3 text-xs text-ink"
    >
      <p class="font-medium text-danger">{{ fatalMessage }}</p>
    </div>

    <!-- Calm amber soft guardrail warning with Continue anyway override -->
    <div
      v-if="warnings.length > 0 && !overrideAccepted"
      role="alert"
      class="flex flex-wrap items-start justify-between gap-3 rounded-md border border-warning bg-surface-subtle px-3.5 py-3 text-xs text-ink"
    >
      <div class="min-w-0 flex-1 space-y-1">
        <p class="font-medium text-warning">Large local input</p>
        <p
          v-for="warning in warnings"
          :key="warning.code"
          class="leading-relaxed text-ink-secondary"
        >
          {{ warning.message }}
        </p>
      </div>
      <SuiteButton
        v-if="canProceedWithOverride"
        variant="outline"
        compact
        @click="emit('override')"
      >
        Continue anyway
      </SuiteButton>
    </div>
  </div>
</template>
