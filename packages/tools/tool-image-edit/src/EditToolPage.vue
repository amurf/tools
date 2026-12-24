<script setup lang="ts">
import { ToolLazyLoader } from '@suite/ui';

const loadWorkbench = () => import('./EditWorkbench.vue');
</script>

<template>
  <ToolLazyLoader
    tool-id="edit"
    summary="Redact, annotate, crop, inspect EXIF metadata, and losslessly strip photo metadata."
    :load="loadWorkbench"
  />
</template>
