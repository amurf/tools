<script setup lang="ts">
import { ref, useId } from 'vue';

const {
  modelValue,
  label,
  type = 'text',
  placeholder = '',
  autocomplete = 'off',
  monospace = false,
  disabled = false,
  hint = '',
} = defineProps<{
  modelValue: string;
  label: string;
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
  <div class="space-y-1.5">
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
        :type="type === 'password' && revealed ? 'text' : type"
        :value="modelValue"
        :placeholder
        :autocomplete
        :disabled
        spellcheck="false"
        class="suite-touch-target w-full rounded-md border border-border-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-muted disabled:opacity-50"
        :class="[monospace ? 'font-mono' : '', type === 'password' ? 'pr-16' : '']"
        @input="onInput"
      />
      <button
        v-if="type === 'password'"
        type="button"
        class="suite-touch-target absolute right-1 inline-flex items-center justify-center rounded px-2 text-xs text-ink-secondary hover:text-ink cursor-pointer"
        :aria-label="revealed ? 'Hide passphrase' : 'Show passphrase'"
        @click="revealed = !revealed"
      >
        {{ revealed ? 'Hide' : 'Show' }}
      </button>
    </div>
    <p v-if="hint" class="text-xs text-ink-muted">
      {{ hint }}
    </p>
  </div>
</template>
