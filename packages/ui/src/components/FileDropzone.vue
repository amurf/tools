<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useId } from 'vue';
import { isEditableTarget } from '../composables/useKeyboardShortcuts.ts';

const {
  title = 'Drop files here',
  description = '',
  formats = '',
  accept = '',
  multiple = false,
  enablePaste = false,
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
  enablePaste?: boolean;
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
const isWindowDragOver = ref(false);
const isZoneDragOver = ref(false);
let dragDepth = 0;

function resetDragState(): void {
  dragDepth = 0;
  isWindowDragOver.value = false;
  isZoneDragOver.value = false;
}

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
  resetDragState();
  emitPickedFiles(event.dataTransfer?.files);
}

function onWindowDragEnter(event: DragEvent): void {
  if (disabled) return;
  if (event.dataTransfer?.types && !Array.from(event.dataTransfer.types).includes('Files')) {
    return;
  }
  dragDepth += 1;
  isWindowDragOver.value = true;
}

function onWindowDragOver(event: DragEvent): void {
  event.preventDefault();
}

function onWindowDragLeave(event: DragEvent): void {
  if (event.relatedTarget === null) {
    resetDragState();
    return;
  }
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) {
    isWindowDragOver.value = false;
  }
}

function onWindowDrop(event: DragEvent): void {
  event.preventDefault();
  resetDragState();
  if (disabled) return;
  if (event.dataTransfer?.files && event.dataTransfer.files.length > 0) {
    emitPickedFiles(event.dataTransfer.files);
  }
}

function onWindowPaste(event: ClipboardEvent): void {
  if (!enablePaste || disabled || isEditableTarget(event.target)) return;
  const files = event.clipboardData?.files;
  if (files && files.length > 0) {
    emitPickedFiles(files);
    return;
  }
  const items = event.clipboardData?.items;
  if (!items || items.length === 0) return;
  const pastedImages: File[] = [];
  for (const item of Array.from(items)) {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) pastedImages.push(file);
    }
  }
  if (pastedImages.length > 0) {
    emitPickedFiles(pastedImages);
  }
}

onMounted(() => {
  if (typeof window === 'undefined') return;
  window.addEventListener('dragenter', onWindowDragEnter);
  window.addEventListener('dragover', onWindowDragOver);
  window.addEventListener('dragleave', onWindowDragLeave);
  window.addEventListener('drop', onWindowDrop);
  window.addEventListener('dragend', resetDragState);
  window.addEventListener('blur', resetDragState);
  if (enablePaste) {
    window.addEventListener('paste', onWindowPaste);
  }
});

onBeforeUnmount(() => {
  if (typeof window === 'undefined') return;
  window.removeEventListener('dragenter', onWindowDragEnter);
  window.removeEventListener('dragover', onWindowDragOver);
  window.removeEventListener('dragleave', onWindowDragLeave);
  window.removeEventListener('drop', onWindowDrop);
  window.removeEventListener('dragend', resetDragState);
  window.removeEventListener('blur', resetDragState);
  window.removeEventListener('paste', onWindowPaste);
});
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
      <p v-if="description" class="mt-1.5 text-xs leading-relaxed text-ink-secondary">
        {{ description }}
      </p>
      <p v-if="formats" class="mt-1.5 font-mono text-[11px] text-ink-muted">
        {{ formats }}
      </p>

      <div :class="compact ? 'mt-2.5' : 'mt-5'">
        <button
          type="button"
          :disabled
          class="inline-flex items-center justify-center rounded-md border text-xs font-medium cursor-pointer disabled:cursor-not-allowed"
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

    <p v-if="!compact && footnote" class="mt-3 text-center text-[11px] text-ink-muted">
      {{ footnote }}
    </p>

    <!-- Full-window drag-over veil -->
    <div
      v-if="isWindowDragOver"
      aria-hidden="true"
      class="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-canvas/85 p-6"
    >
      <div class="rounded-lg border border-dashed border-accent bg-surface px-8 py-6 text-center">
        <p class="text-sm font-medium text-ink">Drop file to open locally</p>
        <p class="mt-1 text-xs text-ink-muted">Stays on your device</p>
      </div>
    </div>
  </div>
</template>
