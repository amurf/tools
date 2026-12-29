<script setup lang="ts">
import { onBeforeUnmount, watchEffect } from 'vue';
import { RouterView, useRoute } from 'vue-router';
import { SUITE_TOOLS, getRouteTitle, normalizeRoutePath } from '@suite/core';
import { ShellLayout } from '@suite/ui';
import { usePwaState } from './pwa.ts';

const TOOL_IDS = new Set<string>(SUITE_TOOLS.map((tool) => tool.id));

const route = useRoute();
const { status, reloadForUpdate, offlineUi, loadOfflineUi } = usePwaState();

let cancelDeferredOfflineUi: (() => void) | null = null;

function activeToolId(): string {
  const normalized = normalizeRoutePath(route.path);
  const candidate = normalized.slice(1);
  return TOOL_IDS.has(candidate) ? candidate : '';
}

function clearDeferredOfflineUi(): void {
  cancelDeferredOfflineUi?.();
  cancelDeferredOfflineUi = null;
}

function triggerDeferredOfflineUi(): void {
  cancelDeferredOfflineUi = null;
  if (activeToolId()) {
    void loadOfflineUi();
  }
}

function scheduleOfflineUiLoad(): void {
  if (offlineUi.value || typeof window === 'undefined') return;
  clearDeferredOfflineUi();
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(triggerDeferredOfflineUi, { timeout: 600 });
    cancelDeferredOfflineUi = () => {
      window.cancelIdleCallback(id);
    };
  } else {
    const id = setTimeout(triggerDeferredOfflineUi, 150);
    cancelDeferredOfflineUi = () => {
      clearTimeout(id);
    };
  }
}

watchEffect(() => {
  if (typeof document !== 'undefined') {
    document.title = getRouteTitle(route.path);
    if (activeToolId()) {
      scheduleOfflineUiLoad();
    } else {
      clearDeferredOfflineUi();
    }
  }
});

onBeforeUnmount(clearDeferredOfflineUi);
</script>

<template>
  <ShellLayout
    :is-about-page="normalizeRoutePath(route.path) === '/about'"
    :status
    @reload="reloadForUpdate"
  >
    <RouterView />
    <template #footer-action>
      <component
        :is="offlineUi.ToolOfflineCue"
        v-if="offlineUi && activeToolId()"
        :tool-id="activeToolId()"
      />
    </template>
  </ShellLayout>
</template>
