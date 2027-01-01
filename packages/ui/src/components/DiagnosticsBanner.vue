<script setup lang="ts">
import '../styles/workbench.css';
import { computed, ref, useId } from 'vue';
import {
  buildDiagnosticsReport,
  buildGitHubIssueUrl,
  copyTextToClipboard,
  formatDiagnosticsMarkdown,
  type DiagnosticsInput,
} from '@tools/core';
import UiToast from './UiToast.vue';

const {
  input,
  heading = 'Scrubbed diagnostics',
  description = 'Only environment metadata from a fixed allowlist is included—no file names, contents, passphrases, or stack traces.',
  dismissible = true,
  variant = 'neutral',
} = defineProps<{
  input: DiagnosticsInput;
  heading?: string;
  description?: string;
  dismissible?: boolean;
  variant?: 'neutral' | 'error';
}>();

const emit = defineEmits<{
  dismiss: [];
}>();

const headingId = useId();
const copied = ref(false);
const toastMessage = ref('');

const report = computed(() => buildDiagnosticsReport(input));
const markdown = computed(() => formatDiagnosticsMarkdown(report.value));
const githubUrl = computed(() => buildGitHubIssueUrl(report.value));

async function copyDebugInfo(): Promise<void> {
  const ok = await copyTextToClipboard(markdown.value);
  if (ok) {
    copied.value = true;
    toastMessage.value = 'Scrubbed debug info copied';
  } else {
    toastMessage.value = 'Copy blocked by browser—select the block above to copy';
  }
}
</script>

<template>
  <div
    :aria-labelledby="headingId"
    :role="variant === 'error' ? 'alert' : 'region'"
    class="rounded-lg border bg-surface p-4 text-left"
    :class="variant === 'error' ? 'border-danger' : 'border-border'"
  >
    <div class="flex items-start justify-between gap-3">
      <div>
        <h3 :id="headingId" class="text-sm font-medium text-ink">
          {{ heading }}
        </h3>
        <p class="mt-1 text-xs leading-relaxed text-ink-secondary">
          {{ description }}
        </p>
      </div>
      <button
        v-if="dismissible"
        type="button"
        class="ui-touch-target inline-flex items-center justify-center rounded-md px-2 text-xs text-ink-muted hover:text-ink cursor-pointer"
        aria-label="Close diagnostics"
        @click="emit('dismiss')"
      >
        Close
      </button>
    </div>

    <pre
      class="mt-3 overflow-x-auto rounded-md border border-border bg-surface-subtle p-3 font-mono text-xs leading-relaxed text-ink"
    ><code>{{ markdown }}</code></pre>

    <div class="mt-3 flex flex-wrap items-center gap-2">
      <button
        type="button"
        class="ui-touch-target inline-flex items-center justify-center gap-2 rounded-md border border-transparent bg-accent px-4 text-xs font-medium text-accent-ink hover:bg-accent-hover active:scale-[0.98] cursor-pointer md:min-h-8"
        @click="copyDebugInfo"
      >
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
        <span>{{ copied ? 'Copied' : 'Copy debug info' }}</span>
      </button>
      <a
        :href="githubUrl"
        target="_blank"
        rel="noopener noreferrer"
        class="ui-touch-target inline-flex items-center justify-center rounded-md border border-border-strong bg-surface px-4 text-xs font-medium text-ink hover:bg-surface-subtle active:scale-[0.98] md:min-h-8"
      >
        Report on GitHub ↗
      </a>
    </div>

    <UiToast :message="toastMessage" tone="success" @dismiss="toastMessage = ''" />
  </div>
</template>
