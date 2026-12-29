<script setup lang="ts">
import { onBeforeUnmount, watch } from 'vue';

const {
  message = '',
  tone = 'default',
  durationMs = 2600,
  trigger = 0,
} = defineProps<{
  message?: string;
  tone?: 'default' | 'success' | 'warning' | 'danger';
  durationMs?: number;
  trigger?: number;
}>();

const emit = defineEmits<{
  dismiss: [];
}>();

let timerId: ReturnType<typeof setTimeout> | null = null;

function clearTimer(): void {
  if (timerId !== null) {
    clearTimeout(timerId);
    timerId = null;
  }
}

watch(
  [() => message, () => trigger],
  ([next]) => {
    clearTimer();
    if (next && durationMs > 0) {
      timerId = setTimeout(() => {
        emit('dismiss');
      }, durationMs);
    }
  },
  { immediate: true },
);

onBeforeUnmount(clearTimer);
</script>

<template>
  <div
    v-if="message"
    role="status"
    aria-live="polite"
    class="fixed inset-x-4 bottom-5 z-50 mx-auto flex w-fit max-w-md items-center gap-2.5 rounded-lg border bg-surface px-3.5 py-2 text-xs font-medium text-ink shadow-sm md:left-auto md:right-5 md:mx-0"
    :class="{
      'suite-toast-default border-border-strong': tone === 'default',
      'suite-toast-success border-border-strong': tone === 'success',
      'suite-toast-warning border-warning/60': tone === 'warning',
      'suite-toast-danger border-danger/60': tone === 'danger',
    }"
  >
    <span
      class="h-1.5 w-1.5 shrink-0 rounded-full"
      :class="{
        'bg-accent': tone === 'default',
        'bg-success': tone === 'success',
        'bg-warning': tone === 'warning',
        'bg-danger': tone === 'danger',
      }"
      aria-hidden="true"
    />
    <span>{{ message }}</span>
    <button
      type="button"
      class="ml-1 text-ink-muted hover:text-ink cursor-pointer"
      aria-label="Dismiss notification"
      @click="emit('dismiss')"
    >
      ×
    </button>
  </div>
</template>
