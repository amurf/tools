<script setup lang="ts">
import { RouterLink } from 'vue-router';
import { SUITE_NAME, SUITE_TAGLINE, SUITE_TOOLS } from '@suite/core';
</script>

<template>
  <section class="mx-auto w-full max-w-xl py-8 sm:py-12">
    <header class="mb-10">
      <h1 class="text-2xl font-medium tracking-tight text-ink">
        {{ SUITE_NAME }}
      </h1>
      <p class="mt-2 text-sm leading-relaxed text-ink-secondary">
        {{ SUITE_TAGLINE }}
      </p>
    </header>

    <nav aria-label="Tools">
      <ul class="divide-y divide-border border-y border-border">
        <li v-for="tool in SUITE_TOOLS" :key="tool.id">
          <RouterLink
            :to="tool.route"
            class="suite-touch-target group flex items-baseline justify-between gap-4 py-4 hover:bg-surface-subtle/60 -mx-3 px-3 rounded-md"
          >
            <div class="min-w-0">
              <div class="text-sm font-medium text-ink">
                {{ tool.name }}
              </div>
              <p class="mt-1 text-sm leading-relaxed text-ink-secondary">
                {{ tool.summary }}
              </p>
            </div>
            <span class="shrink-0 font-mono text-xs text-ink-muted group-hover:text-ink">
              {{ tool.route }}
            </span>
          </RouterLink>
        </li>
      </ul>
    </nav>
  </section>
</template>
