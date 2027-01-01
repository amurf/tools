<script setup lang="ts">
import '@tools/ui/styles/workbench.css';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { formatByteSize } from '@tools/core';
import { useOfflineStore } from '../offline-store.ts';
import OfflineToolRow from './OfflineToolRow.vue';

const { autoStart = true } = defineProps<{ autoStart?: boolean }>();
const store = useOfflineStore();
const showStandardTools = ref(!autoStart);

const BTN_PRI =
  'inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md border border-transparent bg-accent px-4 text-xs font-medium text-accent-ink hover:bg-accent-hover active:scale-[0.98] cursor-pointer md:min-h-8';
const BTN_SEC =
  'inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md border border-border-strong px-3 text-xs text-ink hover:bg-surface-subtle active:scale-[0.98] cursor-pointer md:min-h-7';

const stdSize = computed(() => formatByteSize(store.standardTotalBytes.value));
const heavySize = computed(() => formatByteSize(store.heavyTotalBytes.value));
const canBulkHeavy = computed(
  () =>
    store.heavyTools.value.length > 1 &&
    !store.allHeavyReady.value &&
    store.bulkHeavyState.value !== 'running' &&
    store.isOnline.value,
);
const statusError = computed(() => {
  const s = store.standardState.value;
  if (s === 'cancelled')
    return { msg: 'Offline download cancelled.', retry: store.downloadAllStandard };
  if (s === 'error')
    return {
      msg: 'Offline download could not complete. Connect and retry.',
      retry: store.downloadAllStandard,
    };
  if (store.manifestState.value === 'error')
    return {
      msg: 'Could not load offline tool list. Connect and retry.',
      retry: store.ensureLoaded,
    };
  return null;
});

onMounted(() => void (autoStart ? store.downloadAllStandard() : store.ensureLoaded()));
onBeforeUnmount(store.cancelAll);
</script>

<template>
  <div class="space-y-3 border-t border-border pt-3">
    <div v-if="store.standardState.value === 'running'" class="space-y-2">
      <div class="flex items-center justify-between gap-2 text-xs">
        <span class="font-medium text-ink">
          Downloading tools (<span class="font-mono tabular-nums"
            >{{ store.standardDone.value }}/{{ store.standardTotal.value || '…' }}</span
          >)…
        </span>
        <button type="button" :class="BTN_SEC" @click="store.cancelAllStandard()">Cancel</button>
      </div>
      <progress
        :value="store.standardTotal.value > 0 ? store.standardDone.value : undefined"
        :max="store.standardTotal.value > 0 ? store.standardTotal.value : 100"
        class="h-1.5 w-full accent-accent"
      />
    </div>

    <p
      v-else-if="store.standardState.value === 'ready' || store.allStandardReady.value"
      role="status"
      class="text-xs font-medium text-success"
    >
      All {{ store.standardToolCount.value
      }}{{ store.heavyTools.value.length > 0 ? ' standard' : '' }} tools are saved locally for
      offline use.
    </p>

    <div v-else-if="statusError" class="flex flex-wrap items-center justify-between gap-2 text-xs">
      <span role="alert" class="text-danger">{{ statusError.msg }}</span>
      <button type="button" :class="BTN_PRI" @click="statusError.retry()">Retry</button>
    </div>

    <div
      v-else-if="store.manifest.value"
      class="flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between"
    >
      <div class="min-w-0 flex-1 space-y-0.5">
        <p class="text-xs font-medium text-ink">
          Standard offline tools (<span class="tabular-nums">{{
            store.standardToolCount.value
          }}</span>)
        </p>
        <p class="text-xs text-ink-secondary">
          Save individual tools below or download all standard tools (<span
            class="font-mono tabular-nums"
            >{{ stdSize }}</span
          >
          total).
        </p>
      </div>
      <button
        v-if="store.isOnline.value"
        type="button"
        :aria-label="`Download all standard (${stdSize})`"
        :class="BTN_PRI"
        @click="store.downloadAllStandard()"
      >
        Download all standard
      </button>
    </div>

    <p v-else class="text-xs text-ink-secondary">Loading offline tool list…</p>

    <div v-if="store.standardTools.value.length > 0" class="space-y-2">
      <button
        v-if="autoStart"
        type="button"
        :aria-expanded="showStandardTools"
        class="inline-flex min-h-11 items-center text-xs font-medium tabular-nums text-ink-secondary underline-offset-4 hover:text-ink hover:underline cursor-pointer md:min-h-7"
        @click="showStandardTools = !showStandardTools"
      >
        {{
          showStandardTools
            ? 'Hide individual standard tools'
            : `Show individual standard tools (${store.standardTools.value.length})`
        }}
      </button>
      <ul v-if="showStandardTools" class="space-y-2">
        <OfflineToolRow v-for="tool in store.standardTools.value" :key="tool.toolId" :tool />
      </ul>
    </div>

    <div v-if="store.heavyTools.value.length > 0" class="space-y-3 border-t border-border pt-3">
      <div class="flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div class="min-w-0 flex-1 space-y-0.5">
          <p class="text-xs font-medium text-ink">Optional heavy offline tools</p>
          <p class="text-xs text-ink-secondary">
            Opt-in ML &amp; OCR models (<span class="font-mono tabular-nums">{{ heavySize }}</span>
            total) — never downloaded automatically.
          </p>
        </div>
        <button
          v-if="canBulkHeavy"
          type="button"
          :aria-label="`Download all heavy (${heavySize})`"
          :class="[BTN_SEC, 'font-medium']"
          @click="store.downloadAllHeavy()"
        >
          Download all heavy
        </button>
        <div
          v-else-if="store.bulkHeavyState.value === 'running'"
          class="flex items-center gap-2 text-xs"
        >
          <span class="font-mono tabular-nums text-ink-secondary">
            {{ store.bulkHeavyDone.value }}/{{ store.bulkHeavyTotal.value || '…' }}
          </span>
          <button type="button" :class="BTN_SEC" @click="store.cancelAllHeavy()">Cancel all</button>
        </div>
      </div>
      <ul class="space-y-2">
        <OfflineToolRow v-for="tool in store.heavyTools.value" :key="tool.toolId" :tool />
      </ul>
    </div>
  </div>
</template>
