<script setup lang="ts">
import { ToolLazyLoader } from '@suite/ui';

const loadWorkbench = () => import('./BgWorkbench.vue');
</script>

<template>
  <ToolLazyLoader
    tool-id="bg"
    summary="Cut out portraits and objects locally with edge feathering and transparent PNG export."
    :load="loadWorkbench"
  />
</template>
