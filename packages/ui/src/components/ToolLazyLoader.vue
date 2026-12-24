<script setup lang="ts">
import { onMounted, ref, shallowRef, type Component } from 'vue';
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
  <section v-else class="flex flex-1 flex-col items-center justify-center py-8">
    <div class="w-full max-w-lg rounded-lg border border-border bg-surface p-8 text-center">
      <h1 class="text-xl font-medium tracking-tight text-ink">
        {{ tool.name }}
      </h1>
      <p v-if="summary" class="mt-2 text-sm leading-relaxed text-ink-secondary">
        {{ summary }}
      </p>
      <div v-if="loadFailed" role="alert" class="mt-4 space-y-3">
        <p class="text-xs text-ink-secondary">
          This tool needs a one-time download while online, or use 'Download all tools for offline
          use' in About.
        </p>
        <button type="button" class="suite-btn-primary" @click="loadWorkbench">Retry</button>
      </div>
      <p v-else class="mt-6 border-t border-border pt-4 text-xs text-ink-muted">
        Stays on your device
      </p>
    </div>
  </section>
</template>
