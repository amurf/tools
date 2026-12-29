<script setup lang="ts">
import { computed } from 'vue';
import type { ToolId } from '@suite/core';
import { ToolLazyLoader } from '@suite/ui';
import { getCachedToolComponent, loadToolModule, type ToolModule } from './toolLoaders.ts';

const { toolId } = defineProps<{
  toolId: ToolId;
}>();

const initialComponent = computed(() => getCachedToolComponent(toolId));

function load(): Promise<ToolModule> {
  return loadToolModule(toolId);
}
</script>

<template>
  <ToolLazyLoader :tool-id :load :initial-component />
</template>
