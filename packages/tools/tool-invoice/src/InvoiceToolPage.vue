<script setup lang="ts">
import { ToolLazyLoader } from '@suite/ui';

const loadWorkbench = () => import('./InvoiceWorkbench.vue');
</script>

<template>
  <ToolLazyLoader
    tool-id="invoice"
    summary="Build vector PDF invoices, receipts, and estimates with portable local JSON templates."
    :load="loadWorkbench"
  />
</template>
