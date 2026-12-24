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
    :title="shortcut ? `Shortcut: ${shortcut}` : undefined"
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
  </button>
</template>
