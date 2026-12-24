<script setup lang="ts">
import { ToolLazyLoader } from '@suite/ui';

const loadWorkbench = () => import('./OcrWorkbench.vue');
</script>

<template>
  <ToolLazyLoader tool-id="ocr" :load="loadWorkbench" />
</template>
