<script setup lang="ts">
import { RouterLink } from 'vue-router';

const { isAboutPage = false } = defineProps<{
  isAboutPage?: boolean;
}>();
</script>

<template>
  <footer class="mx-auto w-full max-w-6xl px-5 pb-6 pt-8">
    <div class="flex flex-wrap items-center justify-center text-xs text-ink-muted">
      <span>Local</span>
      <span class="mx-2 select-none" aria-hidden="true">·</span>
      <span>Open Source</span>
      <slot />
      <span class="mx-2 select-none" aria-hidden="true">·</span>
      <span v-if="isAboutPage" class="inline-flex min-h-11 items-center px-1 text-ink">About</span>
      <RouterLink
        v-else
        to="/about"
        class="suite-touch-target inline-flex items-center justify-center px-1 text-ink-secondary underline-offset-4 hover:text-ink hover:underline"
      >
        About
      </RouterLink>
    </div>
  </footer>
</template>
