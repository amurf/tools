<script setup lang="ts">
import { computed } from 'vue';
import { TOOLS_ORIGIN, type ToolId } from '@tools/core';
import { ToolLazyLoader } from '@tools/ui';
import { TOOL_COPY } from './index-copy.ts';
import { getCachedToolComponent, loadToolModule } from './toolLoaders.ts';

const { toolId } = defineProps<{ toolId: ToolId }>();
const initialComponent = computed(() => getCachedToolComponent(toolId));
const load = () => loadToolModule(toolId);

function readSsrSummary(id: ToolId): string {
  if (import.meta.env.SSR) return TOOL_COPY[id].summary;
  if (typeof document === 'undefined') return '';
  const canonical = document.querySelector('link[rel="canonical"]')?.getAttribute('href');
  if (canonical !== `${TOOLS_ORIGIN}/${id}`) return '';
  return document.querySelector('#app header p')?.textContent?.trim() ?? '';
}

const summary = computed(() => readSsrSummary(toolId));
</script>

<template>
  <ToolLazyLoader :tool-id :load :initial-component :summary />
</template>
