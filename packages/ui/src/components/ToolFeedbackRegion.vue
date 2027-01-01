<script setup lang="ts">
import { getCurrentInstance } from 'vue';
import type { WorkbenchBaseController } from '../composables/useWorkbenchBase.ts';
import DiagnosticsBanner from './DiagnosticsBanner.vue';
import ProcessingGuardrailStrip from './ProcessingGuardrailStrip.vue';

const {
  workbench,
  cancellable = true,
  fatalMessage = '',
  fallbackError = 'Operation failed.',
  fileMime = undefined,
  fileSizeBytes = undefined,
  suppressError = false,
  hideWarnings = false,
} = defineProps<{
  workbench: WorkbenchBaseController;
  cancellable?: boolean;
  fatalMessage?: string;
  fallbackError?: string;
  fileMime?: string;
  fileSizeBytes?: number;
  suppressError?: boolean;
  hideWarnings?: boolean;
}>();

const emit = defineEmits<{
  cancel: [];
  override: [];
  dismissError: [];
}>();

const instance = getCurrentInstance();

function hasListener(propName: string): boolean {
  const props = instance?.vnode.props;
  return Boolean(props && typeof props[propName] === 'function');
}

const handleCancel = (): void => {
  if (hasListener('onCancel')) emit('cancel');
  else workbench.requestCancel();
};

const handleOverride = (): void => {
  if (hasListener('onOverride')) emit('override');
  else workbench.guardrails.acceptOverride();
};

const handleDismissError = (): void => {
  if (hasListener('onDismissError')) emit('dismissError');
  else workbench.clearError();
};
</script>

<template>
  <ProcessingGuardrailStrip
    :active="workbench.processing.value"
    :status-label="workbench.statusLabel.value"
    :progress="workbench.processingProgress.value"
    :cancellable
    :warnings="hideWarnings ? [] : workbench.guardrails.warnings.value"
    :can-proceed-with-override="workbench.guardrails.canProceedWithOverride.value"
    :override-accepted="workbench.guardrails.overrideAccepted.value"
    :fatal-message
    @cancel="handleCancel"
    @override="handleOverride"
  />

  <DiagnosticsBanner
    v-if="!suppressError && workbench.showDiagnostics.value"
    variant="error"
    :description="workbench.errorMessage.value || fallbackError"
    :input="{
      toolId: workbench.tool.id,
      errorCode: workbench.errorCode.value || 'TOOL_ERROR',
      fileMime,
      fileSizeBytes,
    }"
    @dismiss="handleDismissError"
  />

  <div
    v-else-if="!suppressError && workbench.errorMessage.value"
    role="alert"
    class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-danger bg-surface-subtle px-3.5 py-2.5 text-xs text-ink"
  >
    <p class="font-medium text-danger">{{ workbench.errorMessage.value }}</p>
    <div v-if="$slots['error-actions']" class="flex flex-wrap items-center gap-1.5">
      <slot name="error-actions" />
    </div>
  </div>
</template>
