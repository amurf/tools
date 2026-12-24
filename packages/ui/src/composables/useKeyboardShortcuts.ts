import { onBeforeUnmount, onMounted } from 'vue';

export interface ShortcutDefinition {
  readonly id: string;
  readonly keys: string;
  readonly label: string;
  readonly match: (event: KeyboardEvent) => boolean;
  readonly handler: (event: KeyboardEvent) => void;
  /** If true, shortcut may still fire when focus is inside an input/textarea. */
  readonly allowInInput?: boolean;
  /** If true, skip firing when the user has an active non-empty text selection. */
  readonly requireEmptySelection?: boolean;
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  return target.isContentEditable;
}

export function hasNonEmptySelection(): boolean {
  if (typeof window === 'undefined' || typeof window.getSelection !== 'function') {
    return false;
  }
  return (window.getSelection()?.toString().length ?? 0) > 0;
}

export function isPrimaryModifier(event: KeyboardEvent): boolean {
  return (event.metaKey || event.ctrlKey) && !event.altKey;
}

/**
 * Input-safe keyboard shortcut registry scoped to the active Tool.
 * Never steals typing inside form controls unless explicitly allowed (e.g. Esc, Cmd/Ctrl+S).
 */
export function useKeyboardShortcuts(getShortcuts: () => readonly ShortcutDefinition[]): void {
  function onKeydown(event: KeyboardEvent): void {
    const inEditable = isEditableTarget(event.target);

    for (const shortcut of getShortcuts()) {
      if (!shortcut.match(event)) {
        continue;
      }
      if (inEditable && !shortcut.allowInInput) {
        continue;
      }
      if (shortcut.requireEmptySelection && hasNonEmptySelection()) {
        continue;
      }
      event.preventDefault();
      shortcut.handler(event);
      return;
    }
  }

  onMounted(() => {
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', onKeydown);
    }
  });

  onBeforeUnmount(() => {
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', onKeydown);
    }
  });
}
