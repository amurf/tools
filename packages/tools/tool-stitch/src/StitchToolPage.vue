<script setup lang="ts">
import { ToolLazyLoader } from '@suite/ui';

const loadWorkbench = () => import('./StitchWorkbench.vue');
</script>

<template>
  <ToolLazyLoader
    tool-id="stitch"
    summary="Stitch screenshots with seam overlap trim, build photo grids, or print ID front/back sheets."
    :load="loadWorkbench"
  />
</template>
