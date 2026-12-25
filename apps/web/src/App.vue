<script setup lang="ts">
import { watchEffect } from 'vue';
import { RouterView, useRoute } from 'vue-router';
import { getRouteTitle } from '@suite/core';
import { ShellLayout } from '@suite/ui';
import { usePwaState } from './pwa.ts';

const route = useRoute();
const { status, reloadForUpdate, offlineUi, loadOfflineUi } = usePwaState();

function activeToolId(): string {
  return route.path === '/' || route.path === '/about' ? '' : route.path.slice(1);
}

watchEffect(() => {
  if (typeof document !== 'undefined') {
    document.title = getRouteTitle(route.path);
    if (route.path !== '/about') void loadOfflineUi();
  }
});
</script>

<template>
  <ShellLayout :is-about-page="route.path === '/about'" :status @reload="reloadForUpdate">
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
