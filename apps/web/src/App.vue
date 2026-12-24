<script setup lang="ts">
import { computed, watchEffect } from 'vue';
import { RouterView, useRoute } from 'vue-router';
import { getRouteTitle } from '@suite/core';
import { ShellLayout } from '@suite/ui';
import { usePwaState } from './pwa.ts';

const route = useRoute();
const { status, reloadForUpdate } = usePwaState();

const isAboutPage = computed(() => route.meta.isAboutPage === true);

watchEffect(() => {
  if (typeof document !== 'undefined') {
    document.title = getRouteTitle(route.path);
  }
});
</script>

<template>
  <ShellLayout :is-about-page :status @reload="reloadForUpdate">
    <RouterView />
  </ShellLayout>
</template>
