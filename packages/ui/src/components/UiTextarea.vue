<script setup lang="ts">
import { ref, useId } from 'vue';

const {
  modelValue,
  label,
  rows = 3,
  placeholder = '',
  monospace = false,
  disabled = false,
  readonly = false,
  spellcheck = undefined,
  hint = '',
} = defineProps<{
  modelValue: string;
  label: string;
  rows?: number;
  placeholder?: string;
  monospace?: boolean;
  disabled?: boolean;
  readonly?: boolean;
  spellcheck?: boolean;
  hint?: string;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: string];
}>();

const textareaId = useId();
const hintId = useId();
const textareaEl = ref<HTMLTextAreaElement | null>(null);

function onInput(event: Event): void {
  const target = event.target;
  if (target instanceof HTMLTextAreaElement) {
    emit('update:modelValue', target.value);
  }
}

function focus(): void {
  textareaEl.value?.focus();
}

defineExpose({ focus });
</script>

<template>
  <div class="space-y-1.5">
    <div class="flex items-center justify-between gap-2">
      <label :for="textareaId" class="text-xs font-medium text-ink">
        {{ label }}
      </label>
      <slot name="label-action" />
    </div>
    <textarea
      :id="textareaId"
      ref="textareaEl"
      :value="modelValue"
      :rows
      :placeholder
      :disabled
      :readonly
      :spellcheck="spellcheck ?? (monospace ? false : undefined)"
      :aria-describedby="hint ? hintId : undefined"
      class="min-h-11 w-full rounded-md border border-border bg-canvas px-3 py-2 text-sm leading-relaxed text-ink placeholder:text-ink-muted focus:border-border-strong disabled:opacity-50 md:text-xs"
      :class="monospace ? 'font-mono' : ''"
      @input="onInput"
    />
    <p v-if="hint" :id="hintId" class="text-xs text-ink-muted">
      {{ hint }}
    </p>
  </div>
</template>
