<script setup lang="ts">
import { nextTick, ref, useId } from 'vue';
import { computePosition, flip, offset, shift } from '@floating-ui/dom';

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

const buttonRef = ref<HTMLElement | null>(null);
const tooltipRef = ref<HTMLElement | null>(null);
const tooltipOpen = ref(false);
const tooltipId = useId();

const buttonVariantClasses: Record<'primary' | 'outline' | 'ghost' | 'destructive', string> = {
  primary: 'border-transparent bg-accent text-accent-ink hover:bg-accent-hover',
  outline: 'border-border bg-surface text-ink hover:border-border-strong hover:bg-surface-subtle',
  ghost:
    'border-transparent bg-transparent text-ink-secondary hover:bg-surface-subtle hover:text-ink',
  destructive: 'border-danger/40 bg-surface text-danger hover:bg-surface-subtle',
};

async function openTooltip(): Promise<void> {
  if (!shortcut || disabled) return;
  tooltipOpen.value = true;
  await nextTick();
  const trigger = buttonRef.value;
  const tip = tooltipRef.value;
  if (!trigger || !tip) return;
  const { x, y } = await computePosition(trigger, tip, {
    placement: 'top',
    middleware: [offset(6), flip(), shift({ padding: 8 })],
  });
  tip.style.left = `${Math.round(x)}px`;
  tip.style.top = `${Math.round(y)}px`;
}

function closeTooltip(): void {
  tooltipOpen.value = false;
}
</script>

<template>
  <span class="relative inline-flex">
    <button
      ref="buttonRef"
      :type
      :disabled
      :aria-label
      :aria-describedby="tooltipOpen && shortcut ? tooltipId : undefined"
      class="inline-flex items-center justify-center gap-1.5 rounded-md border text-xs font-medium cursor-pointer disabled:cursor-not-allowed disabled:opacity-45"
      :class="[
        compact ? 'min-h-9 px-2.5 py-1 md:min-h-7' : 'min-h-11 px-3.5 py-1.5 md:min-h-8',
        buttonVariantClasses[variant],
      ]"
      @mouseenter="openTooltip"
      @mouseleave="closeTooltip"
      @focus="openTooltip"
      @blur="closeTooltip"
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
    <span
      v-if="shortcut && tooltipOpen"
      :id="tooltipId"
      ref="tooltipRef"
      role="tooltip"
      class="pointer-events-none absolute left-0 top-0 z-50 hidden whitespace-nowrap items-center gap-1.5 rounded border border-border-strong bg-surface px-2 py-1 text-[11px] font-normal text-ink shadow-xs md:inline-flex"
    >
      <span>Shortcut</span>
      <kbd class="rounded border border-border bg-surface-subtle px-1 font-mono text-[10px]">
        {{ shortcut }}
      </kbd>
    </span>
  </span>
</template>
