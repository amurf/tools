<script setup lang="ts">
import { getCurrentInstance } from 'vue';
import type { WorkbenchBaseController } from '../composables/useWorkbenchBase.ts';
import DiagnosticsBanner from './DiagnosticsBanner.vue';
import FileDropzone from './FileDropzone.vue';
import ProcessingGuardrailStrip from './ProcessingGuardrailStrip.vue';

const {
  workbench,
  title = undefined,
  description,
  dropTitle = 'Drop files here',
  dropDescription = '',
  formats = '',
  accept = '',
  buttonLabel = 'Choose file',
  multiple = false,
  footnote = undefined,
  disabled = false,
  maxWidthClass = 'max-w-md',
  fileMime = undefined,
  fileSizeBytes = undefined,
  errorHeading = undefined,
} = defineProps<{
  workbench: WorkbenchBaseController;
  title?: string;
  description: string;
  dropTitle?: string;
  dropDescription?: string;
  formats?: string;
  accept?: string;
  buttonLabel?: string;
  multiple?: boolean;
  footnote?: string;
  disabled?: boolean;
  maxWidthClass?: string;
  fileMime?: string;
  fileSizeBytes?: number;
  errorHeading?: string;
}>();

const emit = defineEmits<{
  files: [files: File[]];
  cancel: [];
}>();

const instance = getCurrentInstance();

const handleCancel = (): void => {
  const props = instance?.vnode.props;
  if (props && typeof props['onCancel'] === 'function') emit('cancel');
  else workbench.requestCancel();
};
</script>

<template>
  <section
    class="mx-auto flex w-full flex-1 flex-col items-center justify-center py-8"
    :class="maxWidthClass"
  >
    <header class="mb-6 text-center">
      <h1 class="text-xl font-medium tracking-tight text-ink">
        {{ title ?? workbench.tool.name }}
      </h1>
      <p class="mt-1.5 text-sm leading-relaxed text-ink-secondary">{{ description }}</p>
    </header>

    <slot name="before-dropzone" />

    <FileDropzone
      :title="dropTitle"
      :description="dropDescription"
      :formats
      :accept
      :multiple
      :button-label
      :footnote
      :disabled="disabled || workbench.processing.value"
      @files="emit('files', $event)"
    />

    <slot name="after-dropzone" />

    <ProcessingGuardrailStrip
      :active="workbench.processing.value"
      :status-label="workbench.statusLabel.value"
      :progress="workbench.processingProgress.value"
      class="mt-4 w-full"
      @cancel="handleCancel"
    />

    <slot name="error">
      <DiagnosticsBanner
        v-if="workbench.showDiagnostics.value && workbench.errorMessage.value"
        variant="error"
        :heading="errorHeading"
        :description="workbench.errorMessage.value"
        :input="{
          toolId: workbench.tool.id,
          errorCode: workbench.errorCode.value || 'TOOL_ERROR',
          fileMime,
          fileSizeBytes,
        }"
        class="mt-4 w-full"
        @dismiss="workbench.clearError"
      />
      <div
        v-else-if="workbench.errorMessage.value"
        role="alert"
        class="mt-4 w-full rounded-md border border-danger bg-surface-subtle px-3.5 py-2.5 text-xs text-ink"
      >
        <p class="font-medium text-danger">{{ workbench.errorMessage.value }}</p>
      </div>
    </slot>
  </section>
</template>
