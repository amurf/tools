<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';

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

const SWIPE_IGNORE_SELECTOR = 'input, textarea, select, button, [role="slider"]';

const sheetHeadingId = useId();
const dialogRef = ref<HTMLDialogElement | null>(null);
const collapsed = ref(false);
// Default to desktop during SSR so SSR HTML renders the desktop inspector cleanly once.
const isDesktop = ref(true);
let mediaQuery: MediaQueryList | null = null;
let touchStartY = 0;
let trackSwipe = false;

function closeMobileSheet(): void {
  emit('update:mobileOpen', false);
}

function onDialogCancel(event: Event): void {
  event.preventDefault();
  closeMobileSheet();
}

function onDialogClick(event: MouseEvent): void {
  if (event.target === dialogRef.value) {
    closeMobileSheet();
  }
}

function onTouchStart(event: TouchEvent): void {
  const target = event.target;
  const dialog = dialogRef.value;
  if (
    (target instanceof Element && target.closest(SWIPE_IGNORE_SELECTOR) !== null) ||
    (dialog && dialog.scrollTop > 0)
  ) {
    trackSwipe = false;
    return;
  }
  trackSwipe = true;
  touchStartY = event.touches[0]?.clientY ?? 0;
}

function onTouchEnd(event: TouchEvent): void {
  if (!trackSwipe) return;
  trackSwipe = false;
  const dialog = dialogRef.value;
  if (dialog && dialog.scrollTop > 0) return;
  const endY = event.changedTouches[0]?.clientY ?? 0;
  if (endY - touchStartY > 60) {
    closeMobileSheet();
  }
}

function onMediaChange(event: MediaQueryListEvent): void {
  isDesktop.value = event.matches;
  if (event.matches && mobileOpen) {
    closeMobileSheet();
  }
}

watch(
  [() => mobileOpen, isDesktop],
  async ([open, desktop]) => {
    await nextTick();
    const dialog = dialogRef.value;
    if (!dialog) return;
    if (open && !desktop) {
      if (!dialog.open && typeof dialog.showModal === 'function') {
        dialog.showModal();
      }
    } else if (dialog.open && typeof dialog.close === 'function') {
      dialog.close();
    }
  },
  { immediate: true },
);

onMounted(() => {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    mediaQuery = window.matchMedia('(min-width: 768px)');
    isDesktop.value = mediaQuery.matches;
    mediaQuery.addEventListener('change', onMediaChange);
  }
});

onBeforeUnmount(() => {
  mediaQuery?.removeEventListener('change', onMediaChange);
  mediaQuery = null;
  const dialog = dialogRef.value;
  if (dialog?.open && typeof dialog.close === 'function') {
    dialog.close();
  }
});
</script>

<template>
  <!-- Desktop 268px hairline collapsible side inspector (single-mount slot; collapsed via CSS hidden) -->
  <aside
    v-if="isDesktop"
    :aria-label="title"
    class="hidden shrink-0 flex-col rounded-lg border border-border bg-surface md:flex"
    :class="collapsed ? 'w-11 items-center p-2' : 'w-[268px] p-3.5'"
  >
    <div
      class="flex w-full items-center justify-between gap-2"
      :class="collapsed ? '' : 'border-b border-border pb-2.5'"
    >
      <h2 v-if="!collapsed" class="text-[11px] font-medium tracking-wider text-ink-muted uppercase">
        {{ title }}
      </h2>
      <button
        v-if="collapsible"
        type="button"
        class="inline-flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-xs text-ink-muted hover:border-border hover:bg-surface-subtle hover:text-ink cursor-pointer"
        :aria-label="collapsed ? `Expand ${title}` : `Collapse ${title}`"
        @click="collapsed = !collapsed"
      >
        {{ collapsed ? '‹' : '›' }}
      </button>
    </div>

    <div
      class="mt-2 flex-1 divide-y divide-border overflow-y-auto"
      :class="collapsed ? 'hidden' : ''"
    >
      <slot />
    </div>
  </aside>

  <!-- Mobile swipe-dismissible bottom sheet via native modal <dialog> (focus trap, inert backdrop, Esc) -->
  <dialog
    v-else-if="mobileOpen"
    ref="dialogRef"
    :aria-labelledby="sheetHeadingId"
    class="fixed inset-x-0 bottom-0 top-auto m-0 w-full max-w-none max-h-[82dvh] overflow-y-auto rounded-t-2xl border-t border-border-strong bg-surface p-0 text-ink backdrop:bg-canvas/70 md:hidden"
    @cancel="onDialogCancel"
    @click="onDialogClick"
  >
    <div class="p-5 pb-8" @touchstart.passive="onTouchStart" @touchend.passive="onTouchEnd">
      <div class="mx-auto mb-3.5 h-1 w-9 rounded-full bg-border-strong" aria-hidden="true" />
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
      <div class="mt-2 divide-y divide-border">
        <slot />
      </div>
    </div>
  </dialog>
</template>
