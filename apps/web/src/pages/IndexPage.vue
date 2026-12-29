<script lang="ts">
import type { ToolId, ToolMeta } from '@suite/core';

interface IndexSection {
  readonly key: string;
  readonly heading?: string;
  readonly tools: readonly ToolMeta[];
}

interface ToolIndexCopy {
  readonly summary: string;
  readonly label?: string;
}

const TOOL_COPY: Record<ToolId, ToolIndexCopy> = {
  pdf: {
    label: 'Organize & Redact',
    summary: 'Merge, reorder, split, strip metadata, and permanently rasterize-redact.',
  },
  'pdf-compress': {
    label: 'Compress',
    summary: 'Shrink losslessly or downsample images for portal caps.',
  },
  'pdf-to-image': {
    label: 'To Image',
    summary: 'Render pages to PNG, JPEG, or WebP with ZIP export.',
  },
  'pdf-to-md': {
    label: 'To Markdown',
    summary: 'Convert into structured Markdown with headings and tables.',
  },
  sign: {
    label: 'Sign & Stamp',
    summary: 'Draw, type, or stamp ink signatures and dates.',
  },
  fill: {
    label: 'Fill Forms',
    summary: 'Fill forms, type text, place marks, and sign.',
  },
  invoice: {
    label: 'Invoice & Receipt',
    summary: 'Build vector PDF invoices and receipts with JSON templates.',
  },
  resume: {
    label: 'Resume / CV',
    summary: 'Build ATS-clean PDF resumes with portable JSON files.',
  },
  ocr: {
    summary: 'Extract English text from images and scanned PDFs.',
  },
  compress: {
    label: 'Compress & Convert',
    summary: 'Batch compress, resize, convert formats, and strip EXIF.',
  },
  edit: {
    label: 'Edit & Redact',
    summary: 'Redact, annotate, crop, inspect, and losslessly strip photo metadata.',
  },
  passport: {
    label: 'Passport & ID Sheet',
    summary: 'Frame passport photos, hit KB limits, and tile 4×6 sheets.',
  },
  stitch: {
    label: 'Screenshot Stitcher',
    summary: 'Stitch screenshots, photo grids, or ID sheets.',
  },
  scan: {
    label: 'Document Scanner',
    summary: 'Dewarp document photos, clean shadows, and export PDFs.',
  },
  bg: {
    summary: 'Cut out portraits and objects to transparent PNG.',
  },
  gif: {
    label: 'To GIF & Frames',
    summary: 'Trim clips into GIFs or EXIF-free still frames.',
  },
  video: {
    label: 'Trim & Compress',
    summary: 'Trim, resize, mute, and compress MP4 clips.',
  },
  lock: {
    summary: 'Encrypt text into #fragment links or lock .enc files.',
  },
};

function matchesSearchTerm(searchText: string, term: string): boolean {
  return (
    searchText.includes(term) ||
    (term.length > 2 && term.endsWith('s') && searchText.includes(term.slice(0, -1)))
  );
}
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId } from 'vue';
import { RouterLink } from 'vue-router';
import {
  SUITE_NAME,
  SUITE_TAGLINE,
  groupToolsByCategory,
  isComposingEvent,
  isEditableTarget,
  isPrimaryModifier,
} from '@suite/core';
import { prefetchToolRoute } from '../routes.ts';

const idPrefix = useId();
const searchRef = ref<HTMLInputElement | null>(null);
const navRef = ref<HTMLElement | null>(null);
const query = ref<string>('');
const activeIndex = ref<number>(0);
const searchFocused = ref<boolean>(false);

const categoryGroups = groupToolsByCategory();
const allTools = categoryGroups.flatMap((group) => group.tools);
const defaultSections: readonly IndexSection[] = categoryGroups.map((group) => ({
  key: group.category.id,
  heading: group.category.label,
  tools: group.tools,
}));

const view = computed(() => {
  const trimmedQuery = query.value.trim();
  if (!trimmedQuery) {
    return { trimmedQuery, flat: allTools, sections: defaultSections };
  }

  const normalizedQuery = trimmedQuery.toLowerCase();
  const terms = normalizedQuery.split(/\s+/);
  const matchedTools: ToolMeta[] = [];

  for (const group of categoryGroups) {
    const categoryLabel = group.category.label.toLowerCase();
    for (const tool of group.tools) {
      const copy = TOOL_COPY[tool.id];
      const searchText =
        `${tool.route} ${tool.name} ${copy.label ?? ''} ${categoryLabel} ${copy.summary}`.toLowerCase();
      if (terms.every((term) => matchesSearchTerm(searchText, term))) {
        matchedTools.push(tool);
      }
    }
  }

  const exactRoute = normalizedQuery.startsWith('/') ? normalizedQuery : `/${normalizedQuery}`;
  matchedTools.sort((a, b) => Number(b.route === exactRoute) - Number(a.route === exactRoute));

  const sections: readonly IndexSection[] =
    matchedTools.length > 0 ? [{ key: 'search-results', tools: matchedTools }] : [];

  return { trimmedQuery, flat: matchedTools, sections };
});

function setQuery(next: string): void {
  query.value = next;
  activeIndex.value = 0;
}

function clearAndFocusSearch(): void {
  setQuery('');
  searchRef.value?.focus();
}

function onInput(event: Event): void {
  if (event.target instanceof HTMLInputElement) {
    setQuery(event.target.value);
  }
}

function activate(tool: ToolMeta): void {
  const idx = view.value.flat.indexOf(tool);
  if (idx >= 0) {
    activeIndex.value = idx;
  }
  prefetchToolRoute(tool.id);
}

function onKeydown(event: KeyboardEvent): void {
  if (isComposingEvent(event)) {
    return;
  }

  const input = searchRef.value;
  const key = event.key;
  const target = event.target;
  const focused = document.activeElement;
  const editable = isEditableTarget(target);
  const inOtherEditable = editable && target !== input;

  if (inOtherEditable) {
    return;
  }

  const isPrimarySearchShortcut =
    isPrimaryModifier(event) && !event.shiftKey && key.toLowerCase() === 'k';
  const isSlashShortcut =
    key === '/' && !editable && !event.metaKey && !event.ctrlKey && !event.altKey;

  if (isPrimarySearchShortcut || isSlashShortcut) {
    event.preventDefault();
    input?.focus();
    input?.select();
    return;
  }

  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) {
    return;
  }

  if (key === 'Escape') {
    if (query.value) {
      event.preventDefault();
      clearAndFocusSearch();
    } else if (focused === input) {
      input?.blur();
    }
    return;
  }

  const total = view.value.flat.length;
  const links = navRef.value?.getElementsByTagName('a');
  if (!total || !links) {
    return;
  }

  const step = key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : 0;
  if (step) {
    event.preventDefault();
    activeIndex.value = (activeIndex.value + step + total) % total;
    const nextLink = links[activeIndex.value];
    if (nextLink) {
      if (focused !== input) {
        nextLink.focus({ preventScroll: true });
      }
      nextLink.scrollIntoView({ block: 'nearest' });
    }
    return;
  }

  if (key === 'Enter' && (focused === input || !focused || focused === document.body)) {
    event.preventDefault();
    links[activeIndex.value]?.click();
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown));
</script>

<template>
  <section class="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 py-6 sm:py-12">
    <header>
      <h1 class="text-2xl font-medium tracking-tight text-ink">{{ SUITE_NAME }}</h1>
      <p class="mt-2 text-sm leading-relaxed text-ink-secondary">{{ SUITE_TAGLINE }}</p>
    </header>

    <div class="sticky top-0 z-10 bg-canvas py-2">
      <div
        class="flex min-h-11 items-center gap-2 rounded-lg border border-border-strong bg-surface pl-3 focus-within:border-ink md:min-h-8 md:pr-1.5"
      >
        <input
          :id="`${idPrefix}-search`"
          ref="searchRef"
          type="search"
          aria-label="Search tools"
          :value="query"
          placeholder="Search tools…"
          autocomplete="off"
          class="min-h-11 min-w-0 flex-1 text-sm text-ink focus-visible:outline-none md:min-h-8"
          @input="onInput"
          @focus="searchFocused = true"
          @blur="searchFocused = false"
        />
        <button
          v-if="query"
          type="button"
          aria-label="Clear search"
          class="suite-touch-target inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md text-sm text-ink-muted hover:text-ink md:min-h-7 md:min-w-7"
          @click="clearAndFocusSearch"
        >
          ×
        </button>
        <label
          v-else-if="!searchFocused"
          :for="`${idPrefix}-search`"
          aria-hidden="true"
          class="mr-3 hidden shrink-0 select-none text-xs text-ink-muted sm:inline md:mr-0"
        >
          Press
          <kbd
            class="rounded-md border border-border-strong bg-surface-subtle px-1.5 font-mono text-ink-secondary"
            >/</kbd
          >
        </label>
      </div>
    </div>

    <p
      v-if="view.trimmedQuery && !view.flat.length"
      class="rounded-lg border border-border bg-surface p-4 text-center text-sm text-ink-secondary"
    >
      No matching tools.
      <button type="button" class="suite-link cursor-pointer" @click="clearAndFocusSearch">
        Show all tools
      </button>
    </p>

    <nav v-else ref="navRef" aria-label="Tools" class="flex flex-col gap-4">
      <section
        v-for="section in view.sections"
        :key="section.key"
        :aria-labelledby="section.heading ? `${idPrefix}-${section.key}` : undefined"
        class="rounded-lg border border-border bg-surface"
      >
        <header
          v-if="section.heading"
          class="rounded-t-[7px] border-b border-border bg-surface-subtle p-3"
        >
          <h2 :id="`${idPrefix}-${section.key}`" class="text-xs font-medium text-ink-secondary">
            {{ section.heading }}
          </h2>
        </header>

        <ul class="divide-y divide-border">
          <li v-for="tool in section.tools" :key="tool.id" class="group">
            <RouterLink
              :to="tool.route"
              class="flex min-h-11 scroll-mt-24 items-center gap-3 px-3 py-1.5 hover:bg-surface-subtle focus-visible:relative group-last:rounded-b-[7px] md:min-h-8 md:py-0"
              :class="[
                tool === view.flat[activeIndex] ? 'bg-surface-subtle' : undefined,
                section.heading ? undefined : 'group-first:rounded-t-[7px]',
              ]"
              @pointerenter="activate(tool)"
              @pointerdown="activate(tool)"
              @focus="activate(tool)"
            >
              <div class="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-3">
                <span class="block truncate text-sm font-medium text-ink sm:shrink-0">
                  {{ section.heading ? (TOOL_COPY[tool.id].label ?? tool.name) : tool.name }}
                </span>
                <span class="block truncate text-xs text-ink-secondary">
                  {{ TOOL_COPY[tool.id].summary }}
                </span>
              </div>
              <span class="shrink-0 font-mono text-xs text-ink-muted">
                {{ tool.route }}
              </span>
              <span
                v-if="tool === view.flat[activeIndex]"
                aria-hidden="true"
                class="hidden shrink-0 font-mono text-xs text-ink-muted sm:inline"
              >
                ↵
              </span>
            </RouterLink>
          </li>
        </ul>
      </section>
    </nav>
  </section>
</template>
