<script setup lang="ts">
import { computed, getCurrentInstance } from 'vue';
import { RouterLink } from 'vue-router';
import { formatByteSize } from '@tools/core';
import type { UseHeavyAssetsController } from '../composables/useHeavyAssets.ts';
import UiButton from './UiButton.vue';

const {
  controller,
  assetLabel,
  cancellable = true,
  actionLabel = 'Download model',
  variant = 'primary',
} = defineProps<{
  controller: UseHeavyAssetsController;
  assetLabel: string;
  cancellable?: boolean;
  actionLabel?: string;
  variant?: 'primary' | 'outline';
}>();

const emit = defineEmits<{
  download: [];
  cancel: [];
  retry: [];
}>();

const instance = getCurrentInstance();

function hasListener(propName: string): boolean {
  const props = instance?.vnode.props;
  return Boolean(props && typeof props[propName] === 'function');
}

const handleDownload = (): void => {
  if (hasListener('onDownload')) emit('download');
  else void controller.download();
};
const handleCancel = (): void => {
  if (hasListener('onCancel')) emit('cancel');
  else controller.cancel();
};
const handleRetry = (): void => {
  if (hasListener('onRetry')) emit('retry');
  else void controller.download({ forceRefresh: true });
};

const formattedSize = computed(() => formatByteSize(controller.totalBytes.value));
</script>

<template>
  <div
    v-if="controller.state.value !== 'ready'"
    class="rounded-md border border-border bg-surface-subtle p-3.5"
  >
    <div
      v-if="controller.state.value === 'idle'"
      class="flex flex-wrap items-center justify-between gap-3"
    >
      <div class="min-w-0 flex-1 space-y-0.5 text-xs">
        <p class="font-medium text-ink">{{ assetLabel }}</p>
        <p class="leading-relaxed text-ink-secondary">
          One-time local download (<span class="font-mono tabular-nums">{{ formattedSize }}</span>)
          — cached on your device for offline use.
        </p>
      </div>
      <UiButton :variant @click="handleDownload">
        {{ actionLabel }} <span class="sr-only">({{ formattedSize }})</span>
      </UiButton>
    </div>

    <div
      v-else-if="controller.state.value === 'downloading'"
      role="status"
      aria-live="polite"
      class="space-y-2"
    >
      <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span class="font-medium text-ink">
          Downloading {{ assetLabel }} (<span class="font-mono tabular-nums">{{
            formattedSize
          }}</span>)…
        </span>
        <div class="flex items-center gap-2">
          <span
            v-if="controller.progress.value !== null"
            class="font-mono tabular-nums text-ink-secondary"
          >
            {{ Math.round(controller.progress.value) }}%
          </span>
          <UiButton v-if="cancellable" variant="outline" @click="handleCancel"> Cancel </UiButton>
        </div>
      </div>
      <progress
        :value="controller.progress.value !== null ? controller.progress.value : undefined"
        max="100"
        class="h-1.5 w-full overflow-hidden rounded-full accent-accent"
      />
    </div>

    <div
      v-else-if="controller.state.value === 'offline-uncached'"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-3 text-xs"
    >
      <p class="min-w-0 flex-1 leading-relaxed text-ink-secondary">
        <strong class="font-medium text-ink">{{ assetLabel }}</strong>
        (<span class="font-mono tabular-nums">{{ formattedSize }}</span>) needs a one-time download
        while online, or download heavy tools in
        <RouterLink to="/about" class="ui-link text-ink underline underline-offset-4">
          About </RouterLink
        >.
      </p>
      <UiButton :variant @click="handleRetry">Retry</UiButton>
    </div>

    <div v-else role="alert" class="flex flex-wrap items-center justify-between gap-3 text-xs">
      <p class="min-w-0 flex-1 leading-relaxed text-danger">
        {{
          controller.errorMessage.value || `Could not download ${assetLabel}. Connect and retry.`
        }}
      </p>
      <UiButton :variant @click="handleRetry">Retry</UiButton>
    </div>
  </div>
</template>
