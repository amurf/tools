<script setup lang="ts">
import { ToolLazyLoader } from '@suite/ui';

const loadWorkbench = () => import('./EditWorkbench.vue');
</script>

<template>
  <ToolLazyLoader tool-id="edit" :load="loadWorkbench" />
</template>
