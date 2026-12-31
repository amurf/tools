<script setup lang="ts">
const {
  variant = 'outline',
  type = 'button',
  disabled = false,
  shortcut = '',
  compact = false,
  ariaLabel = undefined,
} = defineProps<{
  variant?: 'primary' | 'outline' | 'ghost' | 'destructive';
  type?: 'button' | 'submit' | 'reset';
  disabled?: boolean;
  shortcut?: string;
  compact?: boolean;
  ariaLabel?: string;
}>();

const emit = defineEmits<{
  click: [event: MouseEvent];
}>();

const buttonVariantClasses: Record<'primary' | 'outline' | 'ghost' | 'destructive', string> = {
  primary: 'border-transparent bg-accent text-accent-ink hover:bg-accent-hover',
  outline: 'border-border bg-surface text-ink hover:border-border-strong hover:bg-surface-subtle',
  ghost:
    'border-transparent bg-transparent text-ink-secondary hover:bg-surface-subtle hover:text-ink',
  destructive: 'border-danger/40 bg-surface text-danger hover:bg-surface-subtle',
};
</script>

<template>
  <button
    :type
    :disabled
    :aria-label
    class="inline-flex min-w-11 items-center justify-center gap-1.5 rounded-md border text-xs font-medium cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 md:min-w-0"
    :class="[
      compact ? 'min-h-11 px-2.5 py-1 md:min-h-7' : 'min-h-11 px-3.5 py-1.5 md:min-h-8',
      buttonVariantClasses[variant],
    ]"
    @click="emit('click', $event)"
  >
    <slot />
    <kbd
      v-if="shortcut"
      class="hidden rounded border border-current/25 px-1 py-0.5 font-mono text-[10px] leading-none opacity-85 md:inline-block"
      aria-hidden="true"
    >
      {{ shortcut }}
    </kbd>
  </button>
</template>
