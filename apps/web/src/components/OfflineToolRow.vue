<script setup lang="ts">
import { formatByteSize } from '@suite/core';
import type { ToolOfflineProgress } from '../offline-store.ts';
import type { ToolOfflineEntry } from '../offline-warmup.ts';

const { tool, progress, isOnline } = defineProps<{
  tool: ToolOfflineEntry;
  progress: ToolOfflineProgress;
  isOnline: boolean;
}>();

const emit = defineEmits<{
  download: [toolId: string];
  cancel: [toolId: string];
}>();
</script>

<template>
  <li
    class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-canvas px-3 py-2 text-xs"
  >
    <div class="min-w-0 flex-1">
      <span class="font-medium text-ink">{{ tool.name }}</span>
      <span class="ml-2 font-mono text-ink-muted">{{ tool.route }}</span>
      <span class="ml-2 font-mono tabular-nums text-ink-secondary">{{
        formatByteSize(tool.totalBytes)
      }}</span>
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
        <button
          type="button"
          class="inline-flex min-h-11 min-w-11 items-center justify-center rounded border border-border-strong px-2.5 text-xs text-ink hover:bg-surface-subtle cursor-pointer md:min-h-7"
          @click="emit('cancel', tool.toolId)"
        >
          Cancel
        </button>
      </template>
      <button
        v-else-if="isOnline"
        type="button"
        :aria-label="
          progress.state === 'error' || progress.state === 'cancelled'
            ? `Retry ${tool.name}`
            : `Save ${tool.name} offline (${formatByteSize(tool.totalBytes)})`
        "
        class="inline-flex min-h-11 min-w-11 items-center justify-center rounded border border-border-strong px-2.5 text-xs font-medium text-ink hover:bg-surface-subtle cursor-pointer md:min-h-7"
        @click="emit('download', tool.toolId)"
      >
        {{
          progress.state === 'error' || progress.state === 'cancelled' ? 'Retry' : 'Save offline'
        }}
      </button>
      <span v-else class="text-ink-muted">Online only</span>
    </div>
  </li>
</template>
