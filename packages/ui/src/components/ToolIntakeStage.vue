<script setup lang="ts">
import FileDropzone from './FileDropzone.vue';
import ProcessingGuardrailStrip from './ProcessingGuardrailStrip.vue';

const {
  title,
  description,
  dropTitle = 'Drop files here',
  dropDescription = '',
  formats = '',
  accept = '',
  buttonLabel = 'Choose file',
  multiple = false,
  footnote = undefined,
  disabled = false,
  processing = false,
  statusLabel = 'Working locally…',
  progress = null,
  errorMessage = '',
  maxWidthClass = 'max-w-md',
} = defineProps<{
  title: string;
  description: string;
  dropTitle?: string;
  dropDescription?: string;
  formats?: string;
  accept?: string;
  buttonLabel?: string;
  multiple?: boolean;
  footnote?: string;
  disabled?: boolean;
  processing?: boolean;
  statusLabel?: string;
  progress?: number | null;
  errorMessage?: string;
  maxWidthClass?: string;
}>();

const emit = defineEmits<{
  files: [files: File[]];
  cancel: [];
}>();
</script>

<template>
  <section
    class="mx-auto flex w-full flex-1 flex-col items-center justify-center py-8"
    :class="maxWidthClass"
  >
    <header class="mb-6 text-center">
      <h1 class="text-xl font-medium tracking-tight text-ink">{{ title }}</h1>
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
      :disabled="disabled || processing"
      @files="emit('files', $event)"
    />

    <slot name="after-dropzone" />

    <ProcessingGuardrailStrip
      :active="processing"
      :status-label
      :progress
      class="mt-4 w-full"
      @cancel="emit('cancel')"
    />

    <slot name="error">
      <div
        v-if="errorMessage"
        role="alert"
        class="mt-4 w-full rounded-md border border-danger bg-surface-subtle px-3.5 py-2.5 text-xs text-ink"
      >
        <p class="font-medium text-danger">{{ errorMessage }}</p>
      </div>
    </slot>
  </section>
</template>
