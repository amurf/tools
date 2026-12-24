<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useId } from 'vue';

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
}>();

const emit = defineEmits<{
  files: [files: File[]];
}>();

const inputId = useId();
const fileInput = ref<HTMLInputElement | null>(null);
const isWindowDragOver = ref(false);
const isZoneDragOver = ref(false);
let dragDepth = 0;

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

function onZoneDrop(event: DragEvent): void {
  event.preventDefault();
  isZoneDragOver.value = false;
  isWindowDragOver.value = false;
  dragDepth = 0;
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
  if (disabled) return;
  event.preventDefault();
}

function onWindowDragLeave(): void {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) {
    isWindowDragOver.value = false;
  }
}

function onWindowDrop(event: DragEvent): void {
  if (disabled) return;
  event.preventDefault();
  dragDepth = 0;
  isWindowDragOver.value = false;
  isZoneDragOver.value = false;
  if (event.dataTransfer?.files && event.dataTransfer.files.length > 0) {
    emitPickedFiles(event.dataTransfer.files);
  }
}

function onWindowPaste(event: ClipboardEvent): void {
  if (!enablePaste || disabled) return;
  const items = event.clipboardData?.files;
  if (items && items.length > 0) {
    emitPickedFiles(items);
  }
}

onMounted(() => {
  if (typeof window === 'undefined') return;
  window.addEventListener('dragenter', onWindowDragEnter);
  window.addEventListener('dragover', onWindowDragOver);
  window.addEventListener('dragleave', onWindowDragLeave);
  window.addEventListener('drop', onWindowDrop);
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
  window.removeEventListener('paste', onWindowPaste);
});
</script>

<template>
  <div class="w-full">
    <div
      class="w-full rounded-lg border border-dashed bg-surface text-center transition-colors"
      :class="[
        compact ? 'p-4' : 'p-7 sm:p-9',
        isZoneDragOver ? 'border-accent bg-surface-subtle' : 'border-border-strong',
        disabled ? 'opacity-50' : '',
      ]"
      @dragover.prevent="isZoneDragOver = true"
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

      <p :class="compact ? 'text-xs font-medium text-ink' : 'text-sm font-medium text-ink'">
        {{ title }}
      </p>
      <p v-if="description" class="mt-1.5 text-xs leading-relaxed text-ink-secondary">
        {{ description }}
      </p>

      <div :class="compact ? 'mt-3' : 'mt-5'">
        <button
          type="button"
          :disabled
          class="suite-touch-target inline-flex items-center justify-center rounded-md border border-border-strong bg-accent px-4 text-xs font-medium text-accent-ink hover:bg-accent-hover cursor-pointer disabled:cursor-not-allowed"
          @click="triggerPicker"
        >
          {{ buttonLabel }}
        </button>
      </div>

      <p v-if="formats" class="mt-3 font-mono text-xs text-ink-muted">
        {{ formats }}
      </p>
      <p v-if="!compact" class="mt-5 border-t border-border pt-3 text-xs text-ink-muted">
        Stays on your device
      </p>
    </div>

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
