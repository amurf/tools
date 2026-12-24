<script setup lang="ts">
export interface SegmentedOption {
  readonly value: string;
  readonly label: string;
  readonly disabled?: boolean;
}

const {
  modelValue,
  options,
  label = 'Options',
} = defineProps<{
  modelValue: string;
  options: readonly SegmentedOption[];
  label?: string;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: string];
}>();

function select(option: SegmentedOption): void {
  if (!option.disabled && option.value !== modelValue) {
    emit('update:modelValue', option.value);
  }
}

function onKeydown(event: KeyboardEvent, index: number): void {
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
      break;
    }
  }
}
</script>

<template>
  <div
    role="radiogroup"
    :aria-label="label"
    class="inline-flex w-full rounded-md border border-border bg-surface-subtle p-1"
  >
    <button
      v-for="(option, index) in options"
      :key="option.value"
      type="button"
      role="radio"
      :aria-checked="modelValue === option.value"
      :disabled="option.disabled"
      class="suite-touch-target flex-1 rounded px-3 text-xs font-medium cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
      :class="
        modelValue === option.value
          ? 'bg-surface text-ink shadow-xs border border-border'
          : 'border border-transparent text-ink-secondary hover:text-ink'
      "
      @click="select(option)"
      @keydown="onKeydown($event, index)"
    >
      {{ option.label }}
    </button>
  </div>
</template>
