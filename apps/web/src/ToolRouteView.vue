<script setup lang="ts">
import { computed } from 'vue';
import { TOOLS_ORIGIN, getToolById, type ToolId } from '@tools/core';
import { ToolLazyLoader } from '@tools/ui';
import { TOOL_COPY } from './index-copy.ts';
import { getCachedToolComponent, loadToolModule } from './toolLoaders.ts';

const { toolId } = defineProps<{ toolId: ToolId }>();
const initialComponent = computed(() => getCachedToolComponent(toolId));
const load = () => loadToolModule(toolId);

const ssrRoute =
  !import.meta.env.SSR && typeof document !== 'undefined'
    ? (document.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? '')
    : '';
const ssrSummary =
  !import.meta.env.SSR && typeof document !== 'undefined'
    ? (document.getElementById('tool-summary')?.textContent?.trim() ?? '')
    : '';

const summary = computed(() => {
  if (import.meta.env.SSR) return TOOL_COPY[toolId].summary;
  return ssrSummary && ssrRoute === `${TOOLS_ORIGIN}${getToolById(toolId).route}` ? ssrSummary : '';
});
</script>

<template>
  <ToolLazyLoader :tool-id :load :initial-component :summary />
</template>
