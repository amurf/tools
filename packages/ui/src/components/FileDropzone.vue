<script setup lang="ts">
import { ref, useId } from 'vue';

const {
  title = 'Drop files here',
  description = '',
  formats = '',
  accept = '',
  multiple = false,
  compact = false,
  disabled = false,
  buttonLabel = 'Choose file',
  footnote = 'Stays on your device · Zero uploads',
} = defineProps<{
  title?: string;
  description?: string;
  formats?: string;
  accept?: string;
  multiple?: boolean;
  compact?: boolean;
  disabled?: boolean;
  buttonLabel?: string;
  footnote?: string;
}>();

const emit = defineEmits<{
  files: [files: File[]];
}>();

const inputId = useId();
const fileInput = ref<HTMLInputElement | null>(null);
const isZoneDragOver = ref(false);

function emitPickedFiles(fileList: FileList | File[] | null | undefined): void {
  if (!fileList || disabled) return;
  const arr = Array.from(fileList);
  if (arr.length === 0) return;
  emit('files', multiple ? arr : arr.slice(0, 1));
}

function onInputChange(event: Event): void {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;
  emitPickedFiles(target.files);
  target.value = '';
}

function triggerPicker(): void {
  if (!disabled) {
    fileInput.value?.click();
  }
}

function onZoneDragOver(): void {
  if (!disabled) {
    isZoneDragOver.value = true;
  }
}

function onZoneDrop(event: DragEvent): void {
  event.preventDefault();
  isZoneDragOver.value = false;
  emitPickedFiles(event.dataTransfer?.files);
}
</script>

<template>
  <div class="w-full">
    <div
      class="w-full rounded-lg border bg-surface text-center transition-colors"
      :class="[
        compact ? 'border-dashed p-3' : 'p-7 sm:p-9',
        isZoneDragOver
          ? 'border-dashed border-accent bg-surface-subtle'
          : compact
            ? 'border-border-strong hover:bg-surface-subtle'
            : 'border-border hover:border-border-strong',
        disabled ? 'opacity-50' : '',
      ]"
      @dragover.prevent="onZoneDragOver"
      @dragleave="isZoneDragOver = false"
      @drop.stop="onZoneDrop"
    >
      <label :for="inputId" class="sr-only">{{ buttonLabel }}</label>
      <input
        :id="inputId"
        ref="fileInput"
        type="file"
        :accept="accept || undefined"
        :multiple
        :disabled
        class="sr-only"
        @change="onInputChange"
      />

      <div
        v-if="!compact"
        class="mx-auto mb-4 flex h-10 w-10 items-center justify-center rounded-md border border-border bg-surface-subtle text-ink-secondary"
        aria-hidden="true"
      >
        <svg
          class="h-4 w-4"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M8 10V3m0 0L5.2 5.8M8 3l2.8 2.8M3 11.5v1a1 1 0 001 1h8a1 1 0 001-1v-1" />
        </svg>
      </div>

      <p :class="compact ? 'text-xs font-medium text-ink' : 'text-sm font-medium text-ink'">
        {{ title }}
      </p>
      <p v-if="description" class="mt-2 text-xs leading-relaxed text-ink-secondary">
        {{ description }}
      </p>
      <p v-if="formats" class="mt-2 font-mono text-xs text-ink-muted">
        {{ formats }}
      </p>

      <div :class="compact ? 'mt-3' : 'mt-5'">
        <button
          type="button"
          :disabled
          class="inline-flex items-center justify-center rounded-md border text-xs font-medium cursor-pointer active:scale-[0.98] disabled:cursor-not-allowed disabled:active:scale-100"
          :class="
            compact
              ? 'min-h-11 w-full border-border bg-canvas px-3 text-ink-secondary hover:border-border-strong hover:text-ink md:min-h-8'
              : 'min-h-11 border-transparent bg-accent px-4 text-accent-ink hover:bg-accent-hover md:min-h-8'
          "
          @click="triggerPicker"
        >
          {{ buttonLabel }}
        </button>
      </div>
    </div>

    <p v-if="!compact && footnote" class="mt-3 text-center text-xs text-ink-muted">
      {{ footnote }}
    </p>
  </div>
</template>
