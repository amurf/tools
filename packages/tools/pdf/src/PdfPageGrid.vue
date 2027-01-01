<script setup lang="ts">
import { ref } from 'vue';
import type { PageDisplayItem } from './usePdfWorkbench.ts';

const { pages, activeIndex } = defineProps<{
  pages: readonly PageDisplayItem[];
  activeIndex: number;
}>();

const emit = defineEmits<{
  selectActive: [index: number];
  toggleSelect: [index: number];
  move: [from: number, to: number];
  redact: [index: number];
  rotate: [index: number];
  delete: [index: number];
}>();

const ROTATION_CLASS: Readonly<Record<0 | 90 | 180 | 270, string>> = {
  0: '',
  90: 'rotate-90',
  180: 'rotate-180',
  270: '-rotate-90',
};
const CARD_BTN =
  'inline-flex min-h-11 min-w-11 items-center justify-center rounded border border-border text-xs hover:bg-surface-subtle cursor-pointer md:min-h-7';

const dragSourceIndex = ref<number | null>(null);

function onDropOnPage(targetIndex: number): void {
  if (dragSourceIndex.value !== null && dragSourceIndex.value !== targetIndex) {
    emit('move', dragSourceIndex.value, targetIndex);
  }
  dragSourceIndex.value = null;
}
</script>

<template>
  <ul
    aria-label="PDF pages"
    class="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
  >
    <li
      v-for="(page, idx) in pages"
      :key="page.id"
      draggable="true"
      class="group flex flex-col rounded-lg border bg-surface p-2 transition-colors"
      :class="idx === activeIndex ? 'border-accent' : 'border-border hover:border-border-strong'"
      @click="emit('selectActive', idx)"
      @dragstart="dragSourceIndex = idx"
      @dragover.prevent
      @drop.prevent="onDropOnPage(idx)"
    >
      <div class="mb-1.5 flex items-center justify-between gap-2 text-xs">
        <label
          class="ui-touch-target inline-flex items-center gap-1.5 font-mono text-ink tabular-nums cursor-pointer md:min-h-7 md:min-w-0"
        >
          <input
            type="checkbox"
            :checked="page.selected"
            :aria-label="`Select page ${idx + 1}`"
            class="h-4 w-4 accent-accent cursor-pointer"
            @change="emit('toggleSelect', idx)"
          />
          <span>{{ idx + 1 }}</span>
        </label>
        <span class="truncate font-mono text-xs text-ink-muted tabular-nums">
          <template v-if="page.redactions.length > 0"
            >{{ page.redactions.length }} redacted</template
          >
          <template v-else-if="page.rotation > 0">{{ page.rotation }}°</template>
        </span>
      </div>

      <div
        class="ui-checker-backdrop flex aspect-[3/4] items-center justify-center overflow-hidden rounded border border-border p-1"
      >
        <img
          v-if="page.thumbnailUrl"
          :src="page.thumbnailUrl"
          :alt="`Page ${idx + 1} from ${page.sourceName}`"
          class="max-h-full max-w-full object-contain transition-transform"
          :class="ROTATION_CLASS[page.rotation]"
        />
        <span v-else class="font-mono text-xs text-ink-muted">Rendering…</span>
      </div>

      <div
        class="mt-2 flex flex-wrap items-center justify-between gap-1 transition-opacity"
        :class="
          idx === activeIndex
            ? 'opacity-100'
            : 'opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100'
        "
      >
        <div class="flex items-center gap-1">
          <button
            type="button"
            :disabled="idx === 0"
            :aria-label="`Move page ${idx + 1} earlier`"
            :class="[CARD_BTN, 'text-ink-secondary hover:text-ink disabled:opacity-30 md:min-w-7']"
            @click.stop="emit('move', idx, idx - 1)"
          >
            ←
          </button>
          <button
            type="button"
            :disabled="idx === pages.length - 1"
            :aria-label="`Move page ${idx + 1} later`"
            :class="[CARD_BTN, 'text-ink-secondary hover:text-ink disabled:opacity-30 md:min-w-7']"
            @click.stop="emit('move', idx, idx + 1)"
          >
            →
          </button>
        </div>
        <div class="flex items-center gap-1">
          <button
            type="button"
            :aria-label="`Redact page ${idx + 1}`"
            :class="[CARD_BTN, 'px-2 text-ink-secondary hover:text-ink md:min-w-0']"
            @click.stop="emit('redact', idx)"
          >
            Redact
          </button>
          <button
            type="button"
            :aria-label="`Rotate page ${idx + 1} 90 degrees`"
            :class="[CARD_BTN, 'px-1.5 text-ink-secondary hover:text-ink md:min-w-7']"
            @click.stop="emit('rotate', idx)"
          >
            <svg
              class="h-4 w-4"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M12.5 8a4.5 4.5 0 1 1-1.3-3.2L13 6.5M13 3.5v3h-3" />
            </svg>
          </button>
          <button
            type="button"
            :aria-label="`Delete page ${idx + 1}`"
            :class="[CARD_BTN, 'px-1.5 text-danger md:min-w-7']"
            @click.stop="emit('delete', idx)"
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
        </div>
      </div>
    </li>
  </ul>
</template>
