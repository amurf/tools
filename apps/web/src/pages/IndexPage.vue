<script setup lang="ts">
import { RouterLink } from 'vue-router';
import { SUITE_NAME, SUITE_TAGLINE, SUITE_TOOLS, type ToolId } from '@suite/core';

const TOOL_ICON_PATH: Record<ToolId, string> = {
  pdf: 'M4.5 2.5h5l3 3v8a1 1 0 01-1 1h-7a1 1 0 01-1-1v-10a1 1 0 011-1zM9.5 2.5v3h3',
  compress: 'M3 5.5h3.5V2M13 10.5H9.5V14M6.5 5.5L2.5 1.5M9.5 10.5l4 4',
  edit: 'M4.5 2v9.5H14M2 4.5h9.5V14',
  lock: 'M3.5 7h9v6.5h-9zM5.5 7V5a2.5 2.5 0 015 0v2',
};
</script>

<template>
  <section class="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center py-8 sm:py-12">
    <header class="mb-8">
      <h1 class="text-2xl font-medium tracking-tight text-ink">
        {{ SUITE_NAME }}
      </h1>
      <p class="mt-2 text-sm leading-relaxed text-ink-secondary">
        {{ SUITE_TAGLINE }}
      </p>
    </header>

    <nav aria-label="Tools">
      <ul class="grid gap-3 sm:grid-cols-2">
        <li v-for="tool in SUITE_TOOLS" :key="tool.id">
          <RouterLink
            :to="tool.route"
            class="suite-touch-target group flex h-full flex-col justify-between gap-4 rounded-lg border border-border bg-surface p-4 hover:border-border-strong"
          >
            <div class="flex items-center justify-between gap-2">
              <span
                class="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-surface-subtle text-ink-secondary group-hover:text-ink"
                aria-hidden="true"
              >
                <svg
                  class="h-4 w-4"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path :d="TOOL_ICON_PATH[tool.id]" />
                </svg>
              </span>
              <span class="font-mono text-xs text-ink-muted group-hover:text-ink">
                {{ tool.route }}
              </span>
            </div>

            <div class="min-w-0">
              <div class="text-sm font-medium text-ink">
                {{ tool.name }}
              </div>
              <p class="mt-1 text-xs leading-relaxed text-ink-secondary">
                {{ tool.summary }}
              </p>
            </div>
          </RouterLink>
        </li>
      </ul>
    </nav>
  </section>
</template>
