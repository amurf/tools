<script setup lang="ts">
import { ToolLazyLoader } from '@suite/ui';

const loadWorkbench = () => import('./LockWorkbench.vue');
</script>

<template>
  <ToolLazyLoader
    tool-id="lock"
    summary="Encrypt text into zero-server #fragment links or lock any file into an encrypted .enc archive."
    :load="loadWorkbench"
  />
</template>
