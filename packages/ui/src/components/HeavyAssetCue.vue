<script setup lang="ts">
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { formatByteSize, type HeavyAssetLoadState } from '@suite/core';
import SuiteButton from './SuiteButton.vue';

const {
  assetLabel,
  totalBytes,
  state = 'idle',
  progress = null,
  cancellable = true,
  actionLabel = 'Download model',
  errorMessage = '',
  variant = 'primary',
} = defineProps<{
  assetLabel: string;
  totalBytes: number;
  state?: HeavyAssetLoadState;
  progress?: number | null;
  cancellable?: boolean;
  actionLabel?: string;
  errorMessage?: string;
  variant?: 'primary' | 'outline';
}>();

const emit = defineEmits<{
  download: [];
  cancel: [];
  retry: [];
}>();

const formattedSize = computed(() => formatByteSize(totalBytes));
</script>

<template>
  <div v-if="state !== 'ready'" class="rounded-md border border-border bg-surface-subtle p-3.5">
    <div v-if="state === 'idle'" class="flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0 flex-1 space-y-0.5 text-xs">
        <p class="font-medium text-ink">{{ assetLabel }}</p>
        <p class="leading-relaxed text-ink-secondary">
          One-time local download (<span class="font-mono tabular-nums">{{ formattedSize }}</span>)
          — cached on your device for offline use.
        </p>
      </div>
      <SuiteButton :variant @click="emit('download')">
        {{ actionLabel }} <span class="sr-only">({{ formattedSize }})</span>
      </SuiteButton>
    </div>

    <div v-else-if="state === 'downloading'" role="status" aria-live="polite" class="space-y-2">
      <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span class="font-medium text-ink">
          Downloading {{ assetLabel }} (<span class="font-mono tabular-nums">{{
            formattedSize
          }}</span>)…
        </span>
        <div class="flex items-center gap-2">
          <span v-if="progress !== null" class="font-mono tabular-nums text-ink-secondary">
            {{ Math.round(progress) }}%
          </span>
          <SuiteButton v-if="cancellable" variant="outline" @click="emit('cancel')">
            Cancel
          </SuiteButton>
        </div>
      </div>
      <progress
        :value="progress !== null ? progress : undefined"
        max="100"
        class="h-1.5 w-full overflow-hidden rounded-full accent-accent"
      />
    </div>

    <div
      v-else-if="state === 'offline-uncached'"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-3 text-xs"
    >
      <p class="min-w-0 flex-1 leading-relaxed text-ink-secondary">
        <strong class="font-medium text-ink">{{ assetLabel }}</strong>
        (<span class="font-mono tabular-nums">{{ formattedSize }}</span>) needs a one-time download
        while online, or download heavy tools in
        <RouterLink to="/about" class="suite-link text-ink underline underline-offset-4">
          About </RouterLink
        >.
      </p>
      <SuiteButton :variant @click="emit('retry')">Retry</SuiteButton>
    </div>

    <div v-else role="alert" class="flex flex-wrap items-center justify-between gap-3 text-xs">
      <p class="min-w-0 flex-1 leading-relaxed text-danger">
        {{ errorMessage || `Could not download ${assetLabel}. Connect and retry.` }}
      </p>
      <SuiteButton :variant @click="emit('retry')">Retry</SuiteButton>
    </div>
  </div>
</template>
