<script setup lang="ts">
import { ToolLazyLoader } from '@suite/ui';

const loadWorkbench = () => import('./PdfToImageWorkbench.vue');
</script>

<template>
  <ToolLazyLoader
    tool-id="pdf-to-image"
    summary="Render PDF pages to high-DPI PNG, JPEG, or WebP images locally with batch ZIP export."
    :load="loadWorkbench"
  />
</template>
