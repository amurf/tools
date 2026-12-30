import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { BYTES_PER_MB, evaluateGuardrails, TOOLS_ORIGIN } from '@tools/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import LockWorkbench from './LockWorkbench.vue';
import { LOCK_GUARDRAIL_POLICY } from './useLockWorkbench.ts';

let autoResolveKdf = true;

class FakeArgon2Worker {
  terminated = false;
  private readonly target = new EventTarget();

  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    this.target.addEventListener(type, listener);
  }

  removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    this.target.removeEventListener(type, listener);
  }

  postMessage(payload: { passphrase?: string; salt?: Uint8Array }): void {
    if (!autoResolveKdf) return;
    queueMicrotask(() => {
      if (this.terminated) return;
      const key = new Uint8Array(32);
      const passBytes = new TextEncoder().encode(payload.passphrase ?? '');
      for (let i = 0; i < 32; i++) {
        key[i] =
          ((passBytes[i % Math.max(1, passBytes.length)] ?? 0) ^ (payload.salt?.[i % 16] ?? 0)) &
          0xff;
      }
      this.target.dispatchEvent(
        new MessageEvent('message', { data: { type: 'result', data: key } }),
      );
    });
  }

  terminate(): void {
    this.terminated = true;
  }
}

function restoreProp(target: object, key: PropertyKey, desc: PropertyDescriptor | undefined): void {
  if (desc) {
    Object.defineProperty(target, key, desc);
  } else {
    Reflect.deleteProperty(target, key);
  }
}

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

describe('LockWorkbench', () => {
  let origWorkerDescriptor: PropertyDescriptor | undefined;
  let origClipboardDescriptor: PropertyDescriptor | undefined;

  beforeEach(() => {
    autoResolveKdf = true;
    origWorkerDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
    origClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(globalThis, 'Worker', {
      configurable: true,
      value: FakeArgon2Worker,
    });
  });

  afterEach(() => {
    cleanup();
    if (window.location.hash) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    }
    restoreProp(globalThis, 'Worker', origWorkerDescriptor);
    restoreProp(navigator, 'clipboard', origClipboardDescriptor);
    vi.restoreAllMocks();
  });

  it('does not hijack into Unlock mode when pasting a /lock# link inside the Lock secret textarea', async () => {
    render(LockWorkbench);

    const secretTextarea = screen.getByLabelText<HTMLTextAreaElement>('Secret text');
    expect(secretTextarea.className).toContain('text-sm');
    expect(screen.getByRole('button', { name: 'Generate passphrase' }).className).toContain(
      'min-h-11',
    );
    secretTextarea.focus();

    const sampleLink = `${TOOLS_ORIGIN}/lock#AAAA_BBBB_CCCC_DDDD_EEEE_FFFF_1111_2222`;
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

    const unlockTextarea = screen.getByLabelText<HTMLTextAreaElement>(
      'Encrypted link or armored block',
    );
    expect(unlockTextarea.className).toContain('text-sm');
  });

  it('demotes submit buttons to outline while output is shown and omits the decorative AES-256-GCM badge', async () => {
    const user = userEvent.setup();
    render(LockWorkbench);

    const lockBtn = screen.getByRole('button', { name: 'Lock secret' });
    expect(lockBtn.className).toContain('bg-accent');

    await user.type(screen.getByLabelText('Secret text'), 'top-secret-42');
    await user.type(screen.getByLabelText('Passphrase'), 'correct-horse-battery');
    await user.click(lockBtn);

    const encryptedOutput = await screen.findByLabelText('Encrypted secret output');
    const shareUrl = encryptedOutput.textContent.trim();
    expect(shareUrl).toContain('/lock#');

    // Submit button demoted to outline; Copy link is sole primary CTA; crypto jargon omitted
    expect(lockBtn.className).toContain('bg-surface');
    expect(lockBtn.className).not.toContain('bg-accent');
    expect(screen.getByRole('button', { name: /copy link/i }).className).toContain('bg-accent');
    expect(screen.queryByText('AES-256-GCM')).toBeNull();
    expect(screen.queryByText(/Argon2id/i)).toBeNull();

    // Switch to Unlock and decrypt
    await user.click(screen.getByRole('button', { name: 'Unlock' }));
    const unlockBtn = screen.getByRole('button', { name: 'Unlock secret' });
    expect(unlockBtn.className).toContain('bg-accent');

    await fireEvent.update(screen.getByLabelText('Encrypted link or armored block'), shareUrl);
    await user.type(screen.getByLabelText('Passphrase'), 'correct-horse-battery');
    await user.click(unlockBtn);

    const decryptedOutput = await screen.findByLabelText('Decrypted secret output');
    expect(decryptedOutput.textContent.trim()).toBe('top-secret-42');

    // Unlock secret demoted to outline; Copy secret is sole primary CTA
    expect(unlockBtn.className).toContain('bg-surface');
    expect(unlockBtn.className).not.toContain('bg-accent');
    expect(screen.getByRole('button', { name: /copy secret/i }).className).toContain('bg-accent');

    // Clear / Wipe uses neutral (non-success) toast tone
    await user.click(screen.getByRole('button', { name: 'Clear / Wipe' }));
    const clearToast = await screen.findByText(/cleared all secret fields/i);
    expect(clearToast.closest('[role="status"]')?.className).toContain('ui-toast-default');
  });

  it('hides the Text | File (.enc) toggle when auto-opening a dropped .enc file and restores it on Clear / Wipe', async () => {
    const user = userEvent.setup();
    render(LockWorkbench);

    expect(screen.getByRole('radiogroup', { name: 'Secret Locker format' })).toBeTruthy();

    // Drop a .enc file onto window while in Text mode
    const encFile = new File([new Uint8Array([1, 2, 3, 4])], 'vault.txt.enc', {
      type: 'application/octet-stream',
    });
    const dropEvent = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(dropEvent, 'dataTransfer', {
      value: { files: [encFile] },
    });
    window.dispatchEvent(dropEvent);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Unlock file' })).toBeTruthy();
    });
    expect(screen.queryByRole('radiogroup', { name: 'Secret Locker format' })).toBeNull();

    // File size readout uses tabular-nums
    const fileTitle = screen.getByText(/vault\.txt\.enc/i);
    expect(fileTitle.closest('.tabular-nums')).toBeTruthy();

    // Clear / Wipe restores the Text | File (.enc) toggle
    await user.click(screen.getByRole('button', { name: 'Clear / Wipe' }));
    expect(screen.getByRole('radiogroup', { name: 'Secret Locker format' })).toBeTruthy();
  });

  it('uses non-success toast tones for cancellation and clipboard copy errors', async () => {
    autoResolveKdf = false;
    const user = userEvent.setup();
    render(LockWorkbench);

    await user.type(screen.getByLabelText('Secret text'), 'cancel-me');
    await user.type(screen.getByLabelText('Passphrase'), 'passphrase-1');
    await user.click(screen.getByRole('button', { name: 'Lock secret' }));

    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    const cancelToast = await screen.findByText('Operation cancelled.');
    expect(cancelToast.closest('[role="status"]')?.className).toContain('ui-toast-default');

    // Now resolve KDF and trigger clipboard failure
    autoResolveKdf = true;
    await user.click(screen.getByRole('button', { name: 'Lock secret' }));
    await screen.findByLabelText('Encrypted secret output');

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: vi.fn(async () => {
          throw new DOMException('Denied', 'NotAllowedError');
        }),
      },
    });

    await user.click(screen.getByRole('button', { name: /copy link/i }));
    const copyErrorToast = await screen.findByText(/copy blocked/i);
    const statusEl = copyErrorToast.closest('[role="status"]');
    expect(statusEl?.className).toContain('ui-toast-warning');
  });

  it('aborts cleanly without spawning a stale worker when cancelled before KDF starts, allowing immediate retry', async () => {
    let workerSpawnCount = 0;
    class CountingArgon2Worker extends FakeArgon2Worker {
      constructor() {
        super();
        workerSpawnCount += 1;
      }
    }
    Object.defineProperty(globalThis, 'Worker', {
      configurable: true,
      value: CountingArgon2Worker,
    });

    // Gate CompressionStream for the first text-lock attempt so Cancel deterministically fires pre-worker
    const OrigCompressionStream = globalThis.CompressionStream;
    let releaseFirstCompression!: () => void;
    let compressionCalls = 0;
    class GatedCompressionStream {
      readonly readable: ReadableStream<Uint8Array<ArrayBuffer>>;
      readonly writable: WritableStream<BufferSource>;
      constructor(format: CompressionFormat) {
        const inner = new OrigCompressionStream(format);
        compressionCalls += 1;
        if (compressionCalls === 1) {
          const gate = new Promise<void>((resolve) => {
            releaseFirstCompression = resolve;
          });
          const delay = new TransformStream<BufferSource, BufferSource>({
            async transform(chunk, controller) {
              await gate;
              controller.enqueue(chunk);
            },
          });
          this.writable = delay.writable;
          this.readable = delay.readable.pipeThrough(inner);
        } else {
          this.writable = inner.writable;
          this.readable = inner.readable;
        }
      }
    }
    const origCompressionDescriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      'CompressionStream',
    );
    Object.defineProperty(globalThis, 'CompressionStream', {
      configurable: true,
      value: GatedCompressionStream,
    });

    try {
      const user = userEvent.setup();
      render(LockWorkbench);

      await user.type(screen.getByLabelText('Secret text'), 'pre-worker-cancel');
      await user.type(screen.getByLabelText('Passphrase'), 'passphrase-race');

      // Start first lock (stalled in compressPayload before kdfRunner.deriveKey)
      await user.click(screen.getByRole('button', { name: 'Lock secret' }));
      await user.click(await screen.findByRole('button', { name: 'Cancel' }));
      await screen.findByText('Operation cancelled.');

      // Release the stale compression stream — it must NOT spawn a worker or corrupt state
      autoResolveKdf = false;
      releaseFirstCompression();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(workerSpawnCount).toBe(0);

      // Immediate retry must succeed cleanly with zero KDF_UNAVAILABLE error
      autoResolveKdf = true;
      await user.click(screen.getByRole('button', { name: 'Lock secret' }));
      const output = await screen.findByLabelText('Encrypted secret output');
      expect(output.textContent.trim()).toContain('/lock#');
      expect(workerSpawnCount).toBe(1);
      expect(screen.queryByRole('alert')).toBeNull();
    } finally {
      restoreProp(globalThis, 'CompressionStream', origCompressionDescriptor);
    }
  });

  it('evaluates LOCK_GUARDRAIL_POLICY file-size thresholds and exact messages', () => {
    const mobile = { isMobile: true, isIosSafari: true };
    const desktop = { isMobile: false, isIosSafari: false };

    const mobileOk = evaluateGuardrails(LOCK_GUARDRAIL_POLICY, {
      device: mobile,
      totalBytes: 50 * BYTES_PER_MB,
    });
    expect(mobileOk.hasSoftWarning).toBe(false);

    const mobileWarn = evaluateGuardrails(LOCK_GUARDRAIL_POLICY, {
      device: mobile,
      totalBytes: 51 * BYTES_PER_MB,
    });
    expect(mobileWarn.softWarnings).toEqual([
      {
        code: 'LOCK_FILE_SIZE',
        message: 'Large encrypted file (> 50 MB) may require substantial memory on this device.',
      },
    ]);

    const desktopWarn = evaluateGuardrails(LOCK_GUARDRAIL_POLICY, {
      device: desktop,
      totalBytes: 201 * BYTES_PER_MB,
    });
    expect(desktopWarn.softWarnings).toEqual([
      {
        code: 'LOCK_FILE_SIZE',
        message: 'Large encrypted file (> 200 MB) may require substantial memory on this device.',
      },
    ]);
  });

  it('preserves window.location.hash on wrong passphrase, scrubs it on successful text unlock, and scrubs it on dispose', async () => {
    const user = userEvent.setup();

    // First generate a valid #fragment payload using the fake worker
    const first = render(LockWorkbench);
    await user.type(screen.getByLabelText('Secret text'), 'fragment-secret-value');
    await user.type(screen.getByLabelText('Passphrase'), 'right-passphrase-1');
    await user.click(screen.getByRole('button', { name: 'Lock secret' }));
    const shareUrl = (await screen.findByLabelText('Encrypted secret output')).textContent.trim();
    const fragment = shareUrl.slice(shareUrl.indexOf('#'));
    expect(fragment.length).toBeGreaterThan(20);
    first.unmount();

    // Load /lock#<payload> into window.location.hash and mount
    window.history.replaceState(null, '', `/lock${fragment}`);
    const second = render(LockWorkbench);
    expect(await screen.findByRole('button', { name: 'Unlock secret' })).toBeTruthy();
    expect(window.location.hash).toBe(fragment);

    // Wrong passphrase must preserve window.location.hash so refresh still works
    await user.type(screen.getByLabelText('Passphrase'), 'wrong-passphrase');
    await user.click(screen.getByRole('button', { name: 'Unlock secret' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(window.location.hash).toBe(fragment);

    // Correct passphrase must unlock AND immediately scrub window.location.hash
    const passInput = screen.getByLabelText('Passphrase');
    await user.clear(passInput);
    await user.type(passInput, 'right-passphrase-1');
    await user.click(screen.getByRole('button', { name: 'Unlock secret' }));
    const decrypted = await screen.findByLabelText('Decrypted secret output');
    expect(decrypted.textContent.trim()).toBe('fragment-secret-value');
    expect(window.location.hash).toBe('');
    second.unmount();

    // Mounting with a #fragment and unmounting (dispose) without unlocking must scrub window.location.hash
    window.history.replaceState(null, '', `/lock${fragment}`);
    const third = render(LockWorkbench);
    expect(await screen.findByRole('button', { name: 'Unlock secret' })).toBeTruthy();
    expect(window.location.hash).toBe(fragment);
    third.unmount();
    expect(window.location.hash).toBe('');
  });
});
