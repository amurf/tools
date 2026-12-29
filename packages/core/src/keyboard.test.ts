import { describe, expect, it } from 'vite-plus/test';
import { isComposingEvent, isEditableTarget, isPrimaryModifier } from './keyboard.ts';

describe('keyboard helpers', () => {
  it('detects editable form controls and contentEditable targets accurately', () => {
    expect(isEditableTarget(null)).toBe(false);
    expect(isEditableTarget(document.createElement('div'))).toBe(false);
    expect(isEditableTarget(document.createElement('button'))).toBe(false);
    expect(isEditableTarget(document.createElement('input'))).toBe(true);
    expect(isEditableTarget(document.createElement('textarea'))).toBe(true);
    expect(isEditableTarget(document.createElement('select'))).toBe(true);

    const editableDiv = document.createElement('div');
    Object.defineProperty(editableDiv, 'isContentEditable', { value: true });
    expect(isEditableTarget(editableDiv)).toBe(true);
  });

  it('detects active IME composition events via isComposing or Process key', () => {
    expect(isComposingEvent(new KeyboardEvent('keydown', { key: 'Enter' }))).toBe(false);
    expect(
      isComposingEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true })),
    ).toBe(true);
    expect(isComposingEvent(new KeyboardEvent('keydown', { key: 'Process' }))).toBe(true);
  });

  it('detects Cmd/Ctrl primary modifier without Alt', () => {
    expect(isPrimaryModifier(new KeyboardEvent('keydown', { key: 'k' }))).toBe(false);
    expect(isPrimaryModifier(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }))).toBe(true);
    expect(isPrimaryModifier(new KeyboardEvent('keydown', { key: 'k', metaKey: true }))).toBe(true);
    expect(
      isPrimaryModifier(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, altKey: true })),
    ).toBe(false);
  });
});
