import { cleanup, fireEvent, render, screen } from '@testing-library/vue';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import FileDropzone from './FileDropzone.vue';

afterEach(() => {
  cleanup();
});

describe('FileDropzone', () => {
  it('stays strictly local and never binds global window drop or paste listeners (even in compact mode)', () => {
    const view = render(FileDropzone, {
      props: {
        title: 'Add another image',
        compact: true,
      },
    });

    const file = new File([new Uint8Array([1, 2, 3])], 'a.png', { type: 'image/png' });
    const windowDrop = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(windowDrop, 'dataTransfer', {
      value: { types: ['Files'], files: [file] },
    });
    window.dispatchEvent(windowDrop);
    expect(windowDrop.defaultPrevented).toBe(false);
    expect(view.emitted().files).toBeUndefined();
  });

  it('emits picked files on local drop and respects disabled and multiple props', async () => {
    const view = render(FileDropzone, {
      props: {
        title: 'Drop image',
        multiple: false,
      },
    });

    const fileA = new File([new Uint8Array([1])], 'a.png', { type: 'image/png' });
    const fileB = new File([new Uint8Array([2])], 'b.png', { type: 'image/png' });
    const zone = screen.getByText('Drop image').closest('div');
    if (!zone) {
      throw new Error('Expected dropzone element');
    }

    await fireEvent.drop(zone, { dataTransfer: { files: [fileA, fileB] } });
    expect(view.emitted().files).toEqual([[[fileA]]]);

    await view.rerender({ title: 'Drop image', disabled: true });
    await fireEvent.drop(zone, { dataTransfer: { files: [fileB] } });
    expect(view.emitted().files).toHaveLength(1);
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
