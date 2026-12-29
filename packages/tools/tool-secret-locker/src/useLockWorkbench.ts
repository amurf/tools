import { computed, nextTick, onMounted, ref, shallowRef } from 'vue';
import {
  BYTES_PER_MB,
  copyTextToClipboard,
  detectDeviceProfile,
  evaluateGuardrails,
  getToolById,
  LOCK_FRAGMENT_MAX_BYTES,
  toExactArrayBuffer,
  triggerBrowserDownload,
  type GuardrailPolicy,
  type GuardrailWarning,
} from '@suite/core';
import {
  isEditableTarget,
  isPrimaryModifier,
  useKeyboardShortcuts,
  useToast,
  useToolSession,
  type SegmentedOption,
  type ShortcutDisplayItem,
} from '@suite/ui';
import {
  decryptFileSecret,
  decryptTextSecret,
  encryptFileSecret,
  encryptTextSecret,
  extractEncodedPayload,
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
  armoredFragmentLimitBytes: LOCK_FRAGMENT_MAX_BYTES,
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

export interface LockWorkbenchFocusOptions {
  readonly onFocusTextUnlockPassphrase?: () => void;
  readonly onFocusFileUnlockPassphrase?: () => void;
}

export function useLockWorkbench(options: LockWorkbenchFocusOptions = {}) {
  const tool = getToolById('lock');
  const session = useToolSession();
  const toast = useToast('default');
  const kdfRunner = createArgon2KeyRunner();
  session.manageWorker(kdfRunner);

  const mode = ref<'lock' | 'unlock'>('lock');
  const targetKind = ref<'text' | 'file'>('text');
  const isFragmentAutoUnlock = ref(false);
  const isFileAutoUnlock = ref(false);

  // Text state
  const plaintext = ref('');
  const passphrase = ref('');
  const lockedOutput = ref('');
  const lockedOutputKind = ref<'fragment' | 'armored' | null>(null);
  const unlockInput = ref('');
  const unlockPassphrase = ref('');
  const decryptedText = ref('');

  // File (.enc) state
  const selectedFile = shallowRef<File | null>(null);
  const fileGuardrailWarnings = ref<readonly GuardrailWarning[]>([]);
  const fileGuardrailAccepted = ref(false);
  const encryptedFileUrl = ref('');
  const encryptedFileName = ref('');
  const encryptedShareFile = shallowRef<File | null>(null);
  const decryptedFileUrl = ref('');
  const decryptedFileName = ref('');
  const decryptedShareFile = shallowRef<File | null>(null);

  // Shared status state
  const busy = ref(false);
  const statusLabel = ref('Deriving Argon2id key…');
  const errorMessage = ref('');
  const errorCode = ref('');
  const showRetryKdf = ref(false);
  const showDiagnostics = ref(false);
  const showShortcuts = ref(false);
  let workSeq = 0;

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
    busy.value = true;
    statusLabel.value = label;
    try {
      await work(guardedDeriveKey, isStale);
    } catch (error: unknown) {
      if (isStale()) return;
      onError?.();
      handleLockerError(error, fallbackCode);
    } finally {
      if (!isStale()) busy.value = false;
    }
  }

  function clearStatus(): void {
    errorMessage.value = '';
    errorCode.value = '';
    showRetryKdf.value = false;
    showDiagnostics.value = false;
  }

  function handleCopyError(): void {
    toast.show('Copy blocked by browser.', 'warning');
  }

  function handleEncryptedCopied(): void {
    session.markClean();
    toast.show('Encrypted secret copied.', 'success');
  }

  function handleDecryptedCopied(): void {
    toast.show('Decrypted secret copied.', 'success');
  }

  const headerSubtitle = computed(() => {
    if (isFragmentAutoUnlock.value) return 'Enter the passphrase to decrypt this link locally.';
    if (isFileAutoUnlock.value) return 'Enter the passphrase to decrypt this .enc file locally.';
    return 'Encrypt text links or local files with Argon2id.';
  });

  const cardTitle = computed(() => {
    if (mode.value === 'unlock') {
      return targetKind.value === 'file' ? 'Unlock file (.enc)' : 'Unlock secret';
    }
    return targetKind.value === 'file' ? 'Lock file (.enc)' : 'Lock secret';
  });

  const plaintextByteCount = computed(() => new TextEncoder().encode(plaintext.value).byteLength);
  const willUseArmoredBlock = computed(() => plaintextByteCount.value > LOCK_FRAGMENT_MAX_BYTES);

  const fileBlockedByGuardrail = computed(
    () => fileGuardrailWarnings.value.length > 0 && !fileGuardrailAccepted.value,
  );

  const activeCopyableText = computed(() => {
    if (targetKind.value !== 'text') return '';
    return mode.value === 'lock' ? lockedOutput.value : decryptedText.value;
  });

  function setMode(next: string): void {
    if (next !== 'lock' && next !== 'unlock') return;
    mode.value = next;
    if (next === 'lock') {
      isFragmentAutoUnlock.value = false;
      isFileAutoUnlock.value = false;
    }
    errorMessage.value = '';
    showRetryKdf.value = false;
  }

  function setTargetKind(next: string): void {
    if (next !== 'text' && next !== 'file') return;
    targetKind.value = next;
    errorMessage.value = '';
    showRetryKdf.value = false;
  }

  function handleGeneratePassphrase(): void {
    passphrase.value = generateMemorablePassphrase();
    toast.show('Generated local passphrase.', 'success');
  }

  function resetFileExports(): void {
    if (encryptedFileUrl.value) {
      session.urls.revoke(encryptedFileUrl.value);
      encryptedFileUrl.value = '';
    }
    if (decryptedFileUrl.value) {
      session.urls.revoke(decryptedFileUrl.value);
      decryptedFileUrl.value = '';
    }
    encryptedFileName.value = '';
    encryptedShareFile.value = null;
    decryptedFileName.value = '';
    decryptedShareFile.value = null;
  }

  function handleFilePicked(files: File[]): void {
    const file = files[0];
    if (!file) return;

    resetFileExports();
    selectedFile.value = file;
    errorMessage.value = '';
    showRetryKdf.value = false;
    targetKind.value = 'file';

    const result = evaluateGuardrails(LOCK_GUARDRAIL_POLICY, {
      device: detectDeviceProfile(),
      totalBytes: file.size,
    });
    fileGuardrailWarnings.value = result.softWarnings;
    fileGuardrailAccepted.value = !result.hasSoftWarning;

    if (file.name.toLowerCase().endsWith('.enc')) {
      mode.value = 'unlock';
      isFileAutoUnlock.value = true;
      unlockPassphrase.value = '';
      void nextTick().then(() => {
        options.onFocusFileUnlockPassphrase?.();
      });
    } else {
      mode.value = 'lock';
      isFileAutoUnlock.value = false;
    }
  }

  async function handleLockText(): Promise<void> {
    clearStatus();
    if (!plaintext.value.trim()) {
      errorMessage.value = 'Enter the secret text you want to lock.';
      return;
    }
    if (!passphrase.value) {
      errorMessage.value = 'Enter or generate a passphrase first.';
      return;
    }
    await runCancellableWork(
      'Deriving Argon2id key & encrypting text…',
      'CRYPTO_LOCK_FAILED',
      async (deriveKey, isStale) => {
        const result = await encryptTextSecret(plaintext.value, passphrase.value, deriveKey);
        if (isStale()) return;
        lockedOutputKind.value = result.mode;
        const origin = typeof window !== 'undefined' ? window.location.origin : 'https://suite.tld';
        lockedOutput.value =
          result.mode === 'armored'
            ? result.armoredBlock
            : `${origin}${tool.route}#${result.base64url}`;
        session.markDirty();
      },
    );
  }

  async function handleUnlockText(): Promise<void> {
    clearStatus();
    if (!unlockInput.value.trim()) {
      errorMessage.value = 'Paste a #fragment link or armored secret block.';
      return;
    }
    if (!unlockPassphrase.value) {
      errorMessage.value = 'Enter the passphrase to unlock.';
      return;
    }
    await runCancellableWork(
      'Deriving Argon2id key & unlocking text…',
      'CRYPTO_UNLOCK_FAILED',
      async (deriveKey, isStale) => {
        const result = await decryptTextSecret(
          unlockInput.value,
          unlockPassphrase.value,
          deriveKey,
        );
        if (!isStale()) decryptedText.value = result;
      },
      () => {
        decryptedText.value = '';
      },
    );
  }

  function publishFileDownload(
    bytes: Uint8Array,
    filename: string,
    kind: 'encrypted' | 'decrypted',
    shareMime = 'application/octet-stream',
  ): void {
    const exact = toExactArrayBuffer(bytes);
    const url = session.urls.create(new Blob([exact], { type: 'application/octet-stream' }));
    const file = new File([new Blob([exact], { type: shareMime })], filename, { type: shareMime });
    if (kind === 'encrypted') {
      encryptedFileUrl.value = url;
      encryptedFileName.value = filename;
      encryptedShareFile.value = file;
    } else {
      decryptedFileUrl.value = url;
      decryptedFileName.value = filename;
      decryptedShareFile.value = file;
    }
    triggerBrowserDownload(url, filename);
    toast.show(`Downloaded ${filename}.`, 'success');
  }

  function validateFileWork(emptyFileMsg: string, pass: string, emptyPassMsg: string): File | null {
    clearStatus();
    const file = selectedFile.value;
    if (!file) errorMessage.value = emptyFileMsg;
    else if (fileBlockedByGuardrail.value)
      errorMessage.value = 'Acknowledge the large file warning above to continue.';
    else if (!pass) errorMessage.value = emptyPassMsg;
    else return file;
    return null;
  }

  async function handleLockFile(): Promise<void> {
    const file = validateFileWork(
      'Choose or drop a local file to encrypt.',
      passphrase.value,
      'Enter or generate a passphrase first.',
    );
    if (!file) return;

    resetFileExports();
    await runCancellableWork(
      'Deriving Argon2id key & encrypting file…',
      'CRYPTO_FILE_LOCK_FAILED',
      async (deriveKey, isStale) => {
        const rawBytes = new Uint8Array(await file.arrayBuffer());
        if (isStale()) return;
        const result = await encryptFileSecret(
          { name: file.name, mime: file.type || 'application/octet-stream', bytes: rawBytes },
          passphrase.value,
          deriveKey,
        );
        if (isStale()) return;
        session.markClean();
        publishFileDownload(result.bytes, result.outputFilename, 'encrypted');
      },
    );
  }

  async function handleUnlockFile(): Promise<void> {
    const file = validateFileWork(
      'Choose or drop an encrypted .enc file.',
      unlockPassphrase.value,
      'Enter the passphrase to unlock.',
    );
    if (!file) return;

    resetFileExports();
    await runCancellableWork(
      'Deriving Argon2id key & unlocking file…',
      'CRYPTO_FILE_UNLOCK_FAILED',
      async (deriveKey, isStale) => {
        const rawBytes = new Uint8Array(await file.arrayBuffer());
        if (isStale()) return;
        const restored = await decryptFileSecret(rawBytes, unlockPassphrase.value, deriveKey);
        if (isStale()) return;
        publishFileDownload(
          restored.bytes,
          restored.filename,
          'decrypted',
          restored.mime || 'application/octet-stream',
        );
      },
    );
  }

  function handleSubmitFile(): void {
    void (mode.value === 'lock' ? handleLockFile() : handleUnlockFile());
  }

  function handleCancelWork(): void {
    workSeq += 1;
    kdfRunner.cancel();
    busy.value = false;
    toast.show('Operation cancelled.', 'default');
  }

  function handleLockerError(error: unknown, fallbackCode: string): void {
    if (error instanceof SecretLockerError) {
      if (error.code === 'CANCELLED') return;
      errorMessage.value = error.message;
      errorCode.value = error.code;
      showRetryKdf.value = error.code === 'KDF_UNAVAILABLE';
      return;
    }
    errorMessage.value = 'Unexpected encryption error. You can copy scrubbed diagnostics below.';
    errorCode.value = fallbackCode;
    showDiagnostics.value = true;
  }

  function handleRetry(): void {
    if (targetKind.value === 'file') {
      void (mode.value === 'lock' ? handleLockFile() : handleUnlockFile());
    } else {
      void (mode.value === 'lock' ? handleLockText() : handleUnlockText());
    }
  }

  function handleUnlockInputChange(next: string): void {
    unlockInput.value = next;
    if (extractEncodedPayload(next)) {
      void nextTick().then(() => {
        options.onFocusTextUnlockPassphrase?.();
      });
    }
  }

  function handleClearWipe(): void {
    workSeq += 1;
    busy.value = false;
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
    fileGuardrailWarnings.value = [];
    fileGuardrailAccepted.value = false;
    resetFileExports();
    clearStatus();
    session.reset();

    if (typeof window !== 'undefined' && window.location.hash) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    }
    toast.show('Cleared all secret fields, files, and URL fragment.', 'default');
  }

  async function copyActiveResult(): Promise<void> {
    if (!activeCopyableText.value) return;
    const ok = await copyTextToClipboard(activeCopyableText.value);
    if (ok) {
      session.markClean();
      toast.show('Copied to clipboard.', 'success');
    } else {
      toast.show('Copy blocked by browser.', 'warning');
    }
  }

  useKeyboardShortcuts(() => [
    {
      id: 'toggle-shortcuts',
      keys: '?',
      label: 'Toggle shortcuts',
      match: (e) => e.key === '?' && !e.metaKey && !e.ctrlKey && !e.altKey,
      handler: () => {
        showShortcuts.value = !showShortcuts.value;
      },
    },
    {
      id: 'escape',
      keys: 'Esc',
      label: 'Close popover / cancel',
      allowInInput: true,
      match: (e) => e.key === 'Escape',
      handler: () => {
        if (busy.value) {
          handleCancelWork();
        } else if (showShortcuts.value) {
          showShortcuts.value = false;
        } else if (errorMessage.value) {
          errorMessage.value = '';
        }
      },
    },
    {
      id: 'copy-result',
      keys: '⌘C',
      label: 'Copy result',
      requireEmptySelection: true,
      match: (e) => isPrimaryModifier(e) && e.key.toLowerCase() === 'c',
      handler: () => {
        void copyActiveResult();
      },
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
    errorMessage.value = '';
    void nextTick().then(() => {
      options.onFocusTextUnlockPassphrase?.();
    });
  }

  function applyHashPayload(): void {
    if (typeof window === 'undefined') return;
    const hash = window.location.hash;
    if (hash.length > 1 && extractEncodedPayload(hash)) enterTextUnlock(hash, true);
  }

  function handleGlobalPaste(event: ClipboardEvent): void {
    const target = event.target;
    const isUnlockInput =
      targetKind.value === 'text' &&
      mode.value === 'unlock' &&
      target instanceof HTMLTextAreaElement;
    if (isEditableTarget(target) && !isUnlockInput) return;

    const pastedText = event.clipboardData?.getData('text/plain') ?? '';
    const isArmoredOrLink =
      pastedText.includes('-----BEGIN SUITE SECRET v1-----') ||
      pastedText.includes(`${tool.route}#`);
    if (!pastedText || !isArmoredOrLink || !extractEncodedPayload(pastedText)) return;

    event.preventDefault();
    enterTextUnlock(pastedText.trim(), false);
  }

  function handleGlobalDragOver(event: DragEvent): void {
    if (targetKind.value === 'text') event.preventDefault();
  }

  function handleGlobalDrop(event: DragEvent): void {
    const first = targetKind.value === 'text' ? event.dataTransfer?.files[0] : undefined;
    if (!first) return;
    event.preventDefault();
    handleFilePicked([first]);
  }

  onMounted(() => {
    applyHashPayload();
    if (typeof window !== 'undefined') {
      window.addEventListener('hashchange', applyHashPayload);
      window.addEventListener('paste', handleGlobalPaste);
      window.addEventListener('dragover', handleGlobalDragOver);
      window.addEventListener('drop', handleGlobalDrop);
      session.onDispose(() => {
        window.removeEventListener('hashchange', applyHashPayload);
        window.removeEventListener('paste', handleGlobalPaste);
        window.removeEventListener('dragover', handleGlobalDragOver);
        window.removeEventListener('drop', handleGlobalDrop);
      });
    }
  });

  return {
    tool,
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
    fileGuardrailWarnings,
    fileGuardrailAccepted,
    encryptedFileUrl,
    encryptedFileName,
    encryptedShareFile,
    decryptedFileUrl,
    decryptedFileName,
    decryptedShareFile,
    busy,
    statusLabel,
    errorMessage,
    errorCode,
    showRetryKdf,
    showDiagnostics,
    showShortcuts,
    toastMessage: toast.message,
    toastTone: toast.tone,
    dismissToast: toast.dismiss,
    headerSubtitle,
    cardTitle,
    plaintextByteCount,
    willUseArmoredBlock,
    fileBlockedByGuardrail,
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
