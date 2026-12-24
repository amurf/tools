<script setup lang="ts">
import { ToolLazyLoader } from '@suite/ui';

const loadWorkbench = () => import('./PdfWorkbench.vue');
</script>

<template>
  <ToolLazyLoader tool-id="pdf" :load="loadWorkbench" />
</template>
