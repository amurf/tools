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
    class="inline-flex min-h-11 items-center gap-2 rounded-md border border-border-strong bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-subtle active:scale-[0.98] cursor-pointer md:min-h-7"
    @click="emit('reload')"
  >
    <span class="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />
    <span>Update available · Reload</span>
  </button>
  <span
    v-else-if="status === 'offline-ready'"
    role="status"
    aria-live="polite"
    class="inline-flex min-h-11 items-center gap-2 rounded-md border border-border bg-surface px-3 text-xs font-medium text-ink-secondary md:min-h-7"
  >
    <span class="h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true" />
    <span>Offline ready</span>
  </span>
</template>
