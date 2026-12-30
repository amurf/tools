import { defineComponent, h, nextTick } from 'vue';
import { cleanup, render, screen } from '@testing-library/vue';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import WindowDropVeil from '../components/WindowDropVeil.vue';
import { useWindowFileIntake } from './useWindowFileIntake.ts';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function createDragEvent(
  type: string,
  opts: { files?: File[]; relatedTarget?: EventTarget | null } = {},
): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', {
    value: {
      types: ['Files'],
      files: opts.files ?? [],
    },
  });
  Object.defineProperty(event, 'relatedTarget', {
    value: opts.relatedTarget ?? null,
  });
  return event;
}

describe('useWindowFileIntake + WindowDropVeil', () => {
  it('prevents window drop navigation, forwards dropped files, drives WindowDropVeil, ignores editable paste targets, and detaches on unmount', async () => {
    const onDropFiles = vi.fn();
    const onPasteFiles = vi.fn();
    let allowIntake = true;

    const Host = defineComponent({
      setup() {
        const { isWindowDragOver } = useWindowFileIntake({
          onDropFiles,
          canDropFiles: () => allowIntake,
          onPasteFiles,
          canPaste: () => allowIntake,
          pasteMimePrefix: 'image/',
        });
        return () =>
          h('div', [
            h('input', { 'aria-label': 'Notes' }),
            h(WindowDropVeil, { visible: isWindowDragOver.value }),
          ]);
      },
    });

    const view = render(Host);

    // Drag enter / leave / blur / dragend drive WindowDropVeil cleanly
    window.dispatchEvent(createDragEvent('dragenter'));
    window.dispatchEvent(createDragEvent('dragenter'));
    expect(await screen.findByText('Drop file to open locally')).toBeTruthy();

    window.dispatchEvent(createDragEvent('dragleave', { relatedTarget: null }));
    await nextTick();
    expect(screen.queryByText('Drop file to open locally')).toBeNull();

    window.dispatchEvent(createDragEvent('dragenter'));
    expect(await screen.findByText('Drop file to open locally')).toBeTruthy();
    window.dispatchEvent(new Event('blur'));
    await nextTick();
    expect(screen.queryByText('Drop file to open locally')).toBeNull();

    window.dispatchEvent(createDragEvent('dragenter'));
    expect(await screen.findByText('Drop file to open locally')).toBeTruthy();
    window.dispatchEvent(new Event('dragend'));
    await nextTick();
    expect(screen.queryByText('Drop file to open locally')).toBeNull();

    // Dragover & drop prevent default navigation and deliver files
    const dragOver = createDragEvent('dragover');
    window.dispatchEvent(dragOver);
    expect(dragOver.defaultPrevented).toBe(true);

    const droppedFile = new File([new Uint8Array([1])], 'clip.mp4', { type: 'video/mp4' });
    const dropEvent = createDragEvent('drop', { files: [droppedFile] });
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

    // Paste falls back to clipboardData.items when clipboardData.files is empty
    const itemPaste = new Event('paste', { cancelable: true });
    Object.defineProperty(itemPaste, 'clipboardData', {
      value: {
        files: [],
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => pastedImage }],
      },
    });
    window.dispatchEvent(itemPaste);
    expect(itemPaste.defaultPrevented).toBe(true);
    expect(onPasteFiles).toHaveBeenCalledWith([pastedImage]);

    // When canDropFiles() returns false, navigation is still prevented without emitting files or veil
    allowIntake = false;
    onDropFiles.mockClear();
    window.dispatchEvent(createDragEvent('dragenter'));
    await nextTick();
    expect(screen.queryByText('Drop file to open locally')).toBeNull();
    const blockedDrop = createDragEvent('drop', { files: [droppedFile] });
    window.dispatchEvent(blockedDrop);
    expect(blockedDrop.defaultPrevented).toBe(true);
    expect(onDropFiles).not.toHaveBeenCalled();

    // After unmount, listeners are removed
    allowIntake = true;
    view.unmount();
    const afterUnmountDrop = createDragEvent('drop', { files: [droppedFile] });
    window.dispatchEvent(afterUnmountDrop);
    expect(afterUnmountDrop.defaultPrevented).toBe(false);
    expect(onDropFiles).not.toHaveBeenCalled();
  });

  it('dismisses WindowDropVeil without double-firing when a child dropzone calls stopPropagation on drop', async () => {
    const onWindowDrop = vi.fn();
    const onLocalDrop = vi.fn();

    const Host = defineComponent({
      setup() {
        const { isWindowDragOver } = useWindowFileIntake({
          onDropFiles: onWindowDrop,
        });
        return () =>
          h('div', [
            h(
              'button',
              {
                type: 'button',
                onDrop: (event: Event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  onLocalDrop();
                },
              },
              'Local Zone',
            ),
            h(WindowDropVeil, { visible: isWindowDragOver.value }),
          ]);
      },
    });

    const view = render(Host);
    window.dispatchEvent(createDragEvent('dragenter'));
    expect(await screen.findByText('Drop file to open locally')).toBeTruthy();

    const droppedFile = new File([new Uint8Array([3])], 'local.png', { type: 'image/png' });
    view
      .getByRole('button', { name: 'Local Zone' })
      .dispatchEvent(createDragEvent('drop', { files: [droppedFile] }));
    await nextTick();

    expect(onLocalDrop).toHaveBeenCalledTimes(1);
    expect(onWindowDrop).not.toHaveBeenCalled();
    expect(screen.queryByText('Drop file to open locally')).toBeNull();
  });
});
