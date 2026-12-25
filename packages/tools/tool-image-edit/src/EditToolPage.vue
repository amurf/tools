<script setup lang="ts">
import { ToolLazyLoader } from '@suite/ui';

const loadWorkbench = () => import('./EditWorkbench.vue');
</script>

<template>
  <ToolLazyLoader
    tool-id="edit"
    summary="Redact, annotate, crop, inspect, and losslessly strip photo EXIF metadata."
    :load="loadWorkbench"
  />
</template>
