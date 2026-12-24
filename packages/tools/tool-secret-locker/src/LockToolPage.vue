<script setup lang="ts">
import { ToolLazyLoader } from '@suite/ui';

const loadWorkbench = () => import('./LockWorkbench.vue');
</script>

<template>
  <ToolLazyLoader tool-id="lock" :load="loadWorkbench" />
</template>
