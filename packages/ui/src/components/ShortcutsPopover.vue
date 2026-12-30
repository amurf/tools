<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useId } from 'vue';

export interface ShortcutDisplayItem {
  readonly keys: string;
  readonly label: string;
}

const {
  open,
  shortcuts,
  title = 'Keyboard shortcuts',
} = defineProps<{
  open: boolean;
  shortcuts: readonly ShortcutDisplayItem[];
  title?: string;
}>();

const emit = defineEmits<{
  toggle: [];
  close: [];
}>();

const containerRef = ref<HTMLElement | null>(null);
const popoverId = useId();
const headingId = useId();

function onDocumentPointerDown(event: PointerEvent): void {
  if (!open) return;
  const target = event.target;
  if (target instanceof Node && containerRef.value && !containerRef.value.contains(target)) {
    emit('close');
  }
}

onMounted(() => {
  if (typeof document !== 'undefined') {
    document.addEventListener('pointerdown', onDocumentPointerDown);
  }
});

onBeforeUnmount(() => {
  if (typeof document !== 'undefined') {
    document.removeEventListener('pointerdown', onDocumentPointerDown);
  }
});
</script>

<template>
  <div ref="containerRef" class="relative hidden md:inline-block">
    <button
      type="button"
      :aria-expanded="open"
      :aria-controls="popoverId"
      aria-label="Toggle keyboard shortcuts"
      title="Keyboard shortcuts (?)"
      class="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border bg-surface font-mono text-xs text-ink-secondary hover:bg-surface-subtle hover:text-ink cursor-pointer"
      @click="emit('toggle')"
    >
      ?
    </button>

    <div
      v-if="open"
      :id="popoverId"
      role="dialog"
      :aria-labelledby="headingId"
      class="absolute right-0 top-full z-40 mt-2 w-64 rounded-lg border border-border-strong bg-surface p-3 shadow-sm"
    >
      <div class="flex items-center justify-between border-b border-border pb-2">
        <h3 :id="headingId" class="text-xs font-medium text-ink">
          {{ title }}
        </h3>
        <button
          type="button"
          class="text-xs text-ink-muted hover:text-ink cursor-pointer"
          aria-label="Close shortcuts"
          @click="emit('close')"
        >
          Esc
        </button>
      </div>
      <dl class="mt-2 space-y-1.5">
        <div
          v-for="item in shortcuts"
          :key="`${item.keys}-${item.label}`"
          class="flex items-center justify-between gap-3 text-xs"
        >
          <dt class="text-ink-secondary">{{ item.label }}</dt>
          <dd>
            <kbd
              class="rounded border border-border-strong bg-surface-subtle px-1.5 py-0.5 font-mono text-[11px] text-ink"
            >
              {{ item.keys }}
            </kbd>
          </dd>
        </div>
      </dl>
    </div>
  </div>
</template>
