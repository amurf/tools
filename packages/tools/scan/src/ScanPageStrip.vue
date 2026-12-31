<script setup lang="ts">
import { ref, useId } from 'vue';
import { UiButton } from '@tools/ui';
import type { ScanStripPageItem } from './useScanWorkbench.ts';

export type { ScanStripPageItem };

const {
  pages,
  activePageId,
  disabled = false,
} = defineProps<{
  pages: readonly ScanStripPageItem[];
  activePageId: string;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  select: [id: string];
  addFiles: [files: File[]];
  move: [id: string, direction: -1 | 1];
  rotate: [id: string];
  remove: [id: string];
}>();

const galleryId = useId();
const cameraId = useId();
const galleryRef = ref<HTMLInputElement | null>(null);
const cameraRef = ref<HTMLInputElement | null>(null);

function handleInputFiles(e: Event): void {
  const t = e.target;
  if (!(t instanceof HTMLInputElement) || !t.files?.length) return;
  emit('addFiles', Array.from(t.files));
  t.value = '';
}
</script>

<template>
  <section aria-label="Scanned pages" class="rounded-lg border border-border bg-surface p-3">
    <div class="mb-2.5 flex flex-wrap items-center justify-between gap-2">
      <div class="flex items-center gap-1.5">
        <span class="text-xs font-medium text-ink">Pages</span>
        <span class="font-mono text-[11px] tabular-nums text-ink-muted">({{ pages.length }})</span>
      </div>

      <div class="flex items-center gap-1.5">
        <label :for="galleryId" class="sr-only">Add page photos</label>
        <input
          :id="galleryId"
          ref="galleryRef"
          type="file"
          accept=".jpg,.jpeg,.png,.webp,image/*"
          multiple
          :disabled
          class="sr-only"
          @change="handleInputFiles"
        />
        <label :for="cameraId" class="sr-only">Scan another page with camera</label>
        <input
          :id="cameraId"
          ref="cameraRef"
          type="file"
          accept="image/*"
          capture="environment"
          :disabled
          class="sr-only"
          @change="handleInputFiles"
        />
        <UiButton variant="outline" compact class="md:hidden" :disabled @click="cameraRef?.click()">
          Camera
        </UiButton>
        <UiButton variant="outline" compact :disabled @click="galleryRef?.click()">
          + Add pages
        </UiButton>
      </div>
    </div>

    <ol
      class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5"
    >
      <li
        v-for="(page, i) in pages"
        :key="page.id"
        class="group flex flex-col rounded-md border bg-canvas p-1.5 transition-colors"
        :class="
          page.id === activePageId
            ? 'border-accent ring-1 ring-accent'
            : 'border-border hover:border-border-strong'
        "
      >
        <button
          type="button"
          :aria-label="`Select page ${i + 1}`"
          :aria-current="page.id === activePageId ? 'true' : undefined"
          class="relative flex aspect-[3/4] w-full items-center justify-center overflow-hidden rounded bg-surface-subtle cursor-pointer"
          @click="emit('select', page.id)"
        >
          <img
            :src="page.thumbnailUrl"
            :alt="`Thumbnail of scanned page ${i + 1}`"
            class="h-full w-full object-contain"
          />
          <span
            class="absolute bottom-1 left-1 rounded border border-border bg-canvas/90 px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-ink"
          >
            {{ i + 1 }}
          </span>
        </button>

        <div
          class="mt-1.5 grid grid-cols-2 gap-1 transition-opacity md:flex md:items-center md:justify-between md:gap-0.5"
          :class="
            page.id === activePageId
              ? 'opacity-100'
              : 'opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100'
          "
        >
          <button
            v-for="[glyph, label, off, danger, run] in [
              [
                '←',
                `Move page ${i + 1} earlier`,
                disabled || i === 0,
                false,
                () => emit('move', page.id, -1),
              ],
              [
                '→',
                `Move page ${i + 1} later`,
                disabled || i === pages.length - 1,
                false,
                () => emit('move', page.id, 1),
              ],
              [
                '↻',
                `Rotate page ${i + 1} clockwise`,
                disabled,
                false,
                () => emit('rotate', page.id),
              ],
              ['×', `Remove page ${i + 1}`, disabled, true, () => emit('remove', page.id)],
            ] as const"
            :key="glyph"
            type="button"
            :aria-label="label"
            :disabled="off"
            class="inline-flex min-h-11 min-w-11 items-center justify-center rounded border border-border text-xs disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed md:min-h-7 md:min-w-7 md:text-[11px]"
            :class="
              danger
                ? 'text-danger hover:border-danger'
                : 'text-ink-secondary hover:border-border-strong hover:text-ink'
            "
            @click="run"
          >
            {{ glyph }}
          </button>
        </div>
      </li>
    </ol>
  </section>
</template>
