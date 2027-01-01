<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId } from 'vue';
import { RouterLink } from 'vue-router';
import {
  TOOLS_NAME,
  TOOLS_TAGLINE,
  groupToolsByCategory,
  isComposingEvent,
  isEditableTarget,
  isPrimaryModifier,
  type ToolMeta,
} from '@tools/core';
import { TOOL_COPY } from '../index-copy.ts';
import { prefetchToolRoute } from '../routes.ts';

type IndexSection = Readonly<{ key: string; heading?: string; tools: readonly ToolMeta[] }>;

const idPrefix = useId();
const searchRef = ref<HTMLInputElement | null>(null);
const navRef = ref<HTMLElement | null>(null);
const query = ref('');
const activeIndex = ref(0);
const searchFocused = ref(false);
const primaryModifierHeld = ref(false);

const defaultSections = groupToolsByCategory().map(({ category, tools }) => ({
  key: category.id,
  heading: category.label,
  tools,
}));
const allTools = defaultSections.flatMap((s) => s.tools);

const view = computed<{
  readonly flat: readonly ToolMeta[];
  readonly sections: readonly IndexSection[];
}>(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return { flat: allTools, sections: defaultSections };
  const terms = q.split(/\s+/);
  const matched = defaultSections.flatMap((sec) => {
    const cat = sec.heading.toLowerCase();
    return sec.tools.filter((tool) => {
      const c = TOOL_COPY[tool.id];
      const text = `${tool.route} ${tool.name} ${c.label ?? ''} ${cat} ${c.summary}`.toLowerCase();
      return terms.every(
        (t) =>
          text.includes(t) || (t.length > 2 && t.endsWith('s') && text.includes(t.slice(0, -1))),
      );
    });
  });
  const exact = q.startsWith('/') ? q : `/${q}`;
  matched.sort((a, b) => Number(b.route === exact) - Number(a.route === exact));
  return { flat: matched, sections: [{ key: 'search-results', tools: matched }] };
});

const setQuery = (next: string): void => {
  query.value = next;
  activeIndex.value = 0;
};
const clearAndFocusSearch = (): void => {
  setQuery('');
  searchRef.value?.focus();
};
const activate = (tool: ToolMeta): void => {
  const idx = view.value.flat.indexOf(tool);
  if (idx >= 0) activeIndex.value = idx;
  prefetchToolRoute(tool.id);
};
const clearModifierHint = (): void => {
  primaryModifierHeld.value = false;
};

function onKeydown(e: KeyboardEvent): void {
  const input = searchRef.value;
  const editable = isEditableTarget(e.target);
  if (isComposingEvent(e) || (editable && e.target !== input)) {
    primaryModifierHeld.value = false;
    return;
  }
  const primary = isPrimaryModifier(e) && !e.shiftKey;
  if (primary && (e.key === 'Meta' || e.key === 'Control')) {
    primaryModifierHeld.value = true;
    return;
  }
  primaryModifierHeld.value = false;
  const mod = e.metaKey || e.ctrlKey || e.altKey;
  if ((primary && e.key.toLowerCase() === 'k') || (e.key === '/' && !editable && !mod)) {
    e.preventDefault();
    input?.focus();
    input?.select();
    return;
  }
  if (mod || e.shiftKey) return;

  const focused = document.activeElement;
  if (e.key === 'Escape') {
    if (query.value) {
      e.preventDefault();
      clearAndFocusSearch();
    } else if (focused === input) input?.blur();
    return;
  }
  const total = view.value.flat.length;
  const links = navRef.value?.getElementsByTagName('a');
  if (!total || !links) return;

  const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
  if (step) {
    e.preventDefault();
    activeIndex.value = (activeIndex.value + step + total) % total;
    const nextLink = links[activeIndex.value];
    if (nextLink && focused !== input) nextLink.focus({ preventScroll: true });
    nextLink?.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter' && (focused === input || !focused || focused === document.body)) {
    e.preventDefault();
    links[activeIndex.value]?.click();
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('keyup', clearModifierHint);
  window.addEventListener('blur', clearModifierHint);
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
  window.removeEventListener('keyup', clearModifierHint);
  window.removeEventListener('blur', clearModifierHint);
});
</script>

<template>
  <section class="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 py-2 sm:py-6">
    <header>
      <h1 class="text-2xl font-medium text-ink">{{ TOOLS_NAME }}</h1>
      <p class="mt-2 text-sm leading-relaxed text-ink-secondary">{{ TOOLS_TAGLINE }}</p>
    </header>

    <div class="sticky top-0 z-10 -mx-1 bg-canvas px-1 py-3">
      <div
        class="flex min-h-11 items-center gap-2 rounded-lg border border-border-strong bg-surface pl-3 pr-2 focus-within:border-ink md:min-h-9"
      >
        <input
          :id="`${idPrefix}-search`"
          ref="searchRef"
          type="search"
          aria-label="Search tools"
          :value="query"
          placeholder="Search tools"
          autocomplete="off"
          class="min-h-11 min-w-0 flex-1 text-sm text-ink focus-visible:outline-none md:min-h-9"
          @input="setQuery(searchRef?.value ?? '')"
          @focus="searchFocused = true"
          @blur="searchFocused = false"
        />
        <button
          v-if="query"
          type="button"
          aria-label="Clear search"
          class="ui-touch-target inline-flex shrink-0 cursor-pointer items-center justify-center rounded text-ink-muted hover:text-ink md:min-h-6 md:min-w-6"
          @click="clearAndFocusSearch"
        >
          <svg
            class="h-4 w-4"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <path d="M4.5 4.5l7 7m0-7l-7 7" />
          </svg>
        </button>
        <label
          v-else-if="!searchFocused"
          :for="`${idPrefix}-search`"
          aria-hidden="true"
          class="hidden shrink-0 select-none items-center gap-1.5 text-xs text-ink-muted sm:inline-flex"
        >
          Press
          <kbd
            class="inline-flex h-5 min-w-5 items-center justify-center rounded border border-border-strong bg-surface-subtle px-1 font-mono text-[11px] leading-none text-ink-secondary"
            >{{ primaryModifierHeld ? 'K' : '/' }}</kbd
          >
        </label>
      </div>
    </div>

    <p
      v-if="!view.flat.length"
      class="rounded-lg border border-border bg-surface p-4 text-center text-sm text-ink-secondary"
    >
      No matching tools.
      <button type="button" class="ui-link cursor-pointer" @click="clearAndFocusSearch">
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
          class="rounded-t-[7px] border-b border-border bg-surface-subtle px-4 py-2"
        >
          <h2 :id="`${idPrefix}-${section.key}`" class="text-xs font-medium text-ink-secondary">
            {{ section.heading }}
          </h2>
        </header>
        <ul class="divide-y divide-border">
          <li v-for="tool in section.tools" :key="tool.id" class="group">
            <RouterLink
              :to="tool.route"
              class="relative flex min-h-11 scroll-mt-24 items-center gap-3 px-4 py-2 hover:bg-surface-subtle focus-visible:z-10 group-last:rounded-b-[7px] md:min-h-9 md:py-0"
              :class="[
                tool === view.flat[activeIndex] && 'ui-row-active bg-surface-subtle',
                !section.heading && 'group-first:rounded-t-[7px]',
              ]"
              @pointerenter="activate(tool)"
              @pointerdown="activate(tool)"
              @focus="activate(tool)"
            >
              <div class="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-4">
                <span
                  class="block truncate text-sm font-medium text-ink sm:shrink-0"
                  :class="section.heading ? 'sm:w-44' : 'sm:w-56'"
                >
                  {{ section.heading ? (TOOL_COPY[tool.id].label ?? tool.name) : tool.name }}
                </span>
                <span class="block truncate text-xs text-ink-secondary">
                  {{ TOOL_COPY[tool.id].summary }}
                </span>
              </div>
              <span class="flex shrink-0 items-center font-mono text-xs text-ink-muted">
                <span>{{ tool.route }}</span>
                <span aria-hidden="true" class="hidden w-5 text-right sm:inline">{{
                  tool === view.flat[activeIndex] ? '↵' : ''
                }}</span>
              </span>
            </RouterLink>
          </li>
        </ul>
      </section>
    </nav>
  </section>
</template>
