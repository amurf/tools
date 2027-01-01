<script setup lang="ts">
import { getCurrentInstance } from 'vue';
import type { WorkbenchBaseController } from '../composables/useWorkbenchBase.ts';
import ShortcutsPopover, { type ShortcutDisplayItem } from './ShortcutsPopover.vue';
import UiButton from './UiButton.vue';

const {
  workbench,
  title = undefined,
  meta = '',
  showSettings = true,
  shortcuts = [],
  shortcutsTitle = 'Keyboard shortcuts',
} = defineProps<{
  workbench: WorkbenchBaseController;
  title?: string;
  meta?: string;
  showSettings?: boolean;
  shortcuts?: readonly ShortcutDisplayItem[];
  shortcutsTitle?: string;
}>();

const emit = defineEmits<{
  openSettings: [];
}>();

const instance = getCurrentInstance();

const handleOpenSettings = (): void => {
  const props = instance?.vnode.props;
  if (props && typeof props['onOpenSettings'] === 'function') emit('openSettings');
  else workbench.mobileInspectorOpen.value = true;
};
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
        {{ title ?? workbench.tool.name }}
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
        @click="handleOpenSettings"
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
        :open="workbench.showShortcuts.value"
        :shortcuts
        :title="shortcutsTitle"
        @toggle="workbench.showShortcuts.value = !workbench.showShortcuts.value"
        @close="workbench.showShortcuts.value = false"
      />
    </div>
  </header>
</template>
