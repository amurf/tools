import { computed, nextTick, onMounted, ref, shallowRef } from 'vue';
import {
  BYTES_PER_MB,
  copyTextToClipboard,
  TOOLS_ORIGIN,
  toExactArrayBuffer,
  triggerBrowserDownload,
  type GuardrailPolicy,
} from '@tools/core';
import {
  cmdKeyShortcut,
  escapeKeyShortcut,
  isEditableTarget,
  useKeyboardShortcuts,
  useWorkbenchBase,
  type SegmentedOption,
  type ShortcutDisplayItem,
  type WorkbenchBaseController,
} from '@tools/ui';
import {
  ARMOR_BEGIN,
  decryptFileSecret,
  decryptTextSecret,
  encryptFileSecret,
  encryptTextSecret,
  extractEncodedPayload,
  LOCK_FRAGMENT_MAX_BYTES,
  SecretLockerError,
} from './envelope.ts';
import { createArgon2KeyRunner } from './kdf.ts';
import { generateMemorablePassphrase } from './passphrase.ts';

export const LOCK_GUARDRAIL_POLICY: GuardrailPolicy = {
  rules: [
    {
      code: 'LOCK_FILE_SIZE',
      metric: 'totalBytes',
      mobileLimit: 50 * BYTES_PER_MB,
      desktopLimit: 200 * BYTES_PER_MB,
      formatMessage: (_limit, isMobile) =>
        `Large encrypted file (> ${isMobile ? '50 MB' : '200 MB'}) may require substantial memory on this device.`,
    },
  ],
};

export const LOCK_TARGET_OPTIONS: readonly SegmentedOption[] = [
  { value: 'text', label: 'Text' },
  { value: 'file', label: 'File (.enc)' },
];

export const LOCK_SHORTCUTS: readonly ShortcutDisplayItem[] = [
  { keys: '⌘/Ctrl + C', label: 'Copy output or secret' },
  { keys: 'Esc', label: 'Close popover / cancel' },
  { keys: '?', label: 'Toggle shortcuts' },
];

export interface ExportedFileArtifact {
  readonly url: string;
  readonly name: string;
  readonly shareFile: File | null;
}

export interface LockWorkbenchFocusOptions {
  readonly onFocusTextUnlockPassphrase?: () => void;
  readonly onFocusFileUnlockPassphrase?: () => void;
}

const textEncoder = new TextEncoder();

function scrubLocationHash(): void {
  if (typeof window !== 'undefined' && window.location.hash) {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  }
}

export function useLockWorkbench(options: LockWorkbenchFocusOptions = {}) {
  const base: WorkbenchBaseController = useWorkbenchBase({
    toolId: 'lock',
    guardrailPolicy: LOCK_GUARDRAIL_POLICY,
    defaultStatus: 'Encrypting…',
    toastTone: 'default',
    intake: {
      multiple: false,
      canDropFiles: () => !base.processing.value,
      onDropFiles: (files) => handleFilePicked(files),
    },
  });

  const kdfRunner = base.session.manageWorker(createArgon2KeyRunner());

  const mode = ref<'lock' | 'unlock'>('lock');
  const targetKind = ref<'text' | 'file'>('text');
  const isFragmentAutoUnlock = ref(false);
  const isFileAutoUnlock = ref(false);

  const plaintext = ref('');
  const passphrase = ref('');
  const lockedOutput = ref('');
  const lockedOutputKind = ref<'fragment' | 'armored' | null>(null);
  const unlockInput = ref('');
  const unlockPassphrase = ref('');
  const decryptedText = ref('');

  const selectedFile = shallowRef<File | null>(null);
  const artifacts = shallowRef<Record<'lock' | 'unlock', ExportedFileArtifact | null>>({
    lock: null,
    unlock: null,
  });
  const showRetryKdf = ref(false);
  let workSeq = 0;

  const clearStatus = (): void => {
    base.clearError();
    showRetryKdf.value = false;
  };

  function handleLockerError(error: unknown, fallbackCode: string): void {
    if (error instanceof SecretLockerError) {
      if (error.code === 'CANCELLED') return;
      base.setError(error.message, error.code, false);
      showRetryKdf.value = error.code === 'KDF_UNAVAILABLE';
      return;
    }
    base.setError(
      'Unexpected encryption error. You can copy scrubbed diagnostics below.',
      fallbackCode,
      true,
    );
  }

  async function runCancellableWork(
    label: string,
    fallbackCode: string,
    work: (deriveKey: typeof kdfRunner.deriveKey, isStale: () => boolean) => Promise<void>,
    onError?: () => void,
  ): Promise<void> {
    const mySeq = ++workSeq;
    const isStale = (): boolean => mySeq !== workSeq;
    const guardedDeriveKey: typeof kdfRunner.deriveKey = async (pass, salt, params) => {
      if (isStale()) throw new SecretLockerError('CANCELLED', 'Operation cancelled.');
      const key = await kdfRunner.deriveKey(pass, salt, params);
      if (isStale()) throw new SecretLockerError('CANCELLED', 'Operation cancelled.');
      return key;
    };
    base.processing.value = true;
    base.statusLabel.value = label;
    try {
      await work(guardedDeriveKey, isStale);
    } catch (error: unknown) {
      if (isStale()) return;
      onError?.();
      handleLockerError(error, fallbackCode);
    } finally {
      if (!isStale()) base.processing.value = false;
    }
  }

  const headerSubtitle = computed(() => {
    if (isFragmentAutoUnlock.value) return 'Enter the passphrase to decrypt this link locally.';
    if (isFileAutoUnlock.value) return 'Enter the passphrase to decrypt this .enc file locally.';
    return 'Encrypt text into shareable links or lock local files with a passphrase.';
  });
  const cardTitle = computed(
    () =>
      `${mode.value === 'unlock' ? 'Unlock' : 'Lock'} ${targetKind.value === 'file' ? 'file (.enc)' : 'secret'}`,
  );
  const plaintextByteCount = computed(() => textEncoder.encode(plaintext.value).byteLength);
  const willUseArmoredBlock = computed(() => plaintextByteCount.value > LOCK_FRAGMENT_MAX_BYTES);
  const fileArtifact = computed(() => artifacts.value[mode.value]);
  const activeCopyableText = computed(() =>
    targetKind.value === 'text'
      ? mode.value === 'lock'
        ? lockedOutput.value
        : decryptedText.value
      : '',
  );
  const hasFeedback = computed(
    () =>
      base.processing.value ||
      Boolean(base.errorMessage.value) ||
      base.showDiagnostics.value ||
      (targetKind.value === 'file' &&
        base.guardrails.warnings.value.length > 0 &&
        !base.guardrails.overrideAccepted.value),
  );

  function setMode(next: string): void {
    if (next !== 'lock' && next !== 'unlock') return;
    mode.value = next;
    if (next === 'lock') {
      isFragmentAutoUnlock.value = false;
      isFileAutoUnlock.value = false;
    }
    base.errorMessage.value = '';
    showRetryKdf.value = false;
  }

  function setTargetKind(next: string): void {
    if (next !== 'text' && next !== 'file') return;
    targetKind.value = next;
    base.errorMessage.value = '';
    showRetryKdf.value = false;
  }

  function handleGeneratePassphrase(): void {
    passphrase.value = generateMemorablePassphrase();
    base.toast.show('Generated local passphrase.', 'success');
  }

  function resetFileExports(): void {
    if (artifacts.value.lock) base.session.urls.revoke(artifacts.value.lock.url);
    if (artifacts.value.unlock) base.session.urls.revoke(artifacts.value.unlock.url);
    artifacts.value = { lock: null, unlock: null };
  }

  function handleFilePicked(files: File[]): void {
    const file = files[0];
    if (!file) return;
    resetFileExports();
    selectedFile.value = file;
    base.errorMessage.value = '';
    showRetryKdf.value = false;
    targetKind.value = 'file';
    base.guardrails.evaluate({ totalBytes: file.size });

    if (file.name.toLowerCase().endsWith('.enc')) {
      mode.value = 'unlock';
      isFileAutoUnlock.value = true;
      unlockPassphrase.value = '';
      void nextTick().then(() => options.onFocusFileUnlockPassphrase?.());
    } else {
      mode.value = 'lock';
      isFileAutoUnlock.value = false;
    }
  }

  async function handleLockText(): Promise<void> {
    clearStatus();
    if (!plaintext.value.trim()) {
      base.errorMessage.value = 'Enter the secret text you want to lock.';
      return;
    }
    if (!passphrase.value) {
      base.errorMessage.value = 'Enter or generate a passphrase first.';
      return;
    }
    await runCancellableWork('Encrypting text…', 'CRYPTO_LOCK_FAILED', async (deriveKey, stale) => {
      const res = await encryptTextSecret(plaintext.value, passphrase.value, deriveKey);
      if (stale()) return;
      lockedOutputKind.value = res.mode;
      const origin = typeof window !== 'undefined' ? window.location.origin : TOOLS_ORIGIN;
      lockedOutput.value =
        res.mode === 'armored' ? res.armoredBlock : `${origin}${base.tool.route}#${res.base64url}`;
      base.session.markDirty();
    });
  }

  async function handleUnlockText(): Promise<void> {
    clearStatus();
    if (!unlockInput.value.trim()) {
      base.errorMessage.value = 'Paste a #fragment link or armored secret block.';
      return;
    }
    if (!unlockPassphrase.value) {
      base.errorMessage.value = 'Enter the passphrase to unlock.';
      return;
    }
    await runCancellableWork(
      'Unlocking text…',
      'CRYPTO_UNLOCK_FAILED',
      async (deriveKey, stale) => {
        const res = await decryptTextSecret(unlockInput.value, unlockPassphrase.value, deriveKey);
        if (!stale()) {
          decryptedText.value = res;
          scrubLocationHash();
        }
      },
      () => {
        decryptedText.value = '';
      },
    );
  }

  function publishFileDownload(
    bytes: Uint8Array,
    filename: string,
    slot: 'lock' | 'unlock',
    shareMime = 'application/octet-stream',
  ): void {
    const exact = toExactArrayBuffer(bytes);
    const url = base.session.urls.create(new Blob([exact], { type: 'application/octet-stream' }));
    const shareFile = new File([new Blob([exact], { type: shareMime })], filename, {
      type: shareMime,
    });
    artifacts.value = { ...artifacts.value, [slot]: { url, name: filename, shareFile } };
    triggerBrowserDownload(url, filename);
    base.toast.show(`Downloaded ${filename}.`, 'success');
  }

  async function handleSubmitFile(): Promise<void> {
    clearStatus();
    const isLock = mode.value === 'lock';
    const file = selectedFile.value;
    const pass = isLock ? passphrase.value : unlockPassphrase.value;
    if (!file) {
      base.errorMessage.value = isLock
        ? 'Choose or drop a local file to encrypt.'
        : 'Choose or drop an encrypted .enc file.';
      return;
    }
    if (base.guardrails.isBlocked.value) {
      base.errorMessage.value = 'Acknowledge the large file warning above to continue.';
      return;
    }
    if (!pass) {
      base.errorMessage.value = isLock
        ? 'Enter or generate a passphrase first.'
        : 'Enter the passphrase to unlock.';
      return;
    }

    resetFileExports();
    await runCancellableWork(
      isLock ? 'Encrypting file…' : 'Unlocking file…',
      isLock ? 'CRYPTO_FILE_LOCK_FAILED' : 'CRYPTO_FILE_UNLOCK_FAILED',
      async (deriveKey, stale) => {
        const rawBytes = new Uint8Array(await file.arrayBuffer());
        let outBytes: Uint8Array | null = null;
        try {
          if (stale()) return;
          if (isLock) {
            const res = await encryptFileSecret(
              { name: file.name, mime: file.type || 'application/octet-stream', bytes: rawBytes },
              pass,
              deriveKey,
            );
            outBytes = res.bytes;
            if (stale()) return;
            base.session.markClean();
            publishFileDownload(res.bytes, res.outputFilename, 'lock');
          } else {
            const res = await decryptFileSecret(rawBytes, pass, deriveKey);
            outBytes = res.bytes;
            if (stale()) return;
            publishFileDownload(
              res.bytes,
              res.filename,
              'unlock',
              res.mime || 'application/octet-stream',
            );
          }
        } finally {
          rawBytes.fill(0);
          outBytes?.fill(0);
        }
      },
    );
  }

  function handleCancelWork(): void {
    workSeq += 1;
    kdfRunner.cancel();
    base.processing.value = false;
    base.toast.show('Operation cancelled.', 'default');
  }

  const handleRetry = (): void => {
    void (targetKind.value === 'file'
      ? handleSubmitFile()
      : mode.value === 'lock'
        ? handleLockText()
        : handleUnlockText());
  };

  function handleUnlockInputChange(next: string): void {
    unlockInput.value = next;
    if (extractEncodedPayload(next)) {
      void nextTick().then(() => options.onFocusTextUnlockPassphrase?.());
    }
  }

  function handleClearWipe(): void {
    workSeq += 1;
    plaintext.value = '';
    passphrase.value = '';
    lockedOutput.value = '';
    lockedOutputKind.value = null;
    unlockInput.value = '';
    unlockPassphrase.value = '';
    decryptedText.value = '';
    selectedFile.value = null;
    isFragmentAutoUnlock.value = false;
    isFileAutoUnlock.value = false;
    artifacts.value = { lock: null, unlock: null };
    showRetryKdf.value = false;
    base.resetBase();
    scrubLocationHash();
    base.toast.show('Cleared all secret fields, files, and URL fragment.', 'default');
  }

  const handleCopyError = (): void => base.toast.show('Copy blocked by browser.', 'warning');
  const handleEncryptedCopied = (): void => {
    base.session.markClean();
    base.toast.show('Encrypted secret copied.', 'success');
  };
  const handleDecryptedCopied = (): void => base.toast.show('Decrypted secret copied.', 'success');

  useKeyboardShortcuts(() => [
    base.shortcutsToggleDef(),
    escapeKeyShortcut(() => {
      if (base.processing.value) handleCancelWork();
      else if (base.showShortcuts.value) base.showShortcuts.value = false;
      else if (base.errorMessage.value) base.errorMessage.value = '';
    }, 'Close popover / cancel'),
    {
      ...cmdKeyShortcut('copy-result', 'c', 'Copy result', () => {
        if (!activeCopyableText.value) return;
        void copyTextToClipboard(activeCopyableText.value).then((ok) => {
          if (ok) {
            base.session.markClean();
            base.toast.show('Copied to clipboard.', 'success');
          } else handleCopyError();
        });
      }),
      requireEmptySelection: true,
    },
  ]);

  function enterTextUnlock(payload: string, fragmentAuto: boolean): void {
    targetKind.value = 'text';
    mode.value = 'unlock';
    isFragmentAutoUnlock.value = fragmentAuto;
    isFileAutoUnlock.value = false;
    unlockInput.value = payload;
    unlockPassphrase.value = '';
    decryptedText.value = '';
    base.errorMessage.value = '';
    void nextTick().then(() => options.onFocusTextUnlockPassphrase?.());
  }

  function applyHashPayload(): void {
    if (typeof window === 'undefined') return;
    const hash = window.location.hash;
    if (hash.length > 1 && extractEncodedPayload(hash)) enterTextUnlock(hash, true);
  }

  function handleGlobalPaste(event: ClipboardEvent): void {
    const isUnlockInput =
      targetKind.value === 'text' &&
      mode.value === 'unlock' &&
      event.target instanceof HTMLTextAreaElement;
    if (isEditableTarget(event.target) && !isUnlockInput) return;

    const pastedText = event.clipboardData?.getData('text/plain') ?? '';
    const isArmoredOrLink =
      pastedText.includes(ARMOR_BEGIN) || pastedText.includes(`${base.tool.route}#`);
    if (!pastedText || !isArmoredOrLink || !extractEncodedPayload(pastedText)) return;

    event.preventDefault();
    enterTextUnlock(pastedText.trim(), false);
  }

  onMounted(() => {
    applyHashPayload();
    if (typeof window !== 'undefined') {
      window.addEventListener('hashchange', applyHashPayload);
      window.addEventListener('paste', handleGlobalPaste);
      base.session.onDispose(() => {
        window.removeEventListener('hashchange', applyHashPayload);
        window.removeEventListener('paste', handleGlobalPaste);
        scrubLocationHash();
      });
    }
  });

  return {
    ...base,
    targetOptions: LOCK_TARGET_OPTIONS,
    shortcutsList: LOCK_SHORTCUTS,
    mode,
    targetKind,
    isFragmentAutoUnlock,
    isFileAutoUnlock,
    plaintext,
    passphrase,
    lockedOutput,
    lockedOutputKind,
    unlockInput,
    unlockPassphrase,
    decryptedText,
    selectedFile,
    fileArtifact,
    showRetryKdf,
    headerSubtitle,
    cardTitle,
    plaintextByteCount,
    willUseArmoredBlock,
    hasFeedback,
    clearStatus,
    handleCopyError,
    handleEncryptedCopied,
    handleDecryptedCopied,
    setMode,
    setTargetKind,
    handleGeneratePassphrase,
    handleFilePicked,
    handleLockText,
    handleUnlockText,
    handleSubmitFile,
    handleCancelWork,
    handleRetry,
    handleUnlockInputChange,
    handleClearWipe,
  };
}

export type LockWorkbenchController = ReturnType<typeof useLockWorkbench>;
