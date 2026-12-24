<script setup lang="ts">
import { ref, shallowRef } from 'vue';
import { SUITE_NAME, SUITE_REPO_URL, SUITE_SPONSORS_URL } from '@suite/core';
import { usePwaState } from '../pwa.ts';

type DiagnosticsBannerType = (typeof import('@suite/ui/diagnostics'))['default'];
type WarmupPanelType = (typeof import('../components/OfflineWarmupPanel.vue'))['default'];

const { canInstall, promptInstall } = usePwaState();

const showDiagnostics = ref(false);
const DiagnosticsBannerComp = shallowRef<DiagnosticsBannerType | null>(null);
const WarmupPanelComp = shallowRef<WarmupPanelType | null>(null);
const panelLoadError = ref('');

async function loadLazy<T>(
  loader: () => Promise<{ default: T }>,
  errorMsg: string,
): Promise<T | null> {
  panelLoadError.value = '';
  try {
    return (await loader()).default;
  } catch {
    panelLoadError.value = errorMsg;
    return null;
  }
}

async function toggleDiagnostics(): Promise<void> {
  if (!showDiagnostics.value && !DiagnosticsBannerComp.value) {
    DiagnosticsBannerComp.value = await loadLazy(
      () => import('@suite/ui/diagnostics'),
      'Could not load diagnostics while offline.',
    );
    if (!DiagnosticsBannerComp.value) return;
  }
  showDiagnostics.value = !showDiagnostics.value;
}

async function startWarmup(): Promise<void> {
  if (!WarmupPanelComp.value) {
    WarmupPanelComp.value = await loadLazy(
      () => import('../components/OfflineWarmupPanel.vue'),
      'Connect online once to download all tools for offline use.',
    );
  }
}
</script>

<template>
  <article class="mx-auto w-full max-w-xl py-6 sm:py-10">
    <header class="mb-10">
      <h1 class="text-2xl font-medium tracking-tight text-ink">About {{ SUITE_NAME }}</h1>
      <p class="mt-2 text-sm leading-relaxed text-ink-secondary">
        A minimalist set of local-only browser tools. Everything runs on your device with no
        accounts, no analytics, and no remote servers.
      </p>
    </header>

    <div class="space-y-8">
      <section aria-labelledby="about-privacy" class="border-t border-border pt-6">
        <h2 id="about-privacy" class="text-base font-medium text-ink">How it's private</h2>
        <p class="mt-2 text-sm leading-relaxed text-ink-secondary">
          Every tool executes 100% client-side in your browser and writes zero data to
          <code class="text-xs text-ink">localStorage</code>,
          <code class="text-xs text-ink">sessionStorage</code>, or
          <code class="text-xs text-ink">IndexedDB</code>. A strict zero-egress Content Security
          Policy blocks external network calls by default.
        </p>
        <ol class="mt-4 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-ink-secondary">
          <li>
            Open your browser's
            <strong class="font-medium text-ink">DevTools Network tab</strong> while using any tool
            and confirm zero requests leave this origin.
          </li>
          <li>
            Turn on <strong class="font-medium text-ink">Airplane Mode</strong> (or set DevTools to
            Offline) after loading once—cached pages and tools continue to run locally.
          </li>
        </ol>

        <div class="mt-5 space-y-2">
          <component :is="WarmupPanelComp" v-if="WarmupPanelComp" />
          <button
            v-else
            type="button"
            class="suite-touch-target inline-flex items-center justify-center rounded-md border border-border-strong bg-accent px-4 text-xs font-medium text-accent-ink hover:bg-accent-hover cursor-pointer"
            @click="startWarmup"
          >
            Download all tools for offline use
          </button>
          <p v-if="panelLoadError" role="alert" class="text-xs text-ink-secondary">
            {{ panelLoadError }}
          </p>
          <p class="text-xs leading-relaxed text-ink-muted">
            On Safari, add to Home Screen so cached tools stay available offline beyond 7 days.
          </p>
        </div>
      </section>

      <section aria-labelledby="about-oss" class="border-t border-border pt-6">
        <h2 id="about-oss" class="text-base font-medium text-ink">Open source</h2>
        <p class="mt-2 text-sm leading-relaxed text-ink-secondary">
          The source code is published under the
          <strong class="font-medium text-ink">MIT License</strong> so you can inspect, audit, or
          self-host the entire Suite.
        </p>
        <div class="mt-3 flex flex-wrap items-center gap-4">
          <a :href="SUITE_REPO_URL" target="_blank" rel="noopener noreferrer" class="suite-link">
            View repository on GitHub ↗
          </a>
          <button
            type="button"
            class="suite-link text-ink-secondary hover:text-ink cursor-pointer"
            @click="toggleDiagnostics"
          >
            {{ showDiagnostics ? 'Hide diagnostics' : 'Diagnostics & bug report' }}
          </button>
        </div>
        <div v-if="showDiagnostics && DiagnosticsBannerComp" class="mt-4">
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

      <section aria-labelledby="about-support" class="border-t border-border pt-6">
        <h2 id="about-support" class="text-base font-medium text-ink">Support</h2>
        <p class="mt-2 text-sm leading-relaxed text-ink-secondary">
          Free and ad-free forever. If these tools save you time, optional sponsorship helps cover
          maintenance and hosting.
        </p>
        <div class="mt-3">
          <a
            :href="SUITE_SPONSORS_URL"
            target="_blank"
            rel="noopener noreferrer"
            class="suite-link"
          >
            Sponsor on GitHub ↗
          </a>
        </div>
      </section>

      <div v-if="canInstall" class="border-t border-border pt-6">
        <button
          type="button"
          class="suite-touch-target inline-flex items-center justify-center rounded-md border border-border-strong bg-accent px-4 text-sm font-medium text-accent-ink hover:bg-accent-hover cursor-pointer"
          @click="promptInstall"
        >
          Install {{ SUITE_NAME }}
        </button>
      </div>
    </div>
  </article>
</template>
