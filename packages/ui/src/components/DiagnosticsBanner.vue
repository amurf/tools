<script setup lang="ts">
import '../styles/workbench.css';
import { computed, ref, useId } from 'vue';
import {
  buildDiagnosticsReport,
  buildGitHubIssueUrl,
  formatDiagnosticsMarkdown,
  type DiagnosticsInput,
} from '@suite/core';
import SuiteToast from './SuiteToast.vue';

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
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(markdown.value);
    } else if (typeof document !== 'undefined') {
      const textarea = document.createElement('textarea');
      textarea.value = markdown.value;
      textarea.setAttribute('readonly', '');
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    copied.value = true;
    toastMessage.value = 'Scrubbed debug info copied.';
  } catch {
    toastMessage.value = 'Copy blocked by browser—select the block above to copy.';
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
        class="suite-touch-target inline-flex items-center justify-center rounded-md px-2 text-xs text-ink-muted hover:text-ink cursor-pointer"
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
        class="suite-touch-target inline-flex items-center justify-center rounded-md border border-border-strong bg-accent px-3.5 text-xs font-medium text-accent-ink hover:bg-accent-hover cursor-pointer"
        @click="copyDebugInfo"
      >
        {{ copied ? 'Copied ✓' : 'Copy debug info' }}
      </button>
      <a
        :href="githubUrl"
        target="_blank"
        rel="noopener noreferrer"
        class="suite-touch-target inline-flex items-center justify-center rounded-md border border-border-strong bg-surface px-3.5 text-xs font-medium text-ink hover:bg-surface-subtle"
      >
        Report on GitHub ↗
      </a>
    </div>

    <SuiteToast :message="toastMessage" tone="success" @dismiss="toastMessage = ''" />
  </div>
</template>
