<script lang="ts">
import type { ToolId } from '@suite/core';

type ToolIndexCopy = readonly [summary: string, iconPath: string];

const TOOL_INDEX_COPY: Record<ToolId, ToolIndexCopy> = {
  pdf: [
    'Merge, reorder, split, strip metadata, and permanently rasterize-redact PDFs.',
    'M4.5 2.5h5l3 3v8a1 1 0 01-1 1h-7a1 1 0 01-1-1v-10a1 1 0 011-1zM9.5 2.5v3h3',
  ],
  'pdf-compress': [
    'Shrink PDFs losslessly or downsample images for portal caps.',
    'M4 3h5l3 3v8H4zM6 8l2 2 2-2M8 6v4',
  ],
  'pdf-to-image': [
    'Render PDF pages to PNG, JPEG, or WebP with ZIP export.',
    'M3 4h10v8H3zM5 10l2-2 2 2 2-3 2 3',
  ],
  'pdf-to-md': [
    'Convert PDFs into structured Markdown with headings and tables.',
    'M3 4h10v8H3zM5 10V6l2 2 2-2v4M11 6v4',
  ],
  sign: [
    'Draw, type, or stamp ink signatures and dates onto PDFs.',
    'M3 13h10M4 10l6-6 2 2-6 6H4z',
  ],
  fill: ['Fill PDF forms, type text, place marks, and sign.', 'M4 3h8v10H4zM6 6h4M6 8h4M6 10h2'],
  invoice: [
    'Build vector PDF invoices and receipts with JSON templates.',
    'M4 2h8v12l-2-1-2 1-2-1-2 1zM6 6h4M6 9h4',
  ],
  resume: [
    'Build ATS-clean PDF resumes with portable JSON files.',
    'M4 3h8v10H4zM6 6h4M6 8h4M6 10h3',
  ],
  ocr: [
    'Extract English text from images and scanned PDFs.',
    'M3 5V3h2M11 3h2v2M13 11v2h-2M5 13H3v-2M6 7h4M6 9h3',
  ],
  compress: [
    'Batch compress, resize, convert images, and strip EXIF.',
    'M3 6h3V3M13 10h-3v3M6 6L2 2M10 10l4 4',
  ],
  edit: [
    'Redact, annotate, crop, inspect, and losslessly strip photo metadata.',
    'M5 2v9h9M2 5h9v9',
  ],
  passport: [
    'Frame passport photos, hit KB limits, and tile 4×6 sheets.',
    'M3 3h10v10H3zM8 7a1 1 0 100-2 1 1 0 000 2zM6 11a2 2 0 014 0',
  ],
  stitch: ['Stitch screenshots, photo grids, or ID sheets.', 'M3 3h10v4H3zM3 9h10v4H3z'],
  scan: [
    'Dewarp document photos, clean shadows, and export PDFs.',
    'M3 6V3h3M10 3h3v3M13 10v3h-3M6 13H3v-3',
  ],
  bg: ['Cut out portraits and objects to transparent PNG.', 'M3 3h6v6H3zM7 7h6v6H7z'],
  gif: [
    'Trim videos into GIFs or EXIF-free still frames.',
    'M3 4h10v8H3zM5 4v8M11 4v8M7 7l3 1-3 1z',
  ],
  video: ['Trim, resize, mute, and compress MP4 videos.', 'M3 4h10v8H3zM7 6l3 2-3 2z'],
  lock: [
    'Encrypt text into #fragment links or lock .enc files.',
    'M4 7h8v6H4zM6 7V5a2 2 0 014 0v2',
  ],
};
</script>

<script setup lang="ts">
import { useId } from 'vue';
import { RouterLink } from 'vue-router';
import { SUITE_NAME, SUITE_TAGLINE, groupToolsByCategory } from '@suite/core';
import { usePwaState } from '../pwa.ts';

const categoryGroups = groupToolsByCategory();
const headingIdPrefix = useId();
const { offlineUi } = usePwaState();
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

    <nav aria-label="Tools" class="space-y-6">
      <section
        v-for="group in categoryGroups"
        :key="group.category.id"
        :aria-labelledby="`${headingIdPrefix}-${group.category.id}`"
      >
        <h2
          :id="`${headingIdPrefix}-${group.category.id}`"
          class="mb-3 border-b border-border pb-2 text-xs font-medium text-ink-muted"
        >
          {{ group.category.label }}
        </h2>

        <ul class="grid gap-3 sm:grid-cols-2">
          <li
            v-for="tool in group.tools"
            :key="tool.id"
            class="group flex flex-col rounded-lg border border-border bg-surface hover:border-border-strong"
          >
            <RouterLink
              :to="tool.route"
              class="suite-touch-target flex flex-1 flex-col justify-between gap-4 rounded-lg p-4"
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
                    <path :d="TOOL_INDEX_COPY[tool.id][1]" />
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
                  {{ TOOL_INDEX_COPY[tool.id][0] }}
                </p>
              </div>
            </RouterLink>

            <component :is="offlineUi.IndexCardOfflineAction" v-if="offlineUi" :tool />
          </li>
        </ul>
      </section>
    </nav>
  </section>
</template>
