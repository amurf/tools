<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { formatByteSize } from '@suite/core';
import { useOfflineStore } from '../offline-store.ts';

const { autoStart = true } = defineProps<{
  autoStart?: boolean;
}>();

const store = useOfflineStore();
const showStandardTools = ref(!autoStart);

onMounted(() => {
  if (autoStart) {
    void store.downloadAllStandard();
  } else {
    void store.ensureLoaded();
  }
});

onBeforeUnmount(() => {
  store.cancelAll();
});
</script>

<template>
  <div class="space-y-3 rounded-md border border-border bg-surface p-3">
    <div v-if="store.standardState.value === 'running'" class="space-y-2">
      <div class="flex items-center justify-between gap-2 text-xs">
        <span class="font-medium text-ink">
          Downloading tools ({{ store.standardDone.value }}/{{ store.standardTotal.value || '…' }})…
        </span>
        <button
          type="button"
          class="suite-touch-target inline-flex items-center justify-center rounded border border-border-strong px-2.5 text-xs text-ink hover:bg-surface-subtle cursor-pointer"
          @click="store.cancelAllStandard()"
        >
          Cancel
        </button>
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
      {{
        store.heavyTools.value.length > 0
          ? `All ${store.standardToolCount.value} standard tools, workers, and WASM modules are cached locally for Airplane Mode.`
          : `All ${store.standardToolCount.value} tools, workers, and WASM modules are cached locally for Airplane Mode.`
      }}
    </p>

    <div
      v-else-if="store.standardState.value === 'error' || store.standardState.value === 'cancelled'"
      class="flex flex-wrap items-center justify-between gap-2 text-xs"
    >
      <span role="alert" class="text-danger">
        {{
          store.standardState.value === 'cancelled'
            ? 'Offline download cancelled.'
            : 'Offline download could not complete. Connect and retry.'
        }}
      </span>
      <button
        type="button"
        class="suite-touch-target inline-flex items-center justify-center rounded border border-border-strong bg-accent px-3 text-xs font-medium text-accent-ink hover:bg-accent-hover cursor-pointer"
        @click="store.downloadAllStandard()"
      >
        Retry
      </button>
    </div>

    <div
      v-else-if="store.manifestState.value === 'error'"
      class="flex flex-wrap items-center justify-between gap-2 text-xs"
    >
      <span role="alert" class="text-danger">
        Could not load offline tool list. Connect and retry.
      </span>
      <button
        type="button"
        class="suite-touch-target inline-flex items-center justify-center rounded border border-border-strong bg-accent px-3 text-xs font-medium text-accent-ink hover:bg-accent-hover cursor-pointer"
        @click="store.ensureLoaded()"
      >
        Retry
      </button>
    </div>

    <div v-else-if="store.manifest.value" class="flex flex-wrap items-center justify-between gap-2">
      <div class="space-y-0.5">
        <p class="text-xs font-medium text-ink">
          Standard offline tools ({{ store.standardToolCount.value }})
        </p>
        <p class="text-xs text-ink-secondary">
          Download individual tools below or all standard tools (<span
            class="font-mono tabular-nums"
            >{{ formatByteSize(store.standardTotalBytes.value) }}</span
          >
          total).
        </p>
      </div>
      <button
        v-if="store.isOnline.value"
        type="button"
        :aria-label="`Download all standard (${formatByteSize(store.standardTotalBytes.value)})`"
        class="suite-touch-target inline-flex items-center justify-center rounded border border-border-strong bg-accent px-3 text-xs font-medium text-accent-ink hover:bg-accent-hover cursor-pointer"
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
        class="text-xs font-medium text-ink-secondary underline-offset-4 hover:text-ink hover:underline cursor-pointer"
        @click="showStandardTools = !showStandardTools"
      >
        {{
          showStandardTools
            ? 'Hide individual standard tools'
            : `Show individual standard tools (${store.standardTools.value.length})`
        }}
      </button>

      <ul v-if="showStandardTools" class="space-y-2">
        <li
          v-for="tool in store.standardTools.value"
          :key="tool.toolId"
          class="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-canvas px-3 py-2 text-xs"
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
              v-if="store.getToolState(tool.toolId).state === 'ready'"
              role="status"
              :aria-label="`${tool.name} cached offline`"
              class="font-medium text-success"
            >
              Cached offline
            </span>
            <template v-else-if="store.getToolState(tool.toolId).state === 'running'">
              <span class="font-mono tabular-nums text-ink-secondary">
                {{ store.getToolState(tool.toolId).done }}/{{
                  store.getToolState(tool.toolId).total || '…'
                }}
              </span>
              <button
                type="button"
                class="suite-touch-target inline-flex items-center justify-center rounded border border-border-strong px-2.5 text-xs text-ink hover:bg-surface-subtle cursor-pointer"
                @click="store.cancelTool(tool.toolId)"
              >
                Cancel
              </button>
            </template>
            <button
              v-else-if="store.isOnline.value"
              type="button"
              :aria-label="
                store.getToolState(tool.toolId).state === 'error' ||
                store.getToolState(tool.toolId).state === 'cancelled'
                  ? `Retry ${tool.name}`
                  : `Download ${tool.name} (${formatByteSize(tool.totalBytes)})`
              "
              class="suite-touch-target inline-flex items-center justify-center rounded border border-border-strong px-2.5 text-xs font-medium text-ink hover:bg-surface-subtle cursor-pointer"
              @click="store.downloadTool(tool.toolId)"
            >
              {{
                store.getToolState(tool.toolId).state === 'error' ||
                store.getToolState(tool.toolId).state === 'cancelled'
                  ? 'Retry'
                  : 'Download'
              }}
            </button>
            <span v-else class="text-ink-muted">Online only</span>
          </div>
        </li>
      </ul>
    </div>

    <div v-if="store.heavyTools.value.length > 0" class="space-y-2.5 border-t border-border pt-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="space-y-0.5">
          <p class="text-xs font-medium text-ink">Optional heavy offline tools</p>
          <p class="text-xs text-ink-secondary">
            Opt-in ML &amp; OCR models (<span class="font-mono tabular-nums">{{
              formatByteSize(store.heavyTotalBytes.value)
            }}</span>
            total) — never downloaded automatically.
          </p>
        </div>
        <button
          v-if="
            store.heavyTools.value.length > 1 &&
            !store.allHeavyReady.value &&
            store.bulkHeavyState.value !== 'running' &&
            store.isOnline.value
          "
          type="button"
          :aria-label="`Download all heavy (${formatByteSize(store.heavyTotalBytes.value)})`"
          class="suite-touch-target inline-flex items-center justify-center rounded border border-border-strong px-2.5 text-xs font-medium text-ink hover:bg-surface-subtle cursor-pointer"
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
          <button
            type="button"
            class="suite-touch-target inline-flex items-center justify-center rounded border border-border-strong px-2.5 text-xs text-ink hover:bg-surface-subtle cursor-pointer"
            @click="store.cancelAllHeavy()"
          >
            Cancel all
          </button>
        </div>
      </div>

      <ul class="space-y-2">
        <li
          v-for="tool in store.heavyTools.value"
          :key="tool.toolId"
          class="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-canvas px-3 py-2 text-xs"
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
              v-if="store.getToolState(tool.toolId).state === 'ready'"
              role="status"
              :aria-label="`${tool.name} cached offline`"
              class="font-medium text-success"
            >
              Cached offline
            </span>
            <template v-else-if="store.getToolState(tool.toolId).state === 'running'">
              <span class="font-mono tabular-nums text-ink-secondary">
                {{ store.getToolState(tool.toolId).done }}/{{
                  store.getToolState(tool.toolId).total || '…'
                }}
              </span>
              <button
                type="button"
                class="suite-touch-target inline-flex items-center justify-center rounded border border-border-strong px-2.5 text-xs text-ink hover:bg-surface-subtle cursor-pointer"
                @click="store.cancelTool(tool.toolId)"
              >
                Cancel
              </button>
            </template>
            <button
              v-else-if="store.isOnline.value"
              type="button"
              :aria-label="
                store.getToolState(tool.toolId).state === 'error' ||
                store.getToolState(tool.toolId).state === 'cancelled'
                  ? `Retry ${tool.name}`
                  : `Download ${tool.name} (${formatByteSize(tool.totalBytes)})`
              "
              class="suite-touch-target inline-flex items-center justify-center rounded border border-border-strong px-2.5 text-xs font-medium text-ink hover:bg-surface-subtle cursor-pointer"
              @click="store.downloadTool(tool.toolId)"
            >
              {{
                store.getToolState(tool.toolId).state === 'error' ||
                store.getToolState(tool.toolId).state === 'cancelled'
                  ? 'Retry'
                  : 'Download'
              }}
            </button>
            <span v-else class="text-ink-muted">Online only</span>
          </div>
        </li>
      </ul>
    </div>
  </div>
</template>
