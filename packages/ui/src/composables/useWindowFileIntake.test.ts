import { defineComponent, h } from 'vue';
import { cleanup, render } from '@testing-library/vue';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { useWindowFileIntake } from './useWindowFileIntake.ts';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('useWindowFileIntake', () => {
  it('prevents Stage-2 window drop navigation, forwards dropped files when enabled, ignores editable paste targets, and detaches on unmount', () => {
    const onDropFiles = vi.fn();
    const onPasteFiles = vi.fn();
    let stage2Active = true;

    const Host = defineComponent({
      setup() {
        useWindowFileIntake({
          preventDropNavigation: () => stage2Active,
          onDropFiles,
          onPasteFiles,
          canPaste: () => stage2Active,
          pasteMimePrefix: 'image/',
        });
        return () => h('input', { 'aria-label': 'Notes' });
      },
    });

    const view = render(Host);

    // Stage 2 dragover & drop prevent default navigation and deliver files
    const dragOver = new Event('dragover', { cancelable: true });
    window.dispatchEvent(dragOver);
    expect(dragOver.defaultPrevented).toBe(true);

    const droppedFile = new File([new Uint8Array([1])], 'clip.mp4', { type: 'video/mp4' });
    const dropEvent = new Event('drop', { cancelable: true });
    Object.defineProperty(dropEvent, 'dataTransfer', { value: { files: [droppedFile] } });
    window.dispatchEvent(dropEvent);
    expect(dropEvent.defaultPrevented).toBe(true);
    expect(onDropFiles).toHaveBeenCalledWith([droppedFile]);

    // Paste inside an <input> must be ignored
    const inputEl = view.getByLabelText('Notes');
    const pastedImage = new File([new Uint8Array([2])], 'shot.png', { type: 'image/png' });
    const editablePaste = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(editablePaste, 'clipboardData', { value: { files: [pastedImage] } });
    inputEl.dispatchEvent(editablePaste);
    expect(onPasteFiles).not.toHaveBeenCalled();

    // Paste on window delivers matching image files and ignores non-image files
    const textFile = new File(['hi'], 'note.txt', { type: 'text/plain' });
    const nonMatchingPaste = new Event('paste', { cancelable: true });
    Object.defineProperty(nonMatchingPaste, 'clipboardData', { value: { files: [textFile] } });
    window.dispatchEvent(nonMatchingPaste);
    expect(onPasteFiles).not.toHaveBeenCalled();

    const imagePaste = new Event('paste', { cancelable: true });
    Object.defineProperty(imagePaste, 'clipboardData', { value: { files: [pastedImage] } });
    window.dispatchEvent(imagePaste);
    expect(imagePaste.defaultPrevented).toBe(true);
    expect(onPasteFiles).toHaveBeenCalledWith([pastedImage]);

    // When preventDropNavigation() returns false while mounted, dragover/drop are not intercepted
    stage2Active = false;
    onDropFiles.mockClear();
    const stage1DragOver = new Event('dragover', { cancelable: true });
    window.dispatchEvent(stage1DragOver);
    expect(stage1DragOver.defaultPrevented).toBe(false);
    const stage1Drop = new Event('drop', { cancelable: true });
    Object.defineProperty(stage1Drop, 'dataTransfer', { value: { files: [droppedFile] } });
    window.dispatchEvent(stage1Drop);
    expect(stage1Drop.defaultPrevented).toBe(false);
    expect(onDropFiles).not.toHaveBeenCalled();

    // After unmount, listeners are removed even if stage2Active is true
    stage2Active = true;
    view.unmount();
    const afterUnmountDrop = new Event('drop', { cancelable: true });
    Object.defineProperty(afterUnmountDrop, 'dataTransfer', { value: { files: [droppedFile] } });
    window.dispatchEvent(afterUnmountDrop);
    expect(afterUnmountDrop.defaultPrevented).toBe(false);
    expect(onDropFiles).not.toHaveBeenCalled();
  });
});
