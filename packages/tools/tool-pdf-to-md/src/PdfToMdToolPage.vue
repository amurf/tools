<script setup lang="ts">
import { ToolLazyLoader } from '@suite/ui';

const loadWorkbench = () => import('./PdfToMdWorkbench.vue');
</script>

<template>
  <ToolLazyLoader
    tool-id="pdf-to-md"
    summary="Convert PDFs into clean, structured Markdown locally with headings, lists, and GFM tables."
    :load="loadWorkbench"
  />
</template>
