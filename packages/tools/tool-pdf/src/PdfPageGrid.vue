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

const dragSourceIndex = ref<number | null>(null);

function onDragStart(index: number): void {
  dragSourceIndex.value = index;
}

function onDropOnPage(targetIndex: number): void {
  if (dragSourceIndex.value !== null && dragSourceIndex.value !== targetIndex) {
    emit('move', dragSourceIndex.value, targetIndex);
  }
  dragSourceIndex.value = null;
}

function rotationClass(rotation: 0 | 90 | 180 | 270): string {
  if (rotation === 90) return 'rotate-90';
  if (rotation === 180) return 'rotate-180';
  if (rotation === 270) return '-rotate-90';
  return '';
}
</script>

<template>
  <ul aria-label="PDF pages" class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
    <li
      v-for="(page, idx) in pages"
      :key="page.id"
      draggable="true"
      class="group flex flex-col rounded-lg border bg-surface p-2 transition-colors"
      :class="idx === activeIndex ? 'border-accent' : 'border-border hover:border-border-strong'"
      @click="emit('selectActive', idx)"
      @dragstart="onDragStart(idx)"
      @dragover.prevent
      @drop.prevent="onDropOnPage(idx)"
    >
      <div class="mb-1.5 flex items-center justify-between gap-2 text-xs">
        <label
          class="suite-touch-target inline-flex items-center gap-1.5 font-mono text-ink tabular-nums cursor-pointer md:min-h-7 md:min-w-0"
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
        <span class="truncate font-mono text-[11px] text-ink-muted tabular-nums">
          <template v-if="page.redactions.length > 0">
            {{ page.redactions.length }} redacted
          </template>
          <template v-else-if="page.rotation > 0">{{ page.rotation }}°</template>
        </span>
      </div>

      <div
        class="suite-checker-backdrop flex aspect-[3/4] items-center justify-center overflow-hidden rounded border border-border p-1"
      >
        <img
          v-if="page.thumbnailUrl"
          :src="page.thumbnailUrl"
          :alt="`Page ${idx + 1} from ${page.sourceName}`"
          class="max-h-full max-w-full object-contain transition-transform"
          :class="rotationClass(page.rotation)"
        />
        <span v-else class="font-mono text-xs text-ink-muted">Rendering…</span>
      </div>

      <!-- Quiet hover/focus/active-revealed card action row -->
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
            class="inline-flex min-h-11 min-w-11 items-center justify-center rounded border border-border text-xs text-ink-secondary hover:bg-surface-subtle hover:text-ink cursor-pointer disabled:opacity-30 md:min-h-7 md:min-w-7"
            @click.stop="emit('move', idx, idx - 1)"
          >
            ←
          </button>
          <button
            type="button"
            :disabled="idx === pages.length - 1"
            :aria-label="`Move page ${idx + 1} later`"
            class="inline-flex min-h-11 min-w-11 items-center justify-center rounded border border-border text-xs text-ink-secondary hover:bg-surface-subtle hover:text-ink cursor-pointer disabled:opacity-30 md:min-h-7 md:min-w-7"
            @click.stop="emit('move', idx, idx + 1)"
          >
            →
          </button>
        </div>
        <div class="flex items-center gap-1">
          <button
            type="button"
            :aria-label="`Redact page ${idx + 1}`"
            class="inline-flex min-h-11 min-w-11 items-center justify-center rounded border border-border px-2 text-xs text-ink-secondary hover:bg-surface-subtle hover:text-ink cursor-pointer md:min-h-7 md:min-w-0"
            @click.stop="emit('redact', idx)"
          >
            Redact
          </button>
          <button
            type="button"
            :aria-label="`Rotate page ${idx + 1} 90 degrees`"
            class="inline-flex min-h-11 min-w-11 items-center justify-center rounded border border-border px-1.5 text-xs text-ink-secondary hover:bg-surface-subtle hover:text-ink cursor-pointer md:min-h-7 md:min-w-7"
            @click.stop="emit('rotate', idx)"
          >
            ↻
          </button>
          <button
            type="button"
            :aria-label="`Delete page ${idx + 1}`"
            class="inline-flex min-h-11 min-w-11 items-center justify-center rounded border border-border px-1.5 text-xs text-danger hover:bg-surface-subtle cursor-pointer md:min-h-7 md:min-w-7"
            @click.stop="emit('delete', idx)"
          >
            ×
          </button>
        </div>
      </div>
    </li>
  </ul>
</template>
