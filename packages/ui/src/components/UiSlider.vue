<script setup lang="ts">
import { useId } from 'vue';

const {
  modelValue,
  label,
  min = 1,
  max = 100,
  step = 1,
  valueLabel = '',
  disabled = false,
} = defineProps<{
  modelValue: number;
  label: string;
  min?: number;
  max?: number;
  step?: number;
  valueLabel?: string;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: number];
}>();

const inputId = useId();

function onInput(event: Event): void {
  const target = event.target;
  if (target instanceof HTMLInputElement) {
    emit('update:modelValue', Number(target.value));
  }
}
</script>

<template>
  <div class="space-y-1.5">
    <div class="flex items-center justify-between gap-2 text-xs">
      <label :for="inputId" class="font-medium text-ink">{{ label }}</label>
      <span class="font-mono text-ink-secondary tabular-nums">{{ valueLabel || modelValue }}</span>
    </div>
    <input
      :id="inputId"
      type="range"
      :value="modelValue"
      :min
      :max
      :step
      :disabled
      class="min-h-11 w-full accent-accent cursor-pointer disabled:opacity-50 md:min-h-6"
      @input="onInput"
    />
  </div>
</template>
