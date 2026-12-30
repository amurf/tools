<script setup lang="ts">
import '@tools/ui/styles/workbench.css';
import { computed, onMounted } from 'vue';
import { formatByteSize } from '@tools/core';
import { useOfflineStore } from '../offline-store.ts';

const { toolId } = defineProps<{ toolId: string }>();
const { isOnline, ensureLoaded, cancelTool, downloadTool, getToolEntry, getToolState } =
  useOfflineStore();
const entry = computed(() => getToolEntry(toolId));
const progress = computed(() => getToolState(toolId));
const size = computed(() => (entry.value ? formatByteSize(entry.value.totalBytes) : ''));
const BTN =
  'ui-touch-target inline-flex items-center justify-center px-1 underline-offset-4 hover:underline cursor-pointer';

onMounted(() => void ensureLoaded());
</script>

<template>
  <template v-if="entry && (progress.state !== 'idle' || isOnline)">
    <span class="mx-2 select-none" aria-hidden="true">·</span>
    <span
      v-if="progress.state === 'ready'"
      :aria-label="`${entry.name} offline ready`"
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
      <button type="button" :class="[BTN, 'text-ink']" @click="cancelTool(toolId)">Cancel</button>
    </span>
    <button
      v-else-if="progress.state === 'error' || progress.state === 'cancelled'"
      type="button"
      :class="[BTN, 'text-danger']"
      @click="downloadTool(toolId)"
    >
      Retry offline save
    </button>
    <button
      v-else
      type="button"
      :aria-label="`Save ${entry.name} offline (${size})`"
      :class="[BTN, 'text-ink-secondary hover:text-ink']"
      @click="downloadTool(toolId)"
    >
      Save offline (<span class="font-mono tabular-nums">{{ size }}</span>)
    </button>
  </template>
</template>
