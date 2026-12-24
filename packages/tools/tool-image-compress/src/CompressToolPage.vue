<script setup lang="ts">
import { ToolLazyLoader } from '@suite/ui';

const loadWorkbench = () => import('./CompressWorkbench.vue');
</script>

<template>
  <ToolLazyLoader tool-id="compress" :load="loadWorkbench" />
</template>
