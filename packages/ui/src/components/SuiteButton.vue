<script setup lang="ts">
const {
  variant = 'outline',
  type = 'button',
  disabled = false,
  shortcut = '',
  compact = false,
} = defineProps<{
  variant?: 'primary' | 'outline' | 'ghost' | 'destructive';
  type?: 'button' | 'submit' | 'reset';
  disabled?: boolean;
  shortcut?: string;
  compact?: boolean;
}>();
const emit = defineEmits<{
  click: [event: MouseEvent];
}>();
</script>

<template>
  <button
    :type
    :disabled
    class="group relative inline-flex items-center justify-center gap-2 rounded-md border text-xs font-medium cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
    :class="[
      compact ? 'min-h-9 px-3 py-1.5' : 'suite-touch-target px-3.5 py-2',
      {
        'border-border-strong bg-accent text-accent-ink hover:bg-accent-hover':
          variant === 'primary',
        'border-border-strong bg-surface text-ink hover:bg-surface-subtle': variant === 'outline',
        'border-transparent bg-transparent text-ink-secondary hover:bg-surface-subtle hover:text-ink':
          variant === 'ghost',
        'border-danger bg-surface text-danger hover:bg-surface-subtle': variant === 'destructive',
      },
    ]"
    @click="emit('click', $event)"
  >
    <slot />
    <kbd
      v-if="shortcut"
      class="hidden rounded border border-current/25 px-1 py-0.5 font-mono text-[10px] leading-none opacity-70 md:inline-block"
      aria-hidden="true"
    >
      {{ shortcut }}
    </kbd>
    <span
      v-if="shortcut"
      role="tooltip"
      class="pointer-events-none invisible absolute -top-9 left-1/2 z-30 hidden -translate-x-1/2 whitespace-nowrap rounded border border-border-strong bg-surface px-2 py-1 text-[11px] font-normal text-ink opacity-0 shadow-xs transition-opacity group-hover:visible group-hover:opacity-100 group-focus-visible:visible group-focus-visible:opacity-100 md:inline-flex md:items-center md:gap-1"
    >
      <span>Shortcut</span>
      <kbd class="rounded border border-border bg-surface-subtle px-1 font-mono text-[10px]">
        {{ shortcut }}
      </kbd>
    </span>
  </button>
</template>
