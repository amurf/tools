<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, watchEffect } from 'vue';
import { RouterView, useRoute } from 'vue-router';
import { TOOLS, getRouteTitle, normalizeRoutePath } from '@tools/core';
import { ShellLayout } from '@tools/ui';
import { usePwaState } from './pwa.ts';

const TOOL_IDS = new Set<string>(TOOLS.map((t) => t.id));
const route = useRoute();
const { status, reloadForUpdate, offlineUi, loadOfflineUi, start } = usePwaState();

const normalizedPath = computed(() => normalizeRoutePath(route.path));
const activeToolId = computed(() => {
  const id = normalizedPath.value.slice(1);
  return TOOL_IDS.has(id) ? id : '';
});

let cancelDeferred: (() => void) | null = null;
const clearDeferred = (): void => {
  cancelDeferred?.();
  cancelDeferred = null;
};

watchEffect(() => {
  if (typeof document === 'undefined') return;
  document.title = getRouteTitle(route.path);
  clearDeferred();
  if (!activeToolId.value || offlineUi.value || typeof window === 'undefined') return;
  const trigger = (): void => {
    cancelDeferred = null;
    if (activeToolId.value) void loadOfflineUi();
  };
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(trigger, { timeout: 600 });
    cancelDeferred = () => window.cancelIdleCallback(id);
  } else {
    const id = setTimeout(trigger, 150);
    cancelDeferred = () => clearTimeout(id);
  }
});

onMounted(start);
onBeforeUnmount(clearDeferred);
</script>

<template>
  <ShellLayout :is-about-page="normalizedPath === '/about'" :status @reload="reloadForUpdate">
    <RouterView />
    <template #footer-action>
      <component
        :is="offlineUi.ToolOfflineCue"
        v-if="offlineUi && activeToolId"
        :tool-id="activeToolId"
      />
    </template>
  </ShellLayout>
</template>
