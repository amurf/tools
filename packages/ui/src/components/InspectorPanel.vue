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

const emit = defineEmits<{ 'update:mobileOpen': [open: boolean] }>();
const SWIPE_IGNORE_SEL = 'input, textarea, select, button, [role="slider"]';

const sheetHeadingId = useId();
const dialogRef = ref<HTMLDialogElement | null>(null);
const collapsed = ref(false);
const isDesktop = ref(true);
let mediaQuery: MediaQueryList | null = null;
let touchStartY = 0;
let trackSwipe = false;

const closeMobileSheet = (): void => emit('update:mobileOpen', false);

function onTouchStart(event: TouchEvent): void {
  const dialog = dialogRef.value;
  trackSwipe = !(
    (event.target instanceof Element && event.target.closest(SWIPE_IGNORE_SEL) !== null) ||
    (dialog && dialog.scrollTop > 0)
  );
  if (trackSwipe) touchStartY = event.touches[0]?.clientY ?? 0;
}

function onTouchEnd(event: TouchEvent): void {
  if (!trackSwipe) return;
  trackSwipe = false;
  if ((dialogRef.value?.scrollTop ?? 0) > 0) return;
  if ((event.changedTouches[0]?.clientY ?? 0) - touchStartY > 60) closeMobileSheet();
}

function onMediaChange(event: MediaQueryListEvent): void {
  isDesktop.value = event.matches;
  if (event.matches && mobileOpen) closeMobileSheet();
}

watch(
  [() => mobileOpen, isDesktop],
  async ([open, desktop]) => {
    await nextTick();
    const dialog = dialogRef.value;
    if (!dialog) return;
    if (open && !desktop) {
      if (!dialog.open && typeof dialog.showModal === 'function') dialog.showModal();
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
  if (dialogRef.value?.open && typeof dialogRef.value.close === 'function') dialogRef.value.close();
});
</script>

<template>
  <aside
    v-if="isDesktop"
    :aria-label="title"
    class="hidden shrink-0 flex-col rounded-lg border border-border bg-surface md:sticky md:top-6 md:flex md:max-h-[calc(100dvh-3rem)] md:self-start"
    :class="collapsed ? 'w-11 items-center p-2' : 'w-[272px] p-4'"
  >
    <div
      class="flex w-full items-center justify-between gap-2"
      :class="collapsed ? '' : 'border-b border-border pb-3'"
    >
      <h2 v-if="!collapsed" class="text-xs font-medium text-ink-secondary">
        {{ title }}
      </h2>
      <button
        v-if="collapsible"
        type="button"
        class="inline-flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-ink-muted hover:border-border hover:bg-surface-subtle hover:text-ink cursor-pointer"
        :aria-label="collapsed ? `Expand ${title}` : `Collapse ${title}`"
        @click="collapsed = !collapsed"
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
          <path :d="collapsed ? 'M10 3.5L5.5 8 10 12.5' : 'M6 3.5L10.5 8 6 12.5'" />
        </svg>
      </button>
    </div>
    <div class="mt-3 flex-1 space-y-4 overflow-y-auto" :class="collapsed ? 'hidden' : ''">
      <slot />
    </div>
  </aside>

  <dialog
    v-else-if="mobileOpen"
    ref="dialogRef"
    :aria-labelledby="sheetHeadingId"
    class="fixed inset-x-0 bottom-0 top-auto m-0 w-full max-w-none max-h-[82dvh] overflow-y-auto rounded-t-2xl border-t border-border-strong bg-surface p-0 text-ink backdrop:bg-canvas/70 md:hidden"
    @cancel.prevent="closeMobileSheet"
    @click="$event.target === dialogRef && closeMobileSheet()"
  >
    <div class="p-5 pb-8" @touchstart.passive="onTouchStart" @touchend.passive="onTouchEnd">
      <div class="mx-auto mb-4 h-1 w-9 rounded-full bg-border-strong" aria-hidden="true" />
      <div class="flex items-center justify-between gap-2 border-b border-border pb-3">
        <h2 :id="sheetHeadingId" class="text-sm font-medium text-ink">{{ title }}</h2>
        <button
          type="button"
          class="ui-touch-target inline-flex items-center justify-center rounded-md px-3 text-xs font-medium text-ink-secondary hover:text-ink cursor-pointer"
          @click="closeMobileSheet"
        >
          Done
        </button>
      </div>
      <div class="mt-3 space-y-4"><slot /></div>
    </div>
  </dialog>
</template>
