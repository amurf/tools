<script setup lang="ts">
import { computed, ref, useId } from 'vue';

const {
  label,
  summary = '',
  modelValue = undefined,
  defaultOpen = false,
} = defineProps<{
  label: string;
  summary?: string;
  modelValue?: boolean;
  defaultOpen?: boolean;
}>();

const emit = defineEmits<{
  'update:modelValue': [open: boolean];
}>();

const panelId = useId();
const internalOpen = ref(defaultOpen);

const isOpen = computed(() => (modelValue !== undefined ? modelValue : internalOpen.value));

function toggle(): void {
  const next = !isOpen.value;
  if (modelValue === undefined) {
    internalOpen.value = next;
  }
  emit('update:modelValue', next);
}
</script>

<template>
  <div class="border-t border-border pt-3">
    <button
      type="button"
      :aria-expanded="isOpen"
      :aria-controls="panelId"
      class="flex min-h-11 w-full items-center justify-between gap-2 text-left text-xs text-ink-secondary hover:text-ink cursor-pointer md:min-h-7"
      @click="toggle"
    >
      <span class="font-medium">{{ label }}</span>
      <span class="flex shrink-0 items-center gap-2">
        <span
          v-if="$slots.summary || summary"
          class="font-mono text-xs text-ink-muted tabular-nums"
        >
          <slot name="summary">{{ summary }}</slot>
        </span>
        <svg
          class="h-4 w-4 shrink-0 text-ink-muted"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path :d="isOpen ? 'M4 6l4 4 4-4' : 'M6 4l4 4-4 4'" />
        </svg>
      </span>
    </button>

    <div v-if="isOpen" :id="panelId" class="mt-3 space-y-3">
      <slot />
    </div>
  </div>
</template>
