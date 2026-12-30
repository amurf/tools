<script setup lang="ts">
import ShortcutsPopover, { type ShortcutDisplayItem } from './ShortcutsPopover.vue';
import UiButton from './UiButton.vue';

const {
  title,
  meta = '',
  showSettings = true,
  shortcuts = [],
  shortcutsOpen = false,
  shortcutsTitle = 'Keyboard shortcuts',
} = defineProps<{
  title: string;
  meta?: string;
  showSettings?: boolean;
  shortcuts?: readonly ShortcutDisplayItem[];
  shortcutsOpen?: boolean;
  shortcutsTitle?: string;
}>();

const emit = defineEmits<{
  openSettings: [];
  'update:shortcutsOpen': [open: boolean];
}>();
</script>

<template>
  <header
    class="grid items-center gap-x-3 gap-y-2 border-b border-border pb-2.5 md:flex md:items-center md:justify-between md:gap-3"
    :class="showSettings ? 'grid-cols-[minmax(0,1fr)_auto]' : 'grid-cols-1'"
  >
    <div
      class="col-start-1 row-start-1 flex min-w-0 flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-2.5 md:flex-1"
    >
      <h1 class="text-sm leading-snug font-medium tracking-tight text-ink sm:shrink-0">
        {{ title }}
      </h1>
      <template v-if="$slots.meta || meta">
        <span class="hidden h-3.5 w-px shrink-0 bg-border sm:inline-block" aria-hidden="true" />
        <p class="min-w-0 truncate font-mono text-xs text-ink-secondary tabular-nums">
          <slot name="meta">{{ meta }}</slot>
        </p>
      </template>
    </div>

    <div
      v-if="$slots.actions || showSettings || shortcuts.length > 0"
      class="contents md:flex md:shrink-0 md:items-center md:gap-1.5"
    >
      <UiButton
        v-if="showSettings"
        variant="outline"
        compact
        class="col-start-2 row-start-1 justify-self-end md:hidden"
        @click="emit('openSettings')"
      >
        Settings
      </UiButton>
      <div
        v-if="$slots.actions"
        class="col-span-full row-start-2 flex flex-wrap items-center gap-1.5 empty:hidden md:flex-nowrap"
      >
        <slot name="actions" />
      </div>
      <ShortcutsPopover
        v-if="shortcuts.length > 0"
        :open="shortcutsOpen"
        :shortcuts
        :title="shortcutsTitle"
        @toggle="emit('update:shortcutsOpen', !shortcutsOpen)"
        @close="emit('update:shortcutsOpen', false)"
      />
    </div>
  </header>
</template>
