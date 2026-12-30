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
  <div class="py-2.5" :class="disabled ? 'opacity-50' : ''">
    <div class="flex items-center justify-between gap-3">
      <label :for="switchId" class="min-w-0 flex-1 text-xs text-ink-secondary cursor-pointer">
        {{ label }}
      </label>
      <button
        :id="switchId"
        type="button"
        role="switch"
        :aria-checked="modelValue"
        :disabled
        class="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors cursor-pointer disabled:cursor-not-allowed md:min-h-8"
        :class="
          modelValue
            ? 'border-border-strong bg-surface-subtle text-ink'
            : 'border-border bg-canvas text-ink-muted hover:text-ink'
        "
        @click="toggle"
      >
        <span
          class="h-1.5 w-1.5 rounded-full"
          :class="modelValue ? 'bg-success' : 'bg-ink-muted/40'"
          aria-hidden="true"
        />
        <span>{{ modelValue ? 'On' : 'Off' }}</span>
      </button>
    </div>
    <p v-if="description" class="mt-1 text-[11px] leading-relaxed text-ink-muted">
      {{ description }}
    </p>
  </div>
</template>
