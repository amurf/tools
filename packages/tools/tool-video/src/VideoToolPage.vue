<script setup lang="ts">
import { ToolLazyLoader } from '@suite/ui';

const loadWorkbench = () => import('./VideoWorkbench.vue');
</script>

<template>
  <ToolLazyLoader
    tool-id="video"
    summary="Trim, resize, mute, and compress MP4 videos locally."
    :load="loadWorkbench"
  />
</template>
