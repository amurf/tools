/**
 * Returns true when an event target is an editable form control or contentEditable region
 * so global keyboard shortcuts never steal typing or editing keys.
 */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/**
 * Returns true while an IME composition session is active so Enter/Arrow/Escape shortcuts
 * never interrupt East Asian or dead-key text composition.
 */
export function isComposingEvent(event: KeyboardEvent): boolean {
  return event.isComposing || event.key === 'Process';
}

/**
 * Returns true when the platform primary command modifier (Cmd on macOS, Ctrl elsewhere)
 * is held without Alt. Callers that must avoid Shift combos (e.g. Ctrl+Shift+K) should
 * additionally check `!event.shiftKey`.
 */
export function isPrimaryModifier(event: KeyboardEvent): boolean {
  return (event.metaKey || event.ctrlKey) && !event.altKey;
}
