<script setup lang="ts">
import { ToolLazyLoader } from '@suite/ui';

const loadWorkbench = () => import('./PassportWorkbench.vue');
</script>

<template>
  <ToolLazyLoader
    tool-id="passport"
    summary="Frame biometric passport photos, hit portal KB limits, and tile 300 DPI print sheets."
    :load="loadWorkbench"
  />
</template>
