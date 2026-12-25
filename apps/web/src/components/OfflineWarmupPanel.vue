<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { formatByteSize, HeavyAssetLoadError, isHeavyAssetSetCached } from '@suite/core';
import {
  fetchOfflineAssetsManifest,
  warmUpAllHeavyTools,
  warmUpHeavyTool,
  warmUpStandardTools,
  type HeavyToolOfflineEntry,
  type OfflineAssetsManifest,
} from '../offline-warmup.ts';

type TierState = 'idle' | 'running' | 'ready' | 'error' | 'cancelled';

interface HeavyProgressState {
  readonly state: TierState;
  readonly done: number;
  readonly total: number;
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof HeavyAssetLoadError && error.code === 'ABORTED')
  );
}

const state = ref<'running' | 'ready' | 'error' | 'cancelled'>('running');
const done = ref<number>(0);
const total = ref<number>(0);
const manifest = ref<OfflineAssetsManifest | null>(null);
const heavyStates = ref<Record<string, HeavyProgressState>>({});
const bulkHeavyState = ref<TierState>('idle');
const bulkHeavyDone = ref<number>(0);
const bulkHeavyTotal = ref<number>(0);

let standardAbortCtrl: AbortController | null = null;
const heavyAbortCtrls = new Map<string, AbortController>();
let bulkHeavyAbortCtrl: AbortController | null = null;

const heavyTools = computed<readonly HeavyToolOfflineEntry[]>(() => manifest.value?.heavy ?? []);
const standardToolCount = computed<number>(() => manifest.value?.standard.routes.length ?? 0);
const heavyTotalBytes = computed<number>(() =>
  heavyTools.value.reduce((sum, entry) => sum + entry.totalBytes, 0),
);
const allHeavyReady = computed<boolean>(
  () =>
    heavyTools.value.length > 0 &&
    heavyTools.value.every((entry) => heavyStates.value[entry.toolId]?.state === 'ready'),
);

function getHeavyState(toolId: string): HeavyProgressState {
  return heavyStates.value[toolId] ?? { state: 'idle', done: 0, total: 0 };
}

function setHeavyState(toolId: string, next: HeavyProgressState): void {
  heavyStates.value = { ...heavyStates.value, [toolId]: next };
}

async function inspectCachedHeavyTools(tools: readonly HeavyToolOfflineEntry[]): Promise<void> {
  if (tools.length === 0) return;
  const updates: Record<string, HeavyProgressState> = {};
  await Promise.all(
    tools.map(async (tool) => {
      if (tool.assets.length === 0) return;
      try {
        const cached = await isHeavyAssetSetCached(tool.assets);
        if (cached) {
          updates[tool.toolId] = {
            state: 'ready',
            done: tool.assets.length + 1,
            total: tool.assets.length + 1,
          };
        }
      } catch {
        // Ignore Cache Storage access errors in restricted browsing contexts.
      }
    }),
  );
  if (Object.keys(updates).length > 0) {
    heavyStates.value = { ...heavyStates.value, ...updates };
  }
}

async function runWarmup(): Promise<void> {
  standardAbortCtrl?.abort();
  standardAbortCtrl = new AbortController();
  state.value = 'running';
  done.value = 0;
  total.value = 0;
  try {
    const loadedManifest =
      manifest.value ?? (await fetchOfflineAssetsManifest({ signal: standardAbortCtrl.signal }));
    manifest.value = loadedManifest;
    const inspectPromise = inspectCachedHeavyTools(loadedManifest.heavy);
    await warmUpStandardTools({
      manifest: loadedManifest,
      signal: standardAbortCtrl.signal,
      onProgress: ({ completed, total: totalCount }) => {
        done.value = completed;
        total.value = totalCount;
      },
    });
    await inspectPromise;
    state.value = 'ready';
  } catch (error: unknown) {
    if (isAbortError(error)) {
      state.value = 'cancelled';
    } else {
      state.value = 'error';
    }
  } finally {
    standardAbortCtrl = null;
  }
}

function cancelWarmup(): void {
  standardAbortCtrl?.abort();
}

async function runHeavyToolWarmup(tool: HeavyToolOfflineEntry): Promise<void> {
  heavyAbortCtrls.get(tool.toolId)?.abort();
  const ctrl = new AbortController();
  heavyAbortCtrls.set(tool.toolId, ctrl);
  setHeavyState(tool.toolId, { state: 'running', done: 0, total: 0 });

  try {
    await warmUpHeavyTool(tool, {
      signal: ctrl.signal,
      onProgress: ({ completed, total: totalCount }) => {
        setHeavyState(tool.toolId, { state: 'running', done: completed, total: totalCount });
      },
    });
    setHeavyState(tool.toolId, {
      state: 'ready',
      done: tool.assets.length + 1,
      total: tool.assets.length + 1,
    });
  } catch (error: unknown) {
    if (isAbortError(error)) {
      setHeavyState(tool.toolId, { state: 'cancelled', done: 0, total: 0 });
    } else {
      setHeavyState(tool.toolId, { state: 'error', done: 0, total: 0 });
    }
  } finally {
    heavyAbortCtrls.delete(tool.toolId);
  }
}

function cancelHeavyToolWarmup(toolId: string): void {
  heavyAbortCtrls.get(toolId)?.abort();
}

async function runAllHeavyWarmup(): Promise<void> {
  if (heavyTools.value.length === 0) return;
  bulkHeavyAbortCtrl?.abort();
  bulkHeavyAbortCtrl = new AbortController();
  bulkHeavyState.value = 'running';
  bulkHeavyDone.value = 0;
  bulkHeavyTotal.value = 0;

  try {
    await warmUpAllHeavyTools(heavyTools.value, {
      signal: bulkHeavyAbortCtrl.signal,
      onProgress: ({ completed, total: totalCount }) => {
        bulkHeavyDone.value = completed;
        bulkHeavyTotal.value = totalCount;
      },
    });
    const nextStates: Record<string, HeavyProgressState> = { ...heavyStates.value };
    for (const tool of heavyTools.value) {
      nextStates[tool.toolId] = {
        state: 'ready',
        done: tool.assets.length + 1,
        total: tool.assets.length + 1,
      };
    }
    heavyStates.value = nextStates;
    bulkHeavyState.value = 'ready';
  } catch (error: unknown) {
    if (isAbortError(error)) {
      bulkHeavyState.value = 'cancelled';
    } else {
      bulkHeavyState.value = 'error';
    }
  } finally {
    bulkHeavyAbortCtrl = null;
  }
}

function cancelAllHeavyWarmup(): void {
  bulkHeavyAbortCtrl?.abort();
}

onMounted(() => {
  void runWarmup();
});

onBeforeUnmount(() => {
  standardAbortCtrl?.abort();
  bulkHeavyAbortCtrl?.abort();
  for (const ctrl of heavyAbortCtrls.values()) {
    ctrl.abort();
  }
  heavyAbortCtrls.clear();
});
</script>

<template>
  <div class="space-y-3 rounded-md border border-border bg-surface p-3">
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
      {{
        heavyTools.length > 0
          ? `All ${standardToolCount} standard tools, workers, and WASM modules are cached locally for Airplane Mode.`
          : `All ${standardToolCount} tools, workers, and WASM modules are cached locally for Airplane Mode.`
      }}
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

    <div v-if="heavyTools.length > 0" class="space-y-2.5 border-t border-border pt-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="space-y-0.5">
          <p class="text-xs font-medium text-ink">Optional heavy offline tools</p>
          <p class="text-xs text-ink-secondary">
            Opt-in ML &amp; OCR models (<span class="font-mono tabular-nums">{{
              formatByteSize(heavyTotalBytes)
            }}</span>
            total) — never downloaded automatically.
          </p>
        </div>
        <button
          v-if="heavyTools.length > 1 && !allHeavyReady && bulkHeavyState !== 'running'"
          type="button"
          :aria-label="`Download all heavy (${formatByteSize(heavyTotalBytes)})`"
          class="suite-touch-target inline-flex items-center justify-center rounded border border-border-strong px-2.5 text-xs font-medium text-ink hover:bg-surface-subtle cursor-pointer"
          @click="runAllHeavyWarmup"
        >
          Download all heavy
        </button>
        <div v-else-if="bulkHeavyState === 'running'" class="flex items-center gap-2 text-xs">
          <span class="font-mono tabular-nums text-ink-secondary">
            {{ bulkHeavyDone }}/{{ bulkHeavyTotal || '…' }}
          </span>
          <button
            type="button"
            class="suite-touch-target inline-flex items-center justify-center rounded border border-border-strong px-2.5 text-xs text-ink hover:bg-surface-subtle cursor-pointer"
            @click="cancelAllHeavyWarmup"
          >
            Cancel all
          </button>
        </div>
      </div>

      <ul class="space-y-2">
        <li
          v-for="tool in heavyTools"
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
              v-if="getHeavyState(tool.toolId).state === 'ready'"
              role="status"
              :aria-label="`${tool.name} cached offline`"
              class="font-medium text-success"
            >
              Cached offline
            </span>
            <template v-else-if="getHeavyState(tool.toolId).state === 'running'">
              <span class="font-mono tabular-nums text-ink-secondary">
                {{ getHeavyState(tool.toolId).done }}/{{ getHeavyState(tool.toolId).total || '…' }}
              </span>
              <button
                type="button"
                class="suite-touch-target inline-flex items-center justify-center rounded border border-border-strong px-2.5 text-xs text-ink hover:bg-surface-subtle cursor-pointer"
                @click="cancelHeavyToolWarmup(tool.toolId)"
              >
                Cancel
              </button>
            </template>
            <button
              v-else
              type="button"
              :aria-label="
                getHeavyState(tool.toolId).state === 'error' ||
                getHeavyState(tool.toolId).state === 'cancelled'
                  ? `Retry ${tool.name}`
                  : `Download ${tool.name} (${formatByteSize(tool.totalBytes)})`
              "
              class="suite-touch-target inline-flex items-center justify-center rounded border border-border-strong px-2.5 text-xs font-medium text-ink hover:bg-surface-subtle cursor-pointer"
              @click="runHeavyToolWarmup(tool)"
            >
              {{
                getHeavyState(tool.toolId).state === 'error' ||
                getHeavyState(tool.toolId).state === 'cancelled'
                  ? 'Retry'
                  : 'Download'
              }}
            </button>
          </div>
        </li>
      </ul>
    </div>
  </div>
</template>
