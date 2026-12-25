<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { copyTextToClipboard } from '@suite/core';
import SuiteButton from './SuiteButton.vue';

const {
  copyText = '',
  copyLabel = 'Copy',
  downloadUrl = '',
  downloadName = '',
  downloadLabel = 'Download',
  shareFile = null,
  clearLabel = 'Clear',
  showClear = true,
  disabled = false,
} = defineProps<{
  copyText?: string;
  copyLabel?: string;
  downloadUrl?: string;
  downloadName?: string;
  downloadLabel?: string;
  shareFile?: File | null;
  clearLabel?: string;
  showClear?: boolean;
  disabled?: boolean;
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

const canShareFile = computed(() => {
  if (!shareFile || typeof navigator === 'undefined') {
    return false;
  }
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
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
  const ok = await copyTextToClipboard(copyText);
  if (ok) {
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
    // User dismissed native share sheet; do nothing.
  }
}

onBeforeUnmount(() => {
  if (resetTimer !== null) clearTimeout(resetTimer);
});
</script>

<template>
  <div class="flex flex-wrap items-center gap-2">
    <SuiteButton v-if="copyText" variant="primary" :disabled shortcut="⌘C" @click="handleCopy">
      <span :class="copied ? 'text-success' : ''">
        {{ copied ? 'Copied ✓' : copyLabel }}
      </span>
    </SuiteButton>

    <a
      v-if="downloadUrl && downloadName"
      :href="downloadUrl"
      :download="downloadName"
      :aria-disabled="disabled ? 'true' : undefined"
      :tabindex="disabled ? -1 : undefined"
      class="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md border border-transparent bg-accent px-3.5 py-1.5 text-xs font-medium text-accent-ink md:min-h-8"
      :class="disabled ? 'cursor-not-allowed opacity-50' : 'hover:bg-accent-hover'"
      @click="disabled ? $event.preventDefault() : emit('downloaded')"
    >
      {{ downloadLabel }}
    </a>

    <SuiteButton v-if="canShareFile" variant="outline" :disabled @click="handleShare">
      Share
    </SuiteButton>

    <slot />

    <SuiteButton v-if="showClear" variant="ghost" :disabled class="ml-auto" @click="emit('clear')">
      {{ clearLabel }}
    </SuiteButton>
  </div>
</template>
