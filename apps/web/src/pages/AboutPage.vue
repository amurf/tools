<script setup lang="ts">
import { ref, shallowRef, useId } from 'vue';
import { SUITE_NAME, SUITE_REPO_URL, SUITE_SPONSORS_URL } from '@suite/core';
import { usePwaState } from '../pwa.ts';

type DiagnosticsBannerType = (typeof import('@suite/ui/diagnostics'))['default'];
type WarmupPanelType = (typeof import('../components/OfflineWarmupPanel.vue'))['default'];

const { canInstall, promptInstall } = usePwaState();

const privacyHeadingId = useId();
const ossHeadingId = useId();
const supportHeadingId = useId();
const showDiagnostics = ref(false);
const DiagnosticsBannerComp = shallowRef<DiagnosticsBannerType | null>(null);
const WarmupPanelComp = shallowRef<WarmupPanelType | null>(null);
const panelLoadError = ref('');

async function loadLazy<T>(loader: () => Promise<{ default: T }>): Promise<T | null> {
  panelLoadError.value = '';
  try {
    return (await loader()).default;
  } catch {
    panelLoadError.value = 'Connect online once to load this panel offline.';
    return null;
  }
}

async function toggleDiagnostics(): Promise<void> {
  if (!showDiagnostics.value && !DiagnosticsBannerComp.value) {
    DiagnosticsBannerComp.value = await loadLazy(() => import('@suite/ui/diagnostics'));
    if (!DiagnosticsBannerComp.value) return;
  }
  showDiagnostics.value = !showDiagnostics.value;
}

async function startWarmup(): Promise<void> {
  if (!WarmupPanelComp.value) {
    WarmupPanelComp.value = await loadLazy(() => import('../components/OfflineWarmupPanel.vue'));
  }
}
</script>

<template>
  <article class="mx-auto w-full max-w-xl py-6 sm:py-10">
    <header class="mb-6">
      <h1 class="text-2xl font-medium tracking-tight text-ink">About {{ SUITE_NAME }}</h1>
      <p class="mt-2 text-sm leading-relaxed text-ink-secondary">
        Local-only browser tools with no accounts, no analytics, and no remote servers.
      </p>
    </header>

    <div class="space-y-3">
      <section
        :aria-labelledby="privacyHeadingId"
        class="space-y-3 rounded-lg border border-border bg-surface p-4"
      >
        <h2 :id="privacyHeadingId" class="text-sm font-medium text-ink">How it's private</h2>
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

        <div class="space-y-2 pt-1">
          <component :is="WarmupPanelComp" v-if="WarmupPanelComp" />
          <button v-else type="button" class="suite-btn-primary" @click="startWarmup">
            Download all tools for offline use
          </button>
          <p v-if="panelLoadError" role="alert" class="text-xs text-ink-secondary">
            {{ panelLoadError }}
          </p>
          <p class="text-xs text-ink-muted">
            On Safari, add to Home Screen so cached tools stay available offline beyond 7 days.
          </p>
        </div>
      </section>

      <div class="space-y-4 rounded-lg border border-border bg-surface p-4">
        <section :aria-labelledby="ossHeadingId" class="space-y-2">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 :id="ossHeadingId" class="text-sm font-medium text-ink">Open source</h2>
              <p class="text-xs text-ink-secondary">
                MIT License — inspect, audit, or self-host the entire Suite.
              </p>
            </div>
            <a :href="SUITE_REPO_URL" target="_blank" rel="noopener noreferrer" class="suite-link">
              View repository on GitHub ↗
            </a>
          </div>

          <button
            type="button"
            class="suite-link text-ink-secondary hover:text-ink cursor-pointer"
            @click="toggleDiagnostics"
          >
            {{ showDiagnostics ? 'Hide diagnostics' : 'Diagnostics & bug report' }}
          </button>

          <div v-if="showDiagnostics && DiagnosticsBannerComp">
            <component
              :is="DiagnosticsBannerComp"
              :input="{
                toolId: 'about',
                errorCode: 'MANUAL_REPORT',
                message: 'Manual diagnostics report from About.',
              }"
              @dismiss="showDiagnostics = false"
            />
          </div>
        </section>

        <section
          :aria-labelledby="supportHeadingId"
          class="flex flex-wrap items-center justify-between gap-2"
        >
          <div>
            <h2 :id="supportHeadingId" class="text-sm font-medium text-ink">Support</h2>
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
        <button type="button" class="suite-btn-primary text-sm" @click="promptInstall">
          Install {{ SUITE_NAME }}
        </button>
      </div>
    </div>
  </article>
</template>
