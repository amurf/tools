<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { copyTextToClipboard, sanitizeDownloadFilename } from '@tools/core';
import UiButton from './UiButton.vue';

const {
  copyText = '',
  copyLabel = 'Copy',
  downloadUrl = '',
  downloadName = '',
  downloadLabel = 'Download',
  downloadVariant = 'primary',
  shareFile = null,
  clearLabel = 'Clear',
  showClear = true,
  disabled = false,
  framed = true,
} = defineProps<{
  copyText?: string;
  copyLabel?: string;
  downloadUrl?: string;
  downloadName?: string;
  downloadLabel?: string;
  downloadVariant?: 'primary' | 'outline';
  shareFile?: File | null;
  clearLabel?: string;
  showClear?: boolean;
  disabled?: boolean;
  framed?: boolean;
}>();

const emit = defineEmits<{
  copied: [];
  copyError: [];
  downloaded: [];
  shared: [];
  clear: [];
}>();

const copied = ref(false);
let resetTimer: ReturnType<typeof setTimeout> | null = null;
const safeDownloadName = computed(() =>
  downloadName ? sanitizeDownloadFilename(downloadName) : '',
);

const canShareFile = computed(() => {
  if (
    !shareFile ||
    typeof navigator === 'undefined' ||
    typeof navigator.share !== 'function' ||
    typeof navigator.canShare !== 'function'
  ) {
    return false;
  }
  try {
    return navigator.canShare({ files: [shareFile] });
  } catch {
    return false;
  }
});

async function handleCopy(): Promise<void> {
  if (!copyText) return;
  if (await copyTextToClipboard(copyText)) {
    copied.value = true;
    emit('copied');
    if (resetTimer !== null) clearTimeout(resetTimer);
    resetTimer = setTimeout(() => {
      copied.value = false;
    }, 1800);
  } else {
    emit('copyError');
  }
}

async function handleShare(): Promise<void> {
  if (!shareFile || !canShareFile.value) return;
  try {
    await navigator.share({ files: [shareFile] });
    emit('shared');
  } catch {
    // User dismissed native share sheet.
  }
}

onBeforeUnmount(() => {
  if (resetTimer !== null) clearTimeout(resetTimer);
});
</script>

<template>
  <div
    class="flex flex-wrap items-center gap-2"
    :class="
      framed
        ? 'sticky bottom-0 z-20 -mx-5 border-t border-border-strong bg-surface px-5 py-3 md:static md:mx-0 md:rounded-lg md:border md:border-border md:p-2'
        : ''
    "
  >
    <UiButton v-if="copyText" variant="primary" :disabled shortcut="⌘C" @click="handleCopy">
      <svg
        v-if="copied"
        class="h-4 w-4 text-success"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M3.5 8.5l3 3 6-7" />
      </svg>
      <span :class="copied ? 'text-success' : ''">{{ copied ? 'Copied' : copyLabel }}</span>
    </UiButton>

    <a
      v-if="downloadUrl && safeDownloadName && downloadVariant === 'primary'"
      :href="downloadUrl"
      :download="safeDownloadName"
      :aria-disabled="disabled ? 'true' : undefined"
      :tabindex="disabled ? -1 : undefined"
      class="inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-transparent bg-accent px-4 py-1 text-xs font-medium text-accent-ink md:min-h-8"
      :class="
        disabled ? 'cursor-not-allowed opacity-50' : 'hover:bg-accent-hover active:scale-[0.98]'
      "
      @click="disabled ? $event.preventDefault() : emit('downloaded')"
    >
      {{ downloadLabel }}
    </a>

    <slot />

    <a
      v-if="downloadUrl && safeDownloadName && downloadVariant === 'outline'"
      :href="downloadUrl"
      :download="safeDownloadName"
      :aria-disabled="disabled ? 'true' : undefined"
      :tabindex="disabled ? -1 : undefined"
      class="inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-border bg-surface px-4 py-1 text-xs font-medium text-ink md:min-h-8"
      :class="
        disabled
          ? 'cursor-not-allowed opacity-50'
          : 'hover:border-border-strong hover:bg-surface-subtle active:scale-[0.98]'
      "
      @click="disabled ? $event.preventDefault() : emit('downloaded')"
    >
      {{ downloadLabel }}
    </a>

    <UiButton v-if="canShareFile" variant="outline" :disabled @click="handleShare">Share</UiButton>
    <UiButton v-if="showClear" variant="ghost" :disabled class="ml-auto" @click="emit('clear')">
      {{ clearLabel }}
    </UiButton>
  </div>
</template>
