<script setup lang="ts">
import { ToolLazyLoader } from '@suite/ui';

const loadWorkbench = () => import('./ScanWorkbench.vue');
</script>

<template>
  <ToolLazyLoader
    tool-id="scan"
    summary="Dewarp document photos, clean scan shadows, and export multi-page PDFs."
    :load="loadWorkbench"
  />
</template>
