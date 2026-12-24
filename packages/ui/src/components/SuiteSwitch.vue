<script setup lang="ts">
import { useId } from 'vue';

const {
  modelValue,
  label,
  description = '',
  disabled = false,
} = defineProps<{
  modelValue: boolean;
  label: string;
  description?: string;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
}>();

const inputId = useId();

function onChange(event: Event): void {
  const target = event.target;
  if (target instanceof HTMLInputElement) {
    emit('update:modelValue', target.checked);
  }
}
</script>

<template>
  <label
    :for="inputId"
    class="suite-touch-target flex items-start gap-3 rounded-md border border-border bg-surface px-3 py-2.5 cursor-pointer"
    :class="disabled ? 'opacity-50 cursor-not-allowed' : 'hover:bg-surface-subtle'"
  >
    <input
      :id="inputId"
      type="checkbox"
      :checked="modelValue"
      :disabled
      class="mt-0.5 h-4 w-4 shrink-0 accent-accent cursor-pointer"
      @change="onChange"
    />
    <span class="min-w-0 flex-1">
      <span class="block text-xs font-medium text-ink">{{ label }}</span>
      <span v-if="description" class="mt-0.5 block text-xs text-ink-secondary">
        {{ description }}
      </span>
    </span>
  </label>
</template>
