<script setup lang="ts">
import QuietFooter from './QuietFooter.vue';
import StatusPill, { type ShellStatus } from './StatusPill.vue';

const { isAboutPage = false, status = 'idle' } = defineProps<{
  isAboutPage?: boolean;
  status?: ShellStatus;
}>();

const emit = defineEmits<{
  reload: [];
}>();
</script>

<template>
  <div class="suite-safe-shell flex flex-col bg-canvas text-ink">
    <header
      v-if="status !== 'idle'"
      class="mx-auto flex w-full max-w-6xl items-center justify-end px-5 pt-4 pb-2"
    >
      <StatusPill :status @reload="emit('reload')" />
    </header>

    <main class="mx-auto flex w-full max-w-6xl flex-1 flex-col px-5 py-6">
      <slot />
    </main>

    <QuietFooter :is-about-page>
      <slot name="footer-action" />
    </QuietFooter>
  </div>
</template>
