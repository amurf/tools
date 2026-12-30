<script setup lang="ts">
import type { DiagnosticsToolId, GuardrailWarning } from '@tools/core';
import DiagnosticsBanner from './DiagnosticsBanner.vue';
import ProcessingGuardrailStrip from './ProcessingGuardrailStrip.vue';

const {
  toolId,
  processing = false,
  statusLabel = 'Working locally…',
  progress = null,
  cancellable = true,
  warnings = [],
  canProceedWithOverride = true,
  overrideAccepted = false,
  fatalMessage = '',
  errorMessage = '',
  errorCode = '',
  showDiagnostics = false,
  fallbackError = 'Operation failed.',
  fileMime = undefined,
  fileSizeBytes = undefined,
} = defineProps<{
  toolId: DiagnosticsToolId;
  processing?: boolean;
  statusLabel?: string;
  progress?: number | null;
  cancellable?: boolean;
  warnings?: readonly GuardrailWarning[];
  canProceedWithOverride?: boolean;
  overrideAccepted?: boolean;
  fatalMessage?: string;
  errorMessage?: string;
  errorCode?: string;
  showDiagnostics?: boolean;
  fallbackError?: string;
  fileMime?: string;
  fileSizeBytes?: number;
}>();

const emit = defineEmits<{
  cancel: [];
  override: [];
  dismissError: [];
}>();
</script>

<template>
  <ProcessingGuardrailStrip
    :active="processing"
    :status-label
    :progress
    :cancellable
    :warnings
    :can-proceed-with-override
    :override-accepted
    :fatal-message
    @cancel="emit('cancel')"
    @override="emit('override')"
  />

  <DiagnosticsBanner
    v-if="showDiagnostics"
    variant="error"
    :description="errorMessage || fallbackError"
    :input="{
      toolId,
      errorCode: errorCode || 'TOOL_ERROR',
      message: errorMessage,
      fileMime,
      fileSizeBytes,
    }"
    @dismiss="emit('dismissError')"
  />

  <div
    v-else-if="errorMessage"
    role="alert"
    class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-danger bg-surface-subtle px-3.5 py-2.5 text-xs text-ink"
  >
    <p class="font-medium text-danger">{{ errorMessage }}</p>
    <div v-if="$slots['error-actions']" class="flex flex-wrap items-center gap-1.5">
      <slot name="error-actions" />
    </div>
  </div>
</template>
