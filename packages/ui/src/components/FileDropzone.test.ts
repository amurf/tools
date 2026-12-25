import { nextTick } from 'vue';
import { cleanup, render, screen } from '@testing-library/vue';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import FileDropzone from './FileDropzone.vue';

afterEach(() => {
  cleanup();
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

describe('FileDropzone', () => {
  it('always calls preventDefault on window dragover/drop even when disabled, without emitting files', async () => {
    const view = render(FileDropzone, {
      props: {
        disabled: true,
        title: 'Drop image',
      },
    });

    const file = new File([new Uint8Array([1, 2, 3])], 'a.png', { type: 'image/png' });
    const dragOver = createDragEvent('dragover', { files: [file] });
    window.dispatchEvent(dragOver);
    expect(dragOver.defaultPrevented).toBe(true);

    const drop = createDragEvent('drop', { files: [file] });
    window.dispatchEvent(drop);
    expect(drop.defaultPrevented).toBe(true);
    expect(view.emitted().files).toBeUndefined();
  });

  it('clears the full-window drag veil on dragleave with relatedTarget=null, window blur, and dragend', async () => {
    render(FileDropzone, {
      props: { title: 'Drop image' },
    });

    // Enter twice, then leave window (relatedTarget === null)
    window.dispatchEvent(createDragEvent('dragenter'));
    window.dispatchEvent(createDragEvent('dragenter'));
    expect(await screen.findByText('Drop file to open locally')).toBeTruthy();

    window.dispatchEvent(createDragEvent('dragleave', { relatedTarget: null }));
    await nextTick();
    expect(screen.queryByText('Drop file to open locally')).toBeNull();

    // Enter again, then window blur clears veil
    window.dispatchEvent(createDragEvent('dragenter'));
    expect(await screen.findByText('Drop file to open locally')).toBeTruthy();
    window.dispatchEvent(new Event('blur'));
    await nextTick();
    expect(screen.queryByText('Drop file to open locally')).toBeNull();

    // Enter again, then dragend clears veil
    window.dispatchEvent(createDragEvent('dragenter'));
    expect(await screen.findByText('Drop file to open locally')).toBeTruthy();
    window.dispatchEvent(new Event('dragend'));
    await nextTick();
    expect(screen.queryByText('Drop file to open locally')).toBeNull();
  });

  it('ignores paste events inside editable fields and falls back to clipboardData.items for images', async () => {
    const view = render(FileDropzone, {
      props: {
        title: 'Drop image',
        enablePaste: true,
      },
    });

    const file = new File([new Uint8Array([1, 2, 3])], 'pasted.png', { type: 'image/png' });

    // Paste inside a textarea must be ignored
    const textarea = document.createElement('textarea');
    document.body.appendChild(textarea);
    try {
      const editablePaste = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(editablePaste, 'clipboardData', {
        value: { files: [file], items: [] },
      });
      textarea.dispatchEvent(editablePaste);
      expect(view.emitted().files).toBeUndefined();
    } finally {
      textarea.remove();
    }

    // Paste on document body with empty clipboardData.files falls back to clipboardData.items
    const itemPaste = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(itemPaste, 'clipboardData', {
      value: {
        files: [],
        items: [
          {
            kind: 'file',
            type: 'image/png',
            getAsFile: () => file,
          },
        ],
      },
    });
    window.dispatchEvent(itemPaste);
    expect(view.emitted().files).toHaveLength(1);
    expect(view.emitted().files?.[0]).toEqual([[file]]);
  });

  it('supports custom or empty footnote so tools never duplicate the local-privacy cue', async () => {
    const view = render(FileDropzone, {
      props: { title: 'Drop image' },
    });
    expect(screen.getByText('Stays on your device · Zero uploads')).toBeTruthy();

    await view.rerender({
      title: 'Drop image',
      footnote: 'Stays on your device · Zero uploads · Zero EXIF',
    });
    expect(screen.getByText('Stays on your device · Zero uploads · Zero EXIF')).toBeTruthy();

    await view.rerender({
      title: 'Drop image',
      footnote: '',
    });
    expect(screen.queryByText(/Stays on your device/i)).toBeNull();
  });
});
