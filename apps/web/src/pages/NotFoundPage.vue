<script setup lang="ts">
import { RouterLink } from 'vue-router';
import { TOOLS_NAME } from '@tools/core';
</script>

<template>
  <section
    class="mx-auto flex w-full max-w-md flex-1 flex-col items-start justify-center gap-3 py-6 sm:py-12"
  >
    <p class="font-mono text-xs text-ink-muted">404</p>
    <h1 class="text-2xl font-medium tracking-tight text-ink">Page not found</h1>
    <p class="text-sm leading-relaxed text-ink-secondary">
      This route does not exist in {{ TOOLS_NAME }}. Every tool runs locally from the index.
    </p>
    <RouterLink to="/" class="ui-btn-primary mt-2"> Browse all tools </RouterLink>
  </section>
</template>
