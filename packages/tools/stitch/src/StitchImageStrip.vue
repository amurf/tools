<script setup lang="ts">
import { ref } from 'vue';
import { getRotatedDimensions, type StitchLayoutMode } from './stitch-layout.ts';
import type { StitchLoadedItem } from './useStitchWorkbench.ts';

export type { StitchLoadedItem };

const {
  items,
  mode,
  activeSeamIndex = 0,
  disabled = false,
} = defineProps<{
  items: readonly StitchLoadedItem[];
  mode: StitchLayoutMode;
  activeSeamIndex?: number;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  move: [fromIndex: number, toIndex: number];
  rotate: [id: string];
  remove: [id: string];
  selectSeam: [seamIndex: number];
}>();

const dragIndex = ref<number | null>(null);
const dropIndex = ref<number | null>(null);

const itemBadge = (i: number): string =>
  mode === 'id-sheet' && i < 2 ? (i === 0 ? 'Front' : 'Back') : String(i + 1);

function itemDims(item: StitchLoadedItem): string {
  const { width, height } = getRotatedDimensions(
    item.naturalWidth,
    item.naturalHeight,
    item.rotation,
  );
  return `${width}×${height}${item.rotation > 0 ? ` · ${item.rotation}°` : ''}`;
}

function onDragStart(index: number, event: DragEvent): void {
  if (disabled) return;
  dragIndex.value = index;
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', String(index));
  }
}

function onDrop(index: number): void {
  const from = dragIndex.value;
  dragIndex.value = null;
  dropIndex.value = null;
  if (from !== null && from !== index) emit('move', from, index);
}

const ACTION_BTN_CLASS =
  'ui-touch-target inline-flex items-center justify-center rounded-md border border-transparent text-xs font-medium text-ink-secondary hover:bg-surface-subtle cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 md:min-h-7 md:min-w-7';
</script>

<template>
  <section aria-label="Loaded images" class="rounded-lg border border-border bg-surface p-3">
    <div class="mb-3 flex items-center justify-between gap-2">
      <h2 class="text-xs font-medium tabular-nums text-ink">Images ({{ items.length }})</h2>
      <p class="text-xs text-ink-muted">
        Drag or use arrows to reorder · Paste (⌘/Ctrl + V) to append
      </p>
    </div>

    <ol class="grid grid-cols-1 gap-2 lg:grid-cols-2">
      <li
        v-for="(item, index) in items"
        :key="item.id"
        :draggable="!disabled"
        class="group flex items-center gap-3 rounded-md border bg-canvas p-2 transition-colors"
        :class="
          dropIndex === index
            ? 'border-accent bg-surface-subtle'
            : 'border-border hover:border-border-strong'
        "
        @dragstart="onDragStart(index, $event)"
        @dragover.prevent="dragIndex !== null && dragIndex !== index && (dropIndex = index)"
        @drop.prevent="onDrop(index)"
        @dragend="
          dragIndex = null;
          dropIndex = null;
        "
      >
        <div
          class="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded border border-border bg-surface-subtle"
        >
          <img :src="item.thumbUrl" :alt="item.name" class="h-full w-full object-contain" />
          <span
            class="absolute left-0.5 top-0.5 rounded bg-ink/85 px-1 py-0.5 font-mono text-[10px] leading-none text-canvas"
          >
            {{ itemBadge(index) }}
          </span>
        </div>

        <div class="min-w-0 flex-1">
          <p class="truncate text-xs font-medium text-ink">{{ item.name }}</p>
          <p class="mt-0.5 font-mono text-xs text-ink-muted tabular-nums">
            {{ itemDims(item) }}
          </p>
        </div>

        <div
          class="flex shrink-0 items-center gap-0.5 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
        >
          <button
            type="button"
            :disabled="disabled || index === 0"
            :aria-label="`Move ${item.name} earlier`"
            :class="[ACTION_BTN_CLASS, 'hover:text-ink']"
            @click="emit('move', index, index - 1)"
          >
            ↑
          </button>
          <button
            type="button"
            :disabled="disabled || index === items.length - 1"
            :aria-label="`Move ${item.name} later`"
            :class="[ACTION_BTN_CLASS, 'hover:text-ink']"
            @click="emit('move', index, index + 1)"
          >
            ↓
          </button>
          <button
            type="button"
            :disabled
            :aria-label="`Rotate ${item.name} 90 degrees`"
            :class="[ACTION_BTN_CLASS, 'hover:text-ink']"
            @click="emit('rotate', item.id)"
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
            :disabled
            :aria-label="`Remove ${item.name}`"
            :class="[ACTION_BTN_CLASS, 'hover:text-danger']"
            @click="emit('remove', item.id)"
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
      </li>
    </ol>

    <div
      v-if="mode === 'vertical' && items.length >= 3"
      class="mt-3 flex flex-wrap items-center gap-1.5 border-t border-border pt-3"
    >
      <span class="text-xs font-medium text-ink-secondary">Active seam:</span>
      <button
        v-for="seamIdx in items.length - 1"
        :key="seamIdx"
        type="button"
        class="ui-touch-target inline-flex items-center justify-center rounded border px-2 font-mono text-xs tabular-nums cursor-pointer md:min-h-7"
        :class="
          activeSeamIndex === seamIdx - 1
            ? 'border-border-strong bg-surface-subtle font-medium text-ink'
            : 'border-border bg-canvas text-ink-secondary hover:text-ink'
        "
        @click="emit('selectSeam', seamIdx - 1)"
      >
        {{ seamIdx }}–{{ seamIdx + 1 }}
      </button>
    </div>
  </section>
</template>
