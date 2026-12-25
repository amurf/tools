<script setup lang="ts">
import { ref } from 'vue';
import {
  getRotatedDimensions,
  type StitchImageDescriptor,
  type StitchLayoutMode,
} from './stitch-layout.ts';

export interface StitchLoadedItem extends StitchImageDescriptor {
  readonly name: string;
  readonly byteSize: number;
  readonly thumbUrl: string;
}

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

function itemBadge(index: number): string {
  if (mode === 'id-sheet') {
    if (index === 0) return 'Front';
    if (index === 1) return 'Back';
  }
  return String(index + 1);
}

function itemDimensionsLabel(item: StitchLoadedItem): string {
  const dims = getRotatedDimensions(item.naturalWidth, item.naturalHeight, item.rotation);
  const rotSuffix = item.rotation > 0 ? ` · ${item.rotation}°` : '';
  return `${dims.width}×${dims.height}${rotSuffix}`;
}

function onDragStart(index: number, event: DragEvent): void {
  if (disabled) return;
  dragIndex.value = index;
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', String(index));
  }
}

function onDragOver(index: number): void {
  if (dragIndex.value === null || dragIndex.value === index) return;
  dropIndex.value = index;
}

function onDrop(index: number): void {
  const from = dragIndex.value;
  dragIndex.value = null;
  dropIndex.value = null;
  if (from === null || from === index) return;
  emit('move', from, index);
}

function onDragEnd(): void {
  dragIndex.value = null;
  dropIndex.value = null;
}
</script>

<template>
  <section aria-label="Loaded images" class="rounded-lg border border-border bg-surface p-3">
    <div class="mb-2.5 flex items-center justify-between gap-2">
      <h2 class="text-xs font-medium tabular-nums text-ink">Images ({{ items.length }})</h2>
      <p class="text-[11px] text-ink-muted">
        Drag or use arrows to reorder · Paste (⌘/Ctrl + V) to append
      </p>
    </div>

    <ol class="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
      <li
        v-for="(item, index) in items"
        :key="item.id"
        :draggable="!disabled"
        class="group flex items-center gap-2.5 rounded-md border bg-canvas p-2 transition-colors"
        :class="
          dropIndex === index
            ? 'border-accent bg-surface-subtle'
            : 'border-border hover:border-border-strong'
        "
        @dragstart="onDragStart(index, $event)"
        @dragover.prevent="onDragOver(index)"
        @drop.prevent="onDrop(index)"
        @dragend="onDragEnd"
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
          <p class="truncate text-xs font-medium text-ink">
            {{ item.name }}
          </p>
          <p class="mt-0.5 font-mono text-[11px] text-ink-muted tabular-nums">
            {{ itemDimensionsLabel(item) }}
          </p>
        </div>

        <div
          class="flex shrink-0 items-center gap-0.5 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
        >
          <button
            type="button"
            :disabled="disabled || index === 0"
            :aria-label="`Move ${item.name} earlier`"
            class="suite-touch-target inline-flex items-center justify-center rounded-md border border-transparent text-xs font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 md:min-h-7 md:min-w-7"
            @click="emit('move', index, index - 1)"
          >
            ↑
          </button>
          <button
            type="button"
            :disabled="disabled || index === items.length - 1"
            :aria-label="`Move ${item.name} later`"
            class="suite-touch-target inline-flex items-center justify-center rounded-md border border-transparent text-xs font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 md:min-h-7 md:min-w-7"
            @click="emit('move', index, index + 1)"
          >
            ↓
          </button>
          <button
            type="button"
            :disabled
            :aria-label="`Rotate ${item.name} 90 degrees`"
            class="suite-touch-target inline-flex items-center justify-center rounded-md border border-transparent text-xs font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 md:min-h-7 md:min-w-7"
            @click="emit('rotate', item.id)"
          >
            ↻
          </button>
          <button
            type="button"
            :disabled
            :aria-label="`Remove ${item.name}`"
            class="suite-touch-target inline-flex items-center justify-center rounded-md border border-transparent text-xs font-medium text-ink-secondary hover:bg-surface-subtle hover:text-danger cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 md:min-h-7 md:min-w-7"
            @click="emit('remove', item.id)"
          >
            ×
          </button>
        </div>
      </li>
    </ol>

    <div
      v-if="mode === 'vertical' && items.length >= 3"
      class="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-border pt-2.5"
    >
      <span class="text-[11px] font-medium text-ink-secondary">Active seam:</span>
      <button
        v-for="seamIdx in items.length - 1"
        :key="seamIdx"
        type="button"
        class="suite-touch-target inline-flex items-center justify-center rounded border px-2 font-mono text-[11px] tabular-nums cursor-pointer md:min-h-7"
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
