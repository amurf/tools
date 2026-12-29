<script lang="ts">
const DIAG_INPUT = {
  toolId: 'about',
  errorCode: 'MANUAL_REPORT',
  message: 'Manual diagnostics report from About.',
} as const;
</script>

<script setup lang="ts">
import { ref, shallowRef, useId, type Component } from 'vue';
import { SUITE_NAME, SUITE_REPO_URL, SUITE_SPONSORS_URL } from '@suite/core';
import { usePwaState } from '../pwa.ts';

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
    DiagnosticsBannerComp.value ??= (await import('@suite/ui/diagnostics')).default;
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
  <article class="mx-auto w-full max-w-xl py-6 sm:py-12">
    <header class="mb-6">
      <h1 class="text-2xl font-medium tracking-tight text-ink">About {{ SUITE_NAME }}</h1>
      <p class="mt-2 text-sm leading-relaxed text-ink-secondary">
        Local-only browser tools with no accounts, no analytics, and no remote servers.
      </p>
    </header>

    <div class="flex flex-col gap-3">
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
          <li class="rounded-md border border-border bg-canvas p-3 text-xs text-ink-secondary">
            <strong class="block font-medium text-ink">1. DevTools Network tab</strong>
            Confirm zero requests leave this origin while using any tool.
          </li>
          <li class="rounded-md border border-border bg-canvas p-3 text-xs text-ink-secondary">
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
          <div v-else class="flex flex-wrap items-center gap-3">
            <button type="button" class="suite-btn-primary" @click="openWarmup(true)">
              Download all tools for offline use
            </button>
            <button type="button" class="suite-link cursor-pointer" @click="openWarmup(false)">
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

      <div class="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
        <section :aria-labelledby="`${idPrefix}-oss`" class="flex flex-col gap-2">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 :id="`${idPrefix}-oss`" class="text-sm font-medium text-ink">Open source</h2>
              <p class="text-xs text-ink-secondary">
                MIT License — inspect, audit, or self-host all of {{ SUITE_NAME }}.
              </p>
            </div>
            <a :href="SUITE_REPO_URL" target="_blank" rel="noopener noreferrer" class="suite-link">
              View repository on GitHub ↗
            </a>
          </div>

          <div class="flex flex-wrap items-center gap-4">
            <button type="button" class="suite-link cursor-pointer" @click="toggleDiagnostics">
              {{ showDiagnostics ? 'Hide diagnostics' : 'Diagnostics & bug report' }}
            </button>
            <a
              :href="`${SUITE_REPO_URL}/blob/main/THIRD_PARTY_NOTICES.md`"
              target="_blank"
              rel="noopener noreferrer"
              class="suite-link"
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
          class="flex flex-wrap items-center justify-between gap-2"
        >
          <div>
            <h2 :id="`${idPrefix}-support`" class="text-sm font-medium text-ink">Support</h2>
            <p class="text-xs text-ink-secondary">
              Free and ad-free forever. Optional sponsorship covers maintenance and hosting.
            </p>
          </div>
          <a
            :href="SUITE_SPONSORS_URL"
            target="_blank"
            rel="noopener noreferrer"
            class="suite-link"
          >
            Sponsor on GitHub ↗
          </a>
        </section>
      </div>

      <div v-if="canInstall">
        <button type="button" class="suite-btn-primary" @click="promptInstall">
          Install {{ SUITE_NAME }}
        </button>
      </div>
    </div>
  </article>
</template>
