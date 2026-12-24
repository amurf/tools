<script setup lang="ts">
import { useId } from 'vue';
import { RouterLink } from 'vue-router';
import { SUITE_NAME, SUITE_TAGLINE, groupToolsByCategory, type ToolId } from '@suite/core';

interface ToolIndexCopy {
  readonly summary: string;
  readonly iconPath: string;
}

const TOOL_INDEX_COPY: Record<ToolId, ToolIndexCopy> = {
  pdf: {
    summary:
      'Merge, reorder, rotate, split, strip metadata, and permanently rasterize-redact PDFs.',
    iconPath: 'M4.5 2.5h5l3 3v8a1 1 0 01-1 1h-7a1 1 0 01-1-1v-10a1 1 0 011-1zM9.5 2.5v3h3',
  },
  'pdf-compress': {
    summary: 'Shrink PDFs losslessly or downsample images for portal limits.',
    iconPath: 'M4 2.5h5.5l2.5 2.5v8.5H4zM6.5 7.5L8 9l1.5-1.5M8 5.5V9M6.5 11.5h3',
  },
  'pdf-to-image': {
    summary:
      'Render PDF pages to high-DPI PNG, JPEG, or WebP images locally with batch ZIP export.',
    iconPath:
      'M2.5 3.5h11a1 1 0 011 1v7a1 1 0 01-1 1h-11a1 1 0 01-1-1v-7a1 1 0 011-1zM4.5 10.5l2.5-2.5 2 2 2.5-3 2 3.5',
  },
  'pdf-to-md': {
    summary:
      'Convert PDFs into clean, structured Markdown locally with headings, lists, and GFM tables.',
    iconPath: 'M2.5 4h11v8h-11zM4.5 10V6l2 2 2-2v4M11 6v4m-1.5-1.5L11 10l1.5-1.5',
  },
  sign: {
    summary:
      'Draw, type, or upload ink signatures and date stamps onto PDFs with optional flattening.',
    iconPath: 'M3 13.5h10M3.5 10.5l6.8-6.8a1.4 1.4 0 012 2L5.5 12.5 3 13l.5-2.5z',
  },
  fill: {
    summary: 'Fill PDF form fields, type text, place marks, and sign offline.',
    iconPath: 'M3.5 2.5h9v11h-9zM5.5 5.5h5M5.5 8h5M5.5 10.5h3',
  },
  invoice: {
    summary: 'Build vector PDF invoices, receipts, and estimates with portable JSON templates.',
    iconPath: 'M4 2h8v12l-2-1.5L8 14l-2-1.5L4 14V2zM6.5 5.5h3M6.5 8.5h3',
  },
  resume: {
    summary: 'Build ATS-clean selectable-text PDF resumes with portable .resume.json files.',
    iconPath: 'M4 2.5h8v11H4zM6 5.5h4M6 8h4M6 10.5h2.5',
  },
  compress: {
    summary:
      'Batch optimize, resize, convert between JPEG, PNG, and WebP, and strip EXIF metadata.',
    iconPath: 'M3 5.5h3.5V2M13 10.5H9.5V14M6.5 5.5L2.5 1.5M9.5 10.5l4 4',
  },
  edit: {
    summary: 'Redact, annotate, crop, inspect EXIF metadata, and losslessly strip photo metadata.',
    iconPath: 'M4.5 2v9.5H14M2 4.5h9.5V14',
  },
  passport: {
    summary: 'Frame biometric passport photos, hit KB limits, and tile 4×6 print sheets.',
    iconPath:
      'M3 2.5h10v11H3zM8 7.5a1.8 1.8 0 100-3.6 1.8 1.8 0 000 3.6zM5.2 11.5a2.8 2.8 0 015.6 0',
  },
  stitch: {
    summary: 'Stitch screenshots, build photo grids, or print ID front/back sheets.',
    iconPath: 'M3 2.5h10v4.5H3zM3 9h10v4.5H3z',
  },
  scan: {
    summary: 'Dewarp document photos, clean scan shadows, and export multi-page PDFs.',
    iconPath: 'M3 5.5V3h2.5M10.5 3H13v2.5M13 10.5V13h-2.5M5.5 13H3v-2.5M4.5 8h7',
  },
  gif: {
    summary: 'Trim local videos into palette-optimized GIFs or grab EXIF-free still frames.',
    iconPath: 'M2.5 3.5h11v9h-11zM5 3.5v9M11 3.5v9M7 6.5l3 1.5-3 1.5z',
  },
  lock: {
    summary:
      'Encrypt text into zero-server #fragment links or lock any file into an encrypted .enc archive.',
    iconPath: 'M3.5 7h9v6.5h-9zM5.5 7V5a2.5 2.5 0 015 0v2',
  },
};

const categoryGroups = groupToolsByCategory();
const headingIdPrefix = useId();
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
          <li v-for="tool in group.tools" :key="tool.id">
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
                    <path :d="TOOL_INDEX_COPY[tool.id].iconPath" />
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
                  {{ TOOL_INDEX_COPY[tool.id].summary }}
                </p>
              </div>
            </RouterLink>
          </li>
        </ul>
      </section>
    </nav>
  </section>
</template>
