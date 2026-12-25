<script setup lang="ts">
import ShortcutsPopover, { type ShortcutDisplayItem } from './ShortcutsPopover.vue';
import SuiteButton from './SuiteButton.vue';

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
    class="flex items-start justify-between gap-3 border-b border-border pb-2.5 sm:items-center"
  >
    <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
      <h1 class="shrink-0 text-sm font-medium tracking-tight text-ink">
        {{ title }}
      </h1>
      <template v-if="$slots.meta || meta">
        <span class="hidden h-3.5 w-px shrink-0 bg-border sm:inline-block" aria-hidden="true" />
        <p class="w-full truncate font-mono text-xs text-ink-secondary tabular-nums sm:w-auto">
          <slot name="meta">{{ meta }}</slot>
        </p>
      </template>
    </div>

    <div
      v-if="$slots.actions || showSettings || shortcuts.length > 0"
      class="flex shrink-0 items-center gap-1.5"
    >
      <slot name="actions" />
      <SuiteButton
        v-if="showSettings"
        variant="outline"
        compact
        class="md:hidden"
        @click="emit('openSettings')"
      >
        Settings
      </SuiteButton>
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
