<script setup lang="ts">
const {
  visible = false,
  title = 'Drop file to open locally',
  subtitle = 'Stays on your device',
} = defineProps<{
  visible?: boolean;
  title?: string;
  subtitle?: string;
}>();
</script>

<template>
  <div
    v-if="visible"
    aria-hidden="true"
    class="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-canvas/85 p-6"
  >
    <div class="rounded-lg border border-dashed border-accent bg-surface px-8 py-6 text-center">
      <p class="text-sm font-medium text-ink">{{ title }}</p>
      <p v-if="subtitle" class="mt-1 text-xs text-ink-muted">{{ subtitle }}</p>
    </div>
  </div>
</template>
