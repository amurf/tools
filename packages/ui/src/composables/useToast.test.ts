import { describe, expect, it } from 'vite-plus/test';
import { useToast } from './useToast.ts';

describe('useToast', () => {
  it('starts empty and updates message and tone on show/dismiss', () => {
    const toast = useToast();
    expect(toast.message.value).toBe('');
    expect(toast.tone.value).toBe('default');

    toast.show('Exported PDF', 'success');
    expect(toast.message.value).toBe('Exported PDF');
    expect(toast.tone.value).toBe('success');

    toast.show('Cancelled', 'warning');
    expect(toast.message.value).toBe('Cancelled');
    expect(toast.tone.value).toBe('warning');

    toast.dismiss();
    expect(toast.message.value).toBe('');
  });

  it('respects custom defaultTone', () => {
    const toast = useToast('success');
    toast.show('Copied');
    expect(toast.tone.value).toBe('success');
  });
});
