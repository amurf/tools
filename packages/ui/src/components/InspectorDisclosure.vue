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
      <span class="flex shrink-0 items-center gap-1.5">
        <span
          v-if="$slots.summary || summary"
          class="font-mono text-[11px] text-ink-muted tabular-nums"
        >
          <slot name="summary">{{ summary }}</slot>
        </span>
        <span class="font-mono text-[11px] text-ink-muted" aria-hidden="true">
          {{ isOpen ? '▾' : '▸' }}
        </span>
      </span>
    </button>

    <div v-if="isOpen" :id="panelId" class="mt-2.5 space-y-3">
      <slot />
    </div>
  </div>
</template>
