<script setup lang="ts">
import { ref, shallowRef, useId, type Component } from 'vue';
import { RouterLink } from 'vue-router';
import { TOOLS_NAME, TOOLS_REPO_URL, TOOLS_SPONSORS_URL } from '@tools/core';
import { usePwaState } from '../pwa.ts';

const DIAG_INPUT = {
  toolId: 'about',
  errorCode: 'MANUAL_REPORT',
} as const;
const { canInstall, promptInstall, offlineUi, loadOfflineUi } = usePwaState();
const idPrefix = useId();
const showDiagnostics = ref(false);
const DiagnosticsBannerComp = shallowRef<Component | null>(null);
const warmupAuto = ref<boolean | null>(null);
const loadFailed = ref(false);

async function toggleDiagnostics(): Promise<void> {
  if (showDiagnostics.value) {
    showDiagnostics.value = false;
    return;
  }
  try {
    DiagnosticsBannerComp.value ??= (await import('@tools/ui/diagnostics')).default;
    loadFailed.value = false;
    showDiagnostics.value = true;
  } catch {
    loadFailed.value = true;
  }
}

async function openWarmup(auto: boolean): Promise<void> {
  loadFailed.value = !(await loadOfflineUi());
  if (!loadFailed.value) warmupAuto.value = auto;
}
</script>

<template>
  <article class="mx-auto w-full max-w-xl py-2 sm:py-6">
    <header class="mb-6">
      <h1 class="text-2xl font-medium text-ink">About {{ TOOLS_NAME }}</h1>
      <p class="mt-2 text-sm leading-relaxed text-ink-secondary">
        Local-only browser tools with no accounts, no analytics, and no remote servers
      </p>
    </header>
    <div class="flex flex-col gap-4">
      <section
        :aria-labelledby="`${idPrefix}-privacy`"
        class="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
      >
        <h2 :id="`${idPrefix}-privacy`" class="text-sm font-medium text-ink">How it's private</h2>
        <p class="text-xs leading-relaxed text-ink-secondary">
          100% client-side with zero <code class="text-ink">localStorage</code>,
          <code class="text-ink">sessionStorage</code>, or <code class="text-ink">IndexedDB</code>
          writes, enforced by a zero-egress Content Security Policy.
        </p>
        <ol class="grid gap-2 sm:grid-cols-2">
          <li
            class="rounded-md border border-border bg-canvas p-3 text-xs leading-relaxed text-ink-secondary"
          >
            <strong class="block font-medium text-ink">1. DevTools Network tab</strong>
            Confirm zero requests leave this origin while using any tool.
          </li>
          <li
            class="rounded-md border border-border bg-canvas p-3 text-xs leading-relaxed text-ink-secondary"
          >
            <strong class="block font-medium text-ink">2. Airplane Mode</strong>
            After loading once, cached pages and tools continue running locally.
          </li>
        </ol>
        <div class="flex flex-col gap-2">
          <component
            :is="offlineUi.OfflineWarmupPanel"
            v-if="warmupAuto !== null && offlineUi"
            :auto-start="warmupAuto"
          />
          <div v-else class="flex flex-wrap items-center gap-3 text-xs">
            <button type="button" class="ui-btn-primary" @click="openWarmup(true)">
              Download all tools for offline use
            </button>
            <button type="button" class="ui-link cursor-pointer" @click="openWarmup(false)">
              Choose individual tools
            </button>
          </div>
          <p v-if="loadFailed" role="alert" class="text-xs text-ink-secondary">
            Connect online once to load this panel offline.
          </p>
          <p class="text-xs text-ink-muted">
            On Safari, add to Home Screen so cached tools stay available offline beyond 7 days.
          </p>
        </div>
      </section>

      <section
        :aria-labelledby="`${idPrefix}-oss`"
        class="flex flex-col gap-2 rounded-lg border border-border bg-surface p-4"
      >
        <div>
          <h2 :id="`${idPrefix}-oss`" class="text-sm font-medium text-ink">Open source</h2>
          <p class="mt-1 text-xs leading-relaxed text-ink-secondary">
            MIT License — inspect, audit, or self-host all of {{ TOOLS_NAME }}.
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          <a :href="TOOLS_REPO_URL" target="_blank" rel="noopener noreferrer" class="ui-link">
            View repository on GitHub ↗
          </a>
          <button type="button" class="ui-link cursor-pointer" @click="toggleDiagnostics">
            {{ showDiagnostics ? 'Hide diagnostics' : 'Diagnostics & bug report' }}
          </button>
          <a
            :href="`${TOOLS_REPO_URL}/blob/main/THIRD_PARTY_NOTICES.md`"
            target="_blank"
            rel="noopener noreferrer"
            class="ui-link"
          >
            Third-party notices ↗
          </a>
        </div>
        <component
          :is="DiagnosticsBannerComp"
          v-if="showDiagnostics && DiagnosticsBannerComp"
          :input="DIAG_INPUT"
          @dismiss="showDiagnostics = false"
        />
      </section>

      <section
        :aria-labelledby="`${idPrefix}-support`"
        class="flex flex-col gap-2 rounded-lg border border-border bg-surface p-4"
      >
        <div>
          <h2 :id="`${idPrefix}-support`" class="text-sm font-medium text-ink">Support</h2>
          <p class="mt-1 text-xs leading-relaxed text-ink-secondary">
            Free and ad-free forever. Optional sponsorship covers maintenance and hosting.
          </p>
        </div>
        <div class="flex flex-wrap items-center text-xs">
          <a :href="TOOLS_SPONSORS_URL" target="_blank" rel="noopener noreferrer" class="ui-link">
            Sponsor on GitHub ↗
          </a>
        </div>
      </section>

      <div
        v-if="canInstall"
        class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface p-4"
      >
        <div>
          <p class="text-sm font-medium text-ink">Install as an app</p>
          <p class="mt-1 text-xs leading-relaxed text-ink-secondary">
            Launch {{ TOOLS_NAME }} from your desktop or Home Screen.
          </p>
        </div>
        <button
          type="button"
          class="inline-flex min-h-11 shrink-0 items-center justify-center rounded-md border border-border-strong bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-subtle active:scale-[0.98] cursor-pointer md:min-h-8"
          @click="promptInstall"
        >
          Install {{ TOOLS_NAME }}
        </button>
      </div>
    </div>
    <p class="mt-6 text-center text-xs">
      <RouterLink to="/" class="ui-link">Browse all tools</RouterLink>
    </p>
  </article>
</template>
