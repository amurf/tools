<script setup lang="ts">
import { ToolLazyLoader } from '@suite/ui';

const loadWorkbench = () => import('./CompressWorkbench.vue');
</script>

<template>
  <ToolLazyLoader
    tool-id="compress"
    summary="Batch optimize, resize, convert between JPEG, PNG, and WebP, and strip EXIF metadata."
    :load="loadWorkbench"
  />
</template>
