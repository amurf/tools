<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { computed, onMounted } from 'vue';
import { formatByteSize, type ToolMeta } from '@suite/core';
import { useOfflineStore } from '../offline-store.ts';

const { tool } = defineProps<{
  tool: ToolMeta;
}>();

const store = useOfflineStore();

const entry = computed(() => store.getToolEntry(tool.id));
const progress = computed(() => store.getToolState(tool.id));
const formattedSize = computed(() => (entry.value ? formatByteSize(entry.value.totalBytes) : ''));

onMounted(() => {
  void store.ensureLoaded();
});
</script>

<template>
  <div v-if="entry" class="flex items-center justify-between gap-2 px-4 pb-3 text-xs">
    <span class="font-mono tabular-nums text-ink-muted">{{ formattedSize }}</span>

    <span
      v-if="progress.state === 'ready'"
      :aria-label="`${tool.name} available offline`"
      class="inline-flex items-center gap-1 font-medium text-success"
    >
      <svg
        class="h-3.5 w-3.5 shrink-0"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M3.5 8.5l3 3 6-7" />
      </svg>
      <span>Offline ready</span>
    </span>

    <div v-else-if="progress.state === 'running'" class="flex items-center gap-2">
      <span class="font-mono tabular-nums text-ink-secondary">
        {{ progress.done }}/{{ progress.total || '…' }}
      </span>
      <button
        type="button"
        :aria-label="`Cancel ${tool.name} offline download`"
        class="suite-touch-target md:min-h-7 md:min-w-0 inline-flex items-center justify-center rounded border border-border-strong px-2 text-xs text-ink hover:bg-surface-subtle cursor-pointer"
        @click="store.cancelTool(tool.id)"
      >
        Cancel
      </button>
    </div>

    <button
      v-else-if="progress.state === 'error' || progress.state === 'cancelled'"
      type="button"
      :aria-label="`Retry ${tool.name} offline download (${formattedSize})`"
      class="suite-touch-target md:min-h-7 md:min-w-0 inline-flex items-center justify-center rounded border border-border-strong px-2 text-xs font-medium text-danger hover:bg-surface-subtle cursor-pointer"
      @click="store.downloadTool(tool.id)"
    >
      Retry
    </button>

    <button
      v-else-if="store.isOnline.value"
      type="button"
      :aria-label="`Save ${tool.name} offline (${formattedSize})`"
      class="suite-touch-target md:min-h-7 md:min-w-0 inline-flex items-center justify-center gap-1.5 rounded border border-border px-2 text-xs font-medium text-ink-secondary hover:border-border-strong hover:bg-surface-subtle hover:text-ink cursor-pointer"
      @click="store.downloadTool(tool.id)"
    >
      <svg
        class="h-3.5 w-3.5 shrink-0"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M8 2.5v7.5m0 0l-3-3m3 3l3-3M3 13h10" />
      </svg>
      <span>Save offline</span>
    </button>

    <span v-else class="text-ink-muted">Online only</span>
  </div>
</template>
