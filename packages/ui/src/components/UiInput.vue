<script setup lang="ts">
import { ref, useId } from 'vue';

const {
  modelValue,
  label,
  ariaLabel = '',
  type = 'text',
  placeholder = '',
  autocomplete = 'off',
  monospace = false,
  disabled = false,
  hint = '',
} = defineProps<{
  modelValue: string;
  label: string;
  ariaLabel?: string;
  type?: 'text' | 'password' | 'number';
  placeholder?: string;
  autocomplete?: string;
  monospace?: boolean;
  disabled?: boolean;
  hint?: string;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: string];
}>();

const inputId = useId();
const inputEl = ref<HTMLInputElement | null>(null);
const revealed = ref(false);

function onInput(event: Event): void {
  const target = event.target;
  if (target instanceof HTMLInputElement) {
    emit('update:modelValue', target.value);
  }
}

function focus(): void {
  inputEl.value?.focus();
}

defineExpose({ focus });
</script>

<template>
  <div class="flex h-full flex-col">
    <div class="flex flex-1 flex-col justify-end gap-1.5">
      <div class="flex items-center justify-between gap-2">
        <label :for="inputId" class="text-xs font-medium text-ink">
          {{ label }}
        </label>
        <slot name="label-action" />
      </div>
      <div class="relative flex items-center">
        <input
          :id="inputId"
          ref="inputEl"
          :aria-label="ariaLabel || undefined"
          :type="type === 'password' && revealed ? 'text' : type"
          :value="modelValue"
          :placeholder
          :autocomplete
          :disabled
          spellcheck="false"
          class="min-h-11 w-full rounded-md border border-border bg-canvas px-3 text-sm text-ink placeholder:text-ink-muted focus:border-border-strong disabled:opacity-50 md:min-h-8 md:text-xs"
          :class="[monospace ? 'font-mono' : '', type === 'password' ? 'pr-16' : '']"
          @input="onInput"
        />
        <button
          v-if="type === 'password'"
          type="button"
          class="absolute right-1 inline-flex min-h-9 items-center justify-center rounded px-2 text-xs text-ink-secondary hover:text-ink cursor-pointer md:min-h-6"
          :aria-label="revealed ? 'Hide passphrase' : 'Show passphrase'"
          @click="revealed = !revealed"
        >
          {{ revealed ? 'Hide' : 'Show' }}
        </button>
      </div>
    </div>
    <p v-if="hint" class="mt-1.5 text-xs text-ink-muted">
      {{ hint }}
    </p>
  </div>
</template>
