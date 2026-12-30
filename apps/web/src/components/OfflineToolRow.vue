<script setup lang="ts">
import { computed } from 'vue';
import { formatByteSize } from '@tools/core';
import { useOfflineStore, type ToolOfflineEntry } from '../offline-store.ts';

const { tool } = defineProps<{ tool: ToolOfflineEntry }>();
const store = useOfflineStore();

const BTN =
  'inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md border border-border-strong px-2.5 text-xs text-ink hover:bg-surface-subtle cursor-pointer md:min-h-7';
const progress = computed(() => store.getToolState(tool.toolId));
const isRetry = computed(
  () => progress.value.state === 'error' || progress.value.state === 'cancelled',
);
const size = computed(() => formatByteSize(tool.totalBytes));
</script>

<template>
  <li
    class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-canvas px-3 py-2 text-xs"
  >
    <div class="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5">
      <span class="font-medium text-ink">{{ tool.name }}</span>
      <span class="font-mono text-ink-muted">{{ tool.route }}</span>
      <span class="font-mono tabular-nums text-ink-secondary">{{ size }}</span>
    </div>

    <div class="flex items-center gap-2">
      <span
        v-if="progress.state === 'ready'"
        role="status"
        :aria-label="`${tool.name} offline ready`"
        class="font-medium text-success"
      >
        Offline ready
      </span>
      <template v-else-if="progress.state === 'running'">
        <span class="font-mono tabular-nums text-ink-secondary">
          {{ progress.done }}/{{ progress.total || '…' }}
        </span>
        <button type="button" :class="BTN" @click="store.cancelTool(tool.toolId)">Cancel</button>
      </template>
      <button
        v-else-if="store.isOnline.value"
        type="button"
        :aria-label="isRetry ? `Retry ${tool.name}` : `Save ${tool.name} offline (${size})`"
        :class="[BTN, 'font-medium']"
        @click="store.downloadTool(tool.toolId)"
      >
        {{ isRetry ? 'Retry' : 'Save offline' }}
      </button>
      <span v-else class="text-ink-muted">Online only</span>
    </div>
  </li>
</template>
