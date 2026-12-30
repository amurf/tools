import { onBeforeUnmount, onMounted } from 'vue';
import { isComposingEvent, isEditableTarget, isPrimaryModifier } from '@tools/core';

export { isComposingEvent, isEditableTarget, isPrimaryModifier };

export interface ShortcutDefinition {
  readonly id: string;
  readonly keys: string;
  readonly label: string;
  readonly match: (event: KeyboardEvent) => boolean;
  readonly handler: (event: KeyboardEvent) => void;
  readonly allowInInput?: boolean;
  readonly requireEmptySelection?: boolean;
}

export const hasNonEmptySelection = (): boolean =>
  typeof window !== 'undefined' &&
  typeof window.getSelection === 'function' &&
  (window.getSelection()?.toString().length ?? 0) > 0;

export function useKeyboardShortcuts(getShortcuts: () => readonly ShortcutDefinition[]): void {
  function onKeydown(event: KeyboardEvent): void {
    if (isComposingEvent(event)) return;
    const inEditable = isEditableTarget(event.target);
    for (const s of getShortcuts()) {
      if (!s.match(event)) continue;
      if (inEditable && !s.allowInInput) continue;
      if (s.requireEmptySelection && hasNonEmptySelection()) continue;
      event.preventDefault();
      s.handler(event);
      return;
    }
  }

  onMounted(() => {
    if (typeof window !== 'undefined') window.addEventListener('keydown', onKeydown);
  });
  onBeforeUnmount(() => {
    if (typeof window !== 'undefined') window.removeEventListener('keydown', onKeydown);
  });
}
