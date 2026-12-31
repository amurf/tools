<script setup lang="ts">
import { ref } from 'vue';

export interface SegmentedOption {
  readonly value: string;
  readonly label: string;
  readonly disabled?: boolean;
}

const {
  modelValue,
  options,
  label = 'Options',
  compact = false,
} = defineProps<{
  modelValue: string;
  options: readonly SegmentedOption[];
  label?: string;
  compact?: boolean;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: string];
}>();

const groupRef = ref<HTMLElement | null>(null);

function select(option: SegmentedOption): void {
  if (!option.disabled && option.value !== modelValue) {
    emit('update:modelValue', option.value);
  }
}

function focusIndex(idx: number): void {
  const buttons = groupRef.value?.querySelectorAll<HTMLButtonElement>('[role="radio"]');
  buttons?.[idx]?.focus();
}

function onKeydown(event: KeyboardEvent, index: number): void {
  if (event.key === 'Home' || event.key === 'End') {
    event.preventDefault();
    const order =
      event.key === 'Home'
        ? options.map((_, i) => i)
        : options.map((_, i) => options.length - 1 - i);
    for (const idx of order) {
      const candidate = options[idx];
      if (candidate && !candidate.disabled) {
        select(candidate);
        focusIndex(idx);
        break;
      }
    }
    return;
  }
  if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') {
    return;
  }
  event.preventDefault();
  const delta = event.key === 'ArrowRight' ? 1 : -1;
  for (let step = 1; step <= options.length; step++) {
    const nextIndex = (index + delta * step + options.length) % options.length;
    const candidate = options[nextIndex];
    if (candidate && !candidate.disabled) {
      select(candidate);
      focusIndex(nextIndex);
      break;
    }
  }
}
</script>

<template>
  <div
    ref="groupRef"
    role="radiogroup"
    :aria-label="label"
    class="rounded-md border border-border bg-surface-subtle p-0.5 gap-0.5"
    :class="compact ? 'inline-flex items-center' : 'grid w-full grid-flow-col auto-cols-fr'"
  >
    <button
      v-for="(option, index) in options"
      :key="option.value"
      type="button"
      role="radio"
      :tabindex="modelValue === option.value ? 0 : -1"
      :aria-checked="modelValue === option.value"
      :disabled="option.disabled"
      class="inline-flex items-center justify-center truncate rounded px-2 text-xs font-medium cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
      :class="[
        compact ? 'min-h-11 px-2.5 md:min-h-[22px]' : 'min-h-11 md:min-h-7',
        modelValue === option.value
          ? 'border border-border bg-surface text-ink shadow-2xs'
          : 'border border-transparent text-ink-secondary hover:text-ink',
      ]"
      @click="select(option)"
      @keydown="onKeydown($event, index)"
    >
      {{ option.label }}
    </button>
  </div>
</template>
