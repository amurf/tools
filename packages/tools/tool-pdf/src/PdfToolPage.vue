<script setup lang="ts">
import { ToolLazyLoader } from '@suite/ui';

const loadWorkbench = () => import('./PdfWorkbench.vue');
</script>

<template>
  <ToolLazyLoader
    tool-id="pdf"
    summary="Merge, reorder, rotate, split, strip metadata, and permanently rasterize-redact PDFs."
    :load="loadWorkbench"
  />
</template>
