<script setup lang="ts">
import type { ToolMeta } from '@suite/core';

const { tool } = defineProps<{
  tool: ToolMeta;
}>();
</script>

<template>
  <section class="flex flex-1 flex-col items-center justify-center py-8">
    <div class="w-full max-w-lg rounded-lg border border-border bg-surface p-8 text-center">
      <h1 class="text-xl font-medium tracking-tight text-ink">
        {{ tool.name }}
      </h1>
      <p class="mt-2 text-sm leading-relaxed text-ink-secondary">
        {{ tool.summary }}
      </p>
      <p class="mt-4 font-mono text-xs text-ink-muted">
        {{ tool.formats }}
      </p>
      <p class="mt-6 border-t border-border pt-4 text-xs text-ink-muted">Stays on your device</p>
    </div>
  </section>
</template>
