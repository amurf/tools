<script setup lang="ts">
import { ToolLazyLoader } from '@suite/ui';

const loadWorkbench = () => import('./SignWorkbench.vue');
</script>

<template>
  <ToolLazyLoader
    tool-id="sign"
    summary="Draw, type, or upload ink signatures and date stamps onto PDFs locally."
    :load="loadWorkbench"
  />
</template>
