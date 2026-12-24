<script setup lang="ts">
import { ToolLazyLoader } from '@suite/ui';

const loadWorkbench = () => import('./FillWorkbench.vue');
</script>

<template>
  <ToolLazyLoader
    tool-id="fill"
    summary="Fill PDF form fields, stamp text, checkmarks, dates, and signatures locally."
    :load="loadWorkbench"
  />
</template>
