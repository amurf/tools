<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { warmUpAllToolsForOffline } from '../offline-warmup.ts';

const state = ref<'running' | 'ready' | 'error' | 'cancelled'>('running');
const done = ref(0);
const total = ref(0);
let abortCtrl: AbortController | null = null;

async function runWarmup(): Promise<void> {
  abortCtrl?.abort();
  abortCtrl = new AbortController();
  state.value = 'running';
  done.value = 0;
  total.value = 0;
  try {
    await warmUpAllToolsForOffline({
      signal: abortCtrl.signal,
      onProgress: ({ completed, total: totalCount }) => {
        done.value = completed;
        total.value = totalCount;
      },
    });
    state.value = 'ready';
  } catch (error: unknown) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      state.value = 'cancelled';
    } else {
      state.value = 'error';
    }
  } finally {
    abortCtrl = null;
  }
}

function cancelWarmup(): void {
  abortCtrl?.abort();
}

onMounted(() => {
  void runWarmup();
});

onBeforeUnmount(() => {
  abortCtrl?.abort();
});
</script>

<template>
  <div class="space-y-2 rounded-md border border-border bg-surface p-3">
    <div v-if="state === 'running'" class="space-y-2">
      <div class="flex items-center justify-between gap-2 text-xs">
        <span class="font-medium text-ink">
          Downloading tools ({{ done }}/{{ total || '…' }})…
        </span>
        <button
          type="button"
          class="suite-touch-target inline-flex items-center justify-center rounded border border-border-strong px-2.5 text-xs text-ink hover:bg-surface-subtle cursor-pointer"
          @click="cancelWarmup"
        >
          Cancel
        </button>
      </div>
      <progress
        :value="total > 0 ? done : undefined"
        :max="total > 0 ? total : 100"
        class="h-1.5 w-full accent-accent"
      />
    </div>

    <p v-else-if="state === 'ready'" role="status" class="text-xs font-medium text-success">
      All 4 tools, workers, and WASM modules are cached locally for Airplane Mode.
    </p>

    <div v-else class="flex flex-wrap items-center justify-between gap-2 text-xs">
      <span role="alert" class="text-danger">
        {{
          state === 'cancelled'
            ? 'Offline download cancelled.'
            : 'Offline download could not complete. Connect and retry.'
        }}
      </span>
      <button
        type="button"
        class="suite-touch-target inline-flex items-center justify-center rounded border border-border-strong bg-accent px-3 text-xs font-medium text-accent-ink hover:bg-accent-hover cursor-pointer"
        @click="runWarmup"
      >
        Retry
      </button>
    </div>
  </div>
</template>
