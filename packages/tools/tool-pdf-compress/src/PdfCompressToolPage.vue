<script setup lang="ts">
import { ToolLazyLoader } from '@suite/ui';

const loadWorkbench = () => import('./PdfCompressWorkbench.vue');
</script>

<template>
  <ToolLazyLoader
    tool-id="pdf-compress"
    summary="Shrink PDFs locally with lossless structural compaction, image downsampling, and portal size targets."
    :load="loadWorkbench"
  />
</template>
