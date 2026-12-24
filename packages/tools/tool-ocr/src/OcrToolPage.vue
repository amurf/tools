<script setup lang="ts">
import { ToolLazyLoader } from '@suite/ui';

const loadWorkbench = () => import('./OcrWorkbench.vue');
</script>

<template>
  <ToolLazyLoader
    tool-id="ocr"
    summary="Extract English text from images and scanned PDFs locally in your browser."
    :load="loadWorkbench"
  />
</template>
