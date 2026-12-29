import { describe, expect, it } from 'vite-plus/test';
import { useToast } from './useToast.ts';

describe('useToast', () => {
  it('starts empty, updates message and tone, and increments trigger even on identical messages', () => {
    const toast = useToast();
    expect(toast.message.value).toBe('');
    expect(toast.tone.value).toBe('default');
    expect(toast.trigger.value).toBe(0);

    toast.show('Exported PDF', 'success');
    expect(toast.message.value).toBe('Exported PDF');
    expect(toast.tone.value).toBe('success');
    expect(toast.trigger.value).toBe(1);

    toast.show('Exported PDF', 'success');
    expect(toast.trigger.value).toBe(2);

    toast.show('Cancelled', 'warning');
    expect(toast.message.value).toBe('Cancelled');
    expect(toast.tone.value).toBe('warning');
    expect(toast.trigger.value).toBe(3);

    toast.dismiss();
    expect(toast.message.value).toBe('');
  });

  it('respects custom defaultTone', () => {
    const toast = useToast('success');
    toast.show('Copied');
    expect(toast.tone.value).toBe('success');
  });
});
