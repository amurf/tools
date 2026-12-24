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

const switchId = useId();

function toggle(): void {
  if (!disabled) {
    emit('update:modelValue', !modelValue);
  }
}
</script>

<template>
  <div
    class="suite-touch-target flex items-start gap-3 rounded-md border border-border bg-surface px-3 py-2.5"
    :class="disabled ? 'opacity-50' : 'hover:bg-surface-subtle'"
  >
    <button
      :id="switchId"
      type="button"
      role="switch"
      :aria-checked="modelValue"
      :disabled
      class="mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-border-strong p-0.5 transition-colors cursor-pointer disabled:cursor-not-allowed"
      :class="modelValue ? 'bg-accent' : 'bg-surface-subtle'"
      @click="toggle"
    >
      <span
        class="block h-3.5 w-3.5 rounded-full transition-transform"
        :class="modelValue ? 'translate-x-4 bg-accent-ink' : 'translate-x-0 bg-ink-secondary'"
        aria-hidden="true"
      />
    </button>
    <label :for="switchId" class="min-w-0 flex-1 cursor-pointer">
      <span class="block text-xs font-medium text-ink">{{ label }}</span>
      <span v-if="description" class="mt-0.5 block text-xs text-ink-secondary">
        {{ description }}
      </span>
    </label>
  </div>
</template>
