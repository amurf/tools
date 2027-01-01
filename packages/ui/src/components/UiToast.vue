<script setup lang="ts">
import { computed, onBeforeUnmount, watch } from 'vue';
import type { ToastController, ToastTone } from '../composables/useToast.ts';

const {
  toast = undefined,
  message = '',
  tone = 'default',
  durationMs = 2600,
  trigger = 0,
} = defineProps<{
  toast?: ToastController;
  message?: string;
  tone?: ToastTone;
  durationMs?: number;
  trigger?: number;
}>();

const emit = defineEmits<{ dismiss: [] }>();

const activeMessage = computed(() => (toast ? toast.message.value : message));
const activeTone = computed<ToastTone>(() => (toast ? toast.tone.value : tone));
const activeTrigger = computed(() => (toast ? toast.trigger.value : trigger));

let timerId: ReturnType<typeof setTimeout> | null = null;
const clearTimer = (): void => {
  if (timerId !== null) {
    clearTimeout(timerId);
    timerId = null;
  }
};
const dismiss = (): void => {
  if (toast) toast.dismiss();
  emit('dismiss');
};

watch(
  [activeMessage, activeTrigger],
  ([next]) => {
    clearTimer();
    if (next && durationMs > 0) timerId = setTimeout(dismiss, durationMs);
  },
  { immediate: true },
);

onBeforeUnmount(clearTimer);

const TONE_BORDER: Record<ToastTone, string> = {
  default: 'ui-toast-default border-border-strong',
  success: 'ui-toast-success border-border-strong',
  warning: 'ui-toast-warning border-warning/60',
  danger: 'ui-toast-danger border-danger/60',
};
const TONE_DOT: Record<ToastTone, string> = {
  default: 'bg-accent',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
};
</script>

<template>
  <div
    v-if="activeMessage"
    role="status"
    aria-live="polite"
    class="fixed inset-x-4 bottom-5 z-50 mx-auto flex w-fit max-w-md items-center gap-2 rounded-lg border bg-surface px-3 py-2 text-xs font-medium text-ink shadow-sm md:left-auto md:right-5 md:mx-0"
    :class="TONE_BORDER[activeTone]"
  >
    <span
      class="h-1.5 w-1.5 shrink-0 rounded-full"
      :class="TONE_DOT[activeTone]"
      aria-hidden="true"
    />
    <span>{{ activeMessage }}</span>
    <button
      type="button"
      class="ml-1 inline-flex h-5 w-5 items-center justify-center rounded text-ink-muted hover:text-ink cursor-pointer"
      aria-label="Dismiss notification"
      @click="dismiss"
    >
      <svg
        class="h-3.5 w-3.5"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        aria-hidden="true"
      >
        <path d="M4.5 4.5l7 7m0-7l-7 7" />
      </svg>
    </button>
  </div>
</template>
