<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { computed, onMounted } from 'vue';
import { formatByteSize } from '@suite/core';
import { useOfflineStore } from '../offline-store.ts';

const { toolId } = defineProps<{
  toolId: string;
}>();

const store = useOfflineStore();

const entry = computed(() => store.getToolEntry(toolId));
const progress = computed(() => store.getToolState(toolId));
const formattedSize = computed(() => (entry.value ? formatByteSize(entry.value.totalBytes) : ''));

onMounted(() => {
  void store.ensureLoaded();
});
</script>

<template>
  <template v-if="entry && (progress.state !== 'idle' || store.isOnline.value)">
    <span class="mx-2 select-none" aria-hidden="true">·</span>

    <span
      v-if="progress.state === 'ready'"
      :aria-label="`${entry.name} available offline`"
      class="inline-flex min-h-11 items-center gap-1 px-1 text-success"
    >
      Offline ready
    </span>

    <span
      v-else-if="progress.state === 'running'"
      class="inline-flex items-center gap-1.5 text-ink-secondary"
    >
      <span>
        Saving offline (<span class="font-mono tabular-nums"
          >{{ progress.done }}/{{ progress.total || '…' }}</span
        >)…
      </span>
      <button
        type="button"
        class="suite-touch-target inline-flex items-center justify-center px-1 text-ink underline-offset-4 hover:underline cursor-pointer"
        @click="store.cancelTool(toolId)"
      >
        Cancel
      </button>
    </span>

    <button
      v-else-if="progress.state === 'error' || progress.state === 'cancelled'"
      type="button"
      class="suite-touch-target inline-flex items-center justify-center px-1 text-danger underline-offset-4 hover:underline cursor-pointer"
      @click="store.downloadTool(toolId)"
    >
      Retry offline save
    </button>

    <button
      v-else
      type="button"
      :aria-label="`Save ${entry.name} offline (${formattedSize})`"
      class="suite-touch-target inline-flex items-center justify-center px-1 text-ink-secondary underline-offset-4 hover:text-ink hover:underline cursor-pointer"
      @click="store.downloadTool(toolId)"
    >
      Save offline (<span class="font-mono tabular-nums">{{ formattedSize }}</span>)
    </button>
  </template>
</template>
