<script setup lang="ts">
import { ref, useId } from 'vue';

const {
  title = 'Controls',
  mobileOpen = false,
  collapsible = false,
} = defineProps<{
  title?: string;
  mobileOpen?: boolean;
  collapsible?: boolean;
}>();

const emit = defineEmits<{
  'update:mobileOpen': [open: boolean];
}>();

const sheetHeadingId = useId();
const collapsed = ref(false);
let touchStartY = 0;

function closeMobileSheet(): void {
  emit('update:mobileOpen', false);
}

function onTouchStart(event: TouchEvent): void {
  touchStartY = event.touches[0]?.clientY ?? 0;
}

function onTouchEnd(event: TouchEvent): void {
  const endY = event.changedTouches[0]?.clientY ?? 0;
  if (endY - touchStartY > 60) {
    closeMobileSheet();
  }
}
</script>

<template>
  <!-- Desktop 1px-bordered collapsible side inspector (280–320px) -->
  <aside
    :aria-label="title"
    class="hidden shrink-0 flex-col rounded-lg border border-border bg-surface md:flex"
    :class="collapsed ? 'w-12 items-center p-2' : 'w-76 p-4'"
  >
    <div class="flex w-full items-center justify-between gap-2 border-b border-border pb-3">
      <h2 v-if="!collapsed" class="text-xs font-medium tracking-wide text-ink uppercase">
        {{ title }}
      </h2>
      <button
        v-if="collapsible"
        type="button"
        class="inline-flex h-7 w-7 items-center justify-center rounded border border-border text-xs text-ink-secondary hover:bg-surface-subtle hover:text-ink cursor-pointer"
        :aria-label="collapsed ? `Expand ${title}` : `Collapse ${title}`"
        @click="collapsed = !collapsed"
      >
        {{ collapsed ? '‹' : '›' }}
      </button>
    </div>

    <div v-if="!collapsed" class="mt-4 flex-1 space-y-4 overflow-y-auto">
      <slot />
    </div>
  </aside>

  <!-- Mobile swipe-dismissible bottom sheet -->
  <div v-if="mobileOpen" class="fixed inset-0 z-40 flex flex-col justify-end md:hidden">
    <button
      type="button"
      aria-label="Dismiss controls sheet"
      class="flex-1 bg-canvas/70 cursor-default"
      @click="closeMobileSheet"
    />
    <div
      role="dialog"
      aria-modal="true"
      :aria-labelledby="sheetHeadingId"
      class="max-h-[82dvh] overflow-y-auto rounded-t-xl border-t border-border-strong bg-surface p-5 pb-8"
      @touchstart.passive="onTouchStart"
      @touchend.passive="onTouchEnd"
    >
      <div class="mx-auto mb-3 h-1 w-10 rounded-full bg-border-strong" aria-hidden="true" />
      <div class="flex items-center justify-between gap-2 border-b border-border pb-3">
        <h2 :id="sheetHeadingId" class="text-sm font-medium text-ink">
          {{ title }}
        </h2>
        <button
          type="button"
          class="suite-touch-target inline-flex items-center justify-center rounded-md px-2.5 text-xs font-medium text-ink-secondary hover:text-ink cursor-pointer"
          @click="closeMobileSheet"
        >
          Done
        </button>
      </div>
      <div class="mt-4 space-y-4">
        <slot />
      </div>
    </div>
  </div>
</template>
