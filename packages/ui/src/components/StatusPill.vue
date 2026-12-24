<script setup lang="ts">
export type ShellStatus = 'idle' | 'offline-ready' | 'update-available';

const { status } = defineProps<{
  status: ShellStatus;
}>();

const emit = defineEmits<{
  reload: [];
}>();
</script>

<template>
  <button
    v-if="status === 'update-available'"
    type="button"
    class="suite-touch-target inline-flex items-center gap-2 rounded-full border border-border-strong bg-surface px-3.5 text-xs font-medium text-ink hover:bg-surface-subtle cursor-pointer"
    @click="emit('reload')"
  >
    <span class="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />
    <span>Update available · Reload</span>
  </button>
  <span
    v-else-if="status === 'offline-ready'"
    role="status"
    aria-live="polite"
    class="suite-touch-target inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3.5 text-xs font-medium text-ink-secondary"
  >
    <span class="h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true" />
    <span>Offline · Ready</span>
  </span>
</template>
