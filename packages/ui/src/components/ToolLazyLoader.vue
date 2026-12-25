<script setup lang="ts">
import { onMounted, ref, shallowRef, type Component } from 'vue';
import { RouterLink } from 'vue-router';
import { getToolById, type ToolId } from '@suite/core';

const {
  toolId,
  load,
  summary = '',
} = defineProps<{
  toolId: ToolId;
  load: () => Promise<{ readonly default: Component }>;
  summary?: string;
}>();

const tool = getToolById(toolId);
const Workbench = shallowRef<Component | null>(null);
const loadFailed = ref(false);

async function loadWorkbench(): Promise<void> {
  loadFailed.value = false;
  try {
    const mod = await load();
    Workbench.value = mod.default;
  } catch {
    loadFailed.value = true;
  }
}

onMounted(() => {
  void loadWorkbench();
});
</script>

<template>
  <component :is="Workbench" v-if="Workbench" />
  <section
    v-else
    class="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center py-8"
  >
    <header class="mb-6 text-center">
      <h1 class="text-xl font-medium tracking-tight text-ink">
        {{ tool.name }}
      </h1>
      <p v-if="summary" class="mt-1.5 text-sm leading-relaxed text-ink-secondary">
        {{ summary }}
      </p>
    </header>

    <div class="w-full rounded-lg border border-border bg-surface p-8 text-center">
      <div v-if="loadFailed" role="alert" class="flex flex-col items-center gap-3">
        <p class="text-xs leading-relaxed text-ink-secondary">
          This tool needs a one-time download while online, or use 'Download all tools for offline
          use' in
          <RouterLink to="/about" class="font-medium text-ink underline underline-offset-4">
            About</RouterLink
          >.
        </p>
        <button type="button" class="suite-btn-primary" @click="loadWorkbench">Retry</button>
      </div>
      <p v-else class="text-xs text-ink-muted">Loading tool locally…</p>
    </div>

    <p class="mt-2 text-center text-xs text-ink-muted">Stays on your device · Zero uploads</p>
  </section>
</template>
