<script setup lang="ts">
import { ToolLazyLoader } from '@suite/ui';

const loadWorkbench = () => import('./GifWorkbench.vue');
</script>

<template>
  <ToolLazyLoader
    tool-id="gif"
    summary="Trim local videos into palette-optimized GIFs or grab zero-EXIF PNG/JPEG still frames."
    :load="loadWorkbench"
  />
</template>
