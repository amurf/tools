<script setup lang="ts">
import { ref, useId } from 'vue';
import { SuiteButton } from '@suite/ui';

export interface ScanStripPageItem {
  readonly id: string;
  readonly thumbnailUrl: string;
  readonly rotation: number;
}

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

const addGalleryInputId = useId();
const addCameraInputId = useId();
const galleryInputRef = ref<HTMLInputElement | null>(null);
const cameraInputRef = ref<HTMLInputElement | null>(null);

function handleInputFiles(event: Event): void {
  const target = event.target;
  if (!(target instanceof HTMLInputElement) || !target.files || target.files.length === 0) {
    return;
  }
  emit('addFiles', Array.from(target.files));
  target.value = '';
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
        <label :for="addGalleryInputId" class="sr-only">Add page photos</label>
        <input
          :id="addGalleryInputId"
          ref="galleryInputRef"
          type="file"
          accept=".jpg,.jpeg,.png,.webp,image/*"
          multiple
          :disabled
          class="sr-only"
          @change="handleInputFiles"
        />

        <label :for="addCameraInputId" class="sr-only">Scan another page with camera</label>
        <input
          :id="addCameraInputId"
          ref="cameraInputRef"
          type="file"
          accept="image/*"
          capture="environment"
          :disabled
          class="sr-only"
          @change="handleInputFiles"
        />

        <SuiteButton
          variant="outline"
          compact
          class="md:hidden"
          :disabled
          @click="cameraInputRef?.click()"
        >
          Camera
        </SuiteButton>
        <SuiteButton variant="outline" compact :disabled @click="galleryInputRef?.click()">
          + Add pages
        </SuiteButton>
      </div>
    </div>

    <ol class="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-5">
      <li
        v-for="(page, index) in pages"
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
          :aria-label="`Select page ${index + 1}`"
          :aria-current="page.id === activePageId ? 'true' : undefined"
          class="relative flex aspect-[3/4] w-full items-center justify-center overflow-hidden rounded bg-surface-subtle cursor-pointer"
          @click="emit('select', page.id)"
        >
          <img
            :src="page.thumbnailUrl"
            :alt="`Thumbnail of scanned page ${index + 1}`"
            class="h-full w-full object-contain"
          />
          <span
            class="absolute bottom-1 left-1 rounded bg-canvas/90 px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-ink border border-border"
          >
            {{ index + 1 }}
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
            type="button"
            :aria-label="`Move page ${index + 1} earlier`"
            :disabled="disabled || index === 0"
            class="inline-flex min-h-11 min-w-11 items-center justify-center rounded border border-border text-xs text-ink-secondary hover:border-border-strong hover:text-ink disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed md:min-h-7 md:min-w-7 md:text-[11px]"
            @click="emit('move', page.id, -1)"
          >
            ←
          </button>
          <button
            type="button"
            :aria-label="`Move page ${index + 1} later`"
            :disabled="disabled || index === pages.length - 1"
            class="inline-flex min-h-11 min-w-11 items-center justify-center rounded border border-border text-xs text-ink-secondary hover:border-border-strong hover:text-ink disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed md:min-h-7 md:min-w-7 md:text-[11px]"
            @click="emit('move', page.id, 1)"
          >
            →
          </button>
          <button
            type="button"
            :aria-label="`Rotate page ${index + 1} clockwise`"
            :disabled
            class="inline-flex min-h-11 min-w-11 items-center justify-center rounded border border-border text-xs text-ink-secondary hover:border-border-strong hover:text-ink disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed md:min-h-7 md:min-w-7 md:text-[11px]"
            @click="emit('rotate', page.id)"
          >
            ↻
          </button>
          <button
            type="button"
            :aria-label="`Remove page ${index + 1}`"
            :disabled
            class="inline-flex min-h-11 min-w-11 items-center justify-center rounded border border-border text-xs text-danger hover:border-danger disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed md:min-h-7 md:min-w-7 md:text-[11px]"
            @click="emit('remove', page.id)"
          >
            ×
          </button>
        </div>
      </li>
    </ol>
  </section>
</template>
