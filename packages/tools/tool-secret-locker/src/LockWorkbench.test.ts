import { cleanup, render, screen } from '@testing-library/vue';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import LockWorkbench from './LockWorkbench.vue';

afterEach(() => {
  cleanup();
});

function dispatchPaste(target: EventTarget, text: string): Event {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: {
      getData: (type: string) => (type === 'text/plain' ? text : ''),
    },
  });
  target.dispatchEvent(event);
  return event;
}

describe('LockWorkbench global paste handling', () => {
  it('does not hijack into Unlock mode when pasting a /lock# link inside the Lock secret textarea', async () => {
    render(LockWorkbench);

    const secretTextarea = screen.getByLabelText<HTMLTextAreaElement>('Secret text');
    secretTextarea.focus();

    const sampleLink = 'https://suite.tld/lock#AAAA_BBBB_CCCC_DDDD_EEEE_FFFF_1111_2222';
    const pasteEvent = dispatchPaste(secretTextarea, sampleLink);

    // Must NOT preventDefault or switch to Unlock mode
    expect(pasteEvent.defaultPrevented).toBe(false);
    expect(screen.getByRole('button', { name: 'Lock secret' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Unlock secret' })).toBeNull();

    // Pasting on a non-editable element (window / heading) SHOULD switch to Unlock mode
    const heading = screen.getByRole('heading', { level: 1 });
    const globalPaste = dispatchPaste(heading, sampleLink);
    expect(globalPaste.defaultPrevented).toBe(true);
    expect(await screen.findByRole('button', { name: 'Unlock secret' })).toBeTruthy();
  });
});
