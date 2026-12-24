<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { computed, nextTick, onMounted, ref, shallowRef, useId } from 'vue';
import {
  copyTextToClipboard,
  detectDeviceProfile,
  evaluateGuardrails,
  formatByteSize,
  getToolById,
  LOCK_FRAGMENT_MAX_BYTES,
  toExactArrayBuffer,
  triggerBrowserDownload,
  type GuardrailWarning,
} from '@suite/core';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  isEditableTarget,
  isPrimaryModifier,
  ProcessingGuardrailStrip,
  SegmentedControl,
  ShortcutsPopover,
  SuiteButton,
  SuiteInput,
  SuiteToast,
  useKeyboardShortcuts,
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

const tool = getToolById('lock');
const session = useToolSession();
const kdfRunner = createArgon2KeyRunner();
session.onCleanup(() => kdfRunner.dispose());

const targetOptions: readonly SegmentedOption[] = [
  { value: 'text', label: 'Text' },
  { value: 'file', label: 'File (.enc)' },
];

const shortcutsList: readonly ShortcutDisplayItem[] = [
  { keys: '⌘/Ctrl + C', label: 'Copy output or secret' },
  { keys: 'Esc', label: 'Close popover / cancel' },
  { keys: '?', label: 'Toggle shortcuts' },
];

const mode = ref<'lock' | 'unlock'>('lock');
const targetKind = ref<'text' | 'file'>('text');
const isFragmentAutoUnlock = ref(false);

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
const decryptedFileSize = ref(0);
const decryptedShareFile = shallowRef<File | null>(null);

// Shared status state
const busy = ref(false);
const statusLabel = ref('Deriving Argon2id key…');
const errorMessage = ref('');
const errorCode = ref('');
const showRetryKdf = ref(false);
const showDiagnostics = ref(false);
const showShortcuts = ref(false);
const toastMessage = ref('');

const plaintextId = useId();
const unlockInputId = useId();
const unlockPassphraseRef = ref<InstanceType<typeof SuiteInput> | null>(null);
const fileUnlockPassphraseRef = ref<InstanceType<typeof SuiteInput> | null>(null);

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
  if (next === 'lock' || next === 'unlock') {
    mode.value = next;
    if (next === 'lock') {
      isFragmentAutoUnlock.value = false;
    }
    errorMessage.value = '';
    showRetryKdf.value = false;
  }
}

function setTargetKind(next: string): void {
  if (next === 'text' || next === 'file') {
    targetKind.value = next;
    errorMessage.value = '';
    showRetryKdf.value = false;
  }
}

function handleGeneratePassphrase(): void {
  passphrase.value = generateMemorablePassphrase();
  toastMessage.value = 'Generated local passphrase.';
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
  decryptedFileSize.value = 0;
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

  const result = evaluateGuardrails({
    toolId: 'lock',
    device: detectDeviceProfile(),
    totalBytes: file.size,
  });
  fileGuardrailWarnings.value = result.softWarnings;
  fileGuardrailAccepted.value = !result.hasSoftWarning;

  if (file.name.toLowerCase().endsWith('.enc')) {
    mode.value = 'unlock';
    unlockPassphrase.value = '';
    void nextTick().then(() => fileUnlockPassphraseRef.value?.focus());
  } else {
    mode.value = 'lock';
  }
}

function onPlaintextInput(event: Event): void {
  if (event.target instanceof HTMLTextAreaElement) {
    plaintext.value = event.target.value;
  }
}

async function handleLockText(): Promise<void> {
  errorMessage.value = '';
  errorCode.value = '';
  showRetryKdf.value = false;
  showDiagnostics.value = false;

  if (!plaintext.value.trim()) {
    errorMessage.value = 'Enter the secret text you want to lock.';
    return;
  }
  if (!passphrase.value) {
    errorMessage.value = 'Enter or generate a passphrase first.';
    return;
  }

  busy.value = true;
  statusLabel.value = 'Deriving Argon2id key & encrypting text…';
  try {
    const result = await encryptTextSecret(plaintext.value, passphrase.value, kdfRunner.deriveKey);
    lockedOutputKind.value = result.mode;
    if (result.mode === 'armored') {
      lockedOutput.value = result.armoredBlock;
    } else {
      const origin = typeof window !== 'undefined' ? window.location.origin : 'https://suite.tld';
      lockedOutput.value = `${origin}${tool.route}#${result.base64url}`;
    }
    session.markDirty();
  } catch (error: unknown) {
    handleLockerError(error, 'CRYPTO_LOCK_FAILED');
  } finally {
    busy.value = false;
  }
}

async function handleUnlockText(): Promise<void> {
  errorMessage.value = '';
  errorCode.value = '';
  showRetryKdf.value = false;
  showDiagnostics.value = false;

  if (!unlockInput.value.trim()) {
    errorMessage.value = 'Paste a #fragment link or armored secret block.';
    return;
  }
  if (!unlockPassphrase.value) {
    errorMessage.value = 'Enter the passphrase to unlock.';
    return;
  }

  busy.value = true;
  statusLabel.value = 'Deriving Argon2id key & unlocking text…';
  try {
    decryptedText.value = await decryptTextSecret(
      unlockInput.value,
      unlockPassphrase.value,
      kdfRunner.deriveKey,
    );
  } catch (error: unknown) {
    decryptedText.value = '';
    handleLockerError(error, 'CRYPTO_UNLOCK_FAILED');
  } finally {
    busy.value = false;
  }
}

async function handleLockFile(): Promise<void> {
  errorMessage.value = '';
  errorCode.value = '';
  showRetryKdf.value = false;
  showDiagnostics.value = false;

  const file = selectedFile.value;
  if (!file) {
    errorMessage.value = 'Choose or drop a local file to encrypt.';
    return;
  }
  if (fileBlockedByGuardrail.value) {
    errorMessage.value = 'Acknowledge the large file warning above to continue.';
    return;
  }
  if (!passphrase.value) {
    errorMessage.value = 'Enter or generate a passphrase first.';
    return;
  }

  resetFileExports();
  busy.value = true;
  statusLabel.value = 'Deriving Argon2id key & encrypting file…';
  try {
    const rawBytes = new Uint8Array(await file.arrayBuffer());
    const result = await encryptFileSecret(
      {
        name: file.name,
        mime: file.type || 'application/octet-stream',
        bytes: rawBytes,
      },
      passphrase.value,
      kdfRunner.deriveKey,
    );
    const blob = new Blob([toExactArrayBuffer(result.bytes)], {
      type: 'application/octet-stream',
    });
    const url = session.urls.create(blob);
    encryptedFileUrl.value = url;
    encryptedFileName.value = result.outputFilename;
    encryptedShareFile.value = new File([blob], result.outputFilename, {
      type: 'application/octet-stream',
    });
    triggerBrowserDownload(url, result.outputFilename);
    session.markClean();
    toastMessage.value = `Downloaded ${result.outputFilename}.`;
  } catch (error: unknown) {
    handleLockerError(error, 'CRYPTO_FILE_LOCK_FAILED');
  } finally {
    busy.value = false;
  }
}

async function handleUnlockFile(): Promise<void> {
  errorMessage.value = '';
  errorCode.value = '';
  showRetryKdf.value = false;
  showDiagnostics.value = false;

  const file = selectedFile.value;
  if (!file) {
    errorMessage.value = 'Choose or drop an encrypted .enc file.';
    return;
  }
  if (fileBlockedByGuardrail.value) {
    errorMessage.value = 'Acknowledge the large file warning above to continue.';
    return;
  }
  if (!unlockPassphrase.value) {
    errorMessage.value = 'Enter the passphrase to unlock.';
    return;
  }

  resetFileExports();
  busy.value = true;
  statusLabel.value = 'Deriving Argon2id key & unlocking file…';
  try {
    const rawBytes = new Uint8Array(await file.arrayBuffer());
    const restored = await decryptFileSecret(rawBytes, unlockPassphrase.value, kdfRunner.deriveKey);
    const downloadBlob = new Blob([toExactArrayBuffer(restored.bytes)], {
      type: 'application/octet-stream',
    });
    const shareBlob = new Blob([toExactArrayBuffer(restored.bytes)], {
      type: restored.mime || 'application/octet-stream',
    });
    const url = session.urls.create(downloadBlob);
    decryptedFileUrl.value = url;
    decryptedFileName.value = restored.filename;
    decryptedFileSize.value = restored.bytes.byteLength;
    decryptedShareFile.value = new File([shareBlob], restored.filename, {
      type: restored.mime || 'application/octet-stream',
    });
    triggerBrowserDownload(url, restored.filename);
    toastMessage.value = `Downloaded ${restored.filename}.`;
  } catch (error: unknown) {
    handleLockerError(error, 'CRYPTO_FILE_UNLOCK_FAILED');
  } finally {
    busy.value = false;
  }
}

function handleCancelWork(): void {
  kdfRunner.cancel();
  busy.value = false;
  toastMessage.value = 'Operation cancelled.';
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

function handleUnlockInputChange(event: Event): void {
  const target = event.target;
  if (!(target instanceof HTMLTextAreaElement)) return;
  unlockInput.value = target.value;
  if (extractEncodedPayload(target.value)) {
    void nextTick().then(() => unlockPassphraseRef.value?.focus());
  }
}

function handleClearWipe(): void {
  kdfRunner.cancel();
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
  fileGuardrailWarnings.value = [];
  fileGuardrailAccepted.value = false;
  resetFileExports();
  errorMessage.value = '';
  errorCode.value = '';
  showRetryKdf.value = false;
  showDiagnostics.value = false;
  session.urls.revokeAll();
  session.markClean();

  if (typeof window !== 'undefined' && window.location.hash) {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  }
  toastMessage.value = 'Cleared all secret fields, files, and URL fragment.';
}

async function copyActiveResult(): Promise<void> {
  if (!activeCopyableText.value) return;
  const ok = await copyTextToClipboard(activeCopyableText.value);
  if (ok) {
    session.markClean();
  }
  toastMessage.value = ok ? 'Copied to clipboard.' : 'Copy blocked by browser.';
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

function applyHashPayload(): void {
  if (typeof window === 'undefined') return;
  const hash = window.location.hash;
  if (hash && hash.length > 1) {
    const payload = extractEncodedPayload(hash);
    if (payload) {
      targetKind.value = 'text';
      mode.value = 'unlock';
      isFragmentAutoUnlock.value = true;
      unlockInput.value = hash;
      unlockPassphrase.value = '';
      decryptedText.value = '';
      errorMessage.value = '';
      void nextTick().then(() => {
        unlockPassphraseRef.value?.focus();
      });
    }
  }
}

function handleGlobalPaste(event: ClipboardEvent): void {
  const target = event.target;
  const isUnlockInput = target instanceof HTMLTextAreaElement && target.id === unlockInputId;
  if (isEditableTarget(target) && !isUnlockInput) {
    return;
  }

  const pastedText = event.clipboardData?.getData('text/plain') ?? '';
  if (!pastedText) return;
  const isArmoredOrLink =
    pastedText.includes('-----BEGIN SUITE SECRET v1-----') || pastedText.includes(`${tool.route}#`);
  if (!isArmoredOrLink) return;
  const extracted = extractEncodedPayload(pastedText);
  if (!extracted) return;

  event.preventDefault();
  targetKind.value = 'text';
  mode.value = 'unlock';
  unlockInput.value = pastedText.trim();
  unlockPassphrase.value = '';
  decryptedText.value = '';
  errorMessage.value = '';
  void nextTick().then(() => unlockPassphraseRef.value?.focus());
}

function handleGlobalDragOver(event: DragEvent): void {
  if (targetKind.value === 'text') {
    event.preventDefault();
  }
}

function handleGlobalDrop(event: DragEvent): void {
  if (targetKind.value !== 'text') return;
  const dropped = event.dataTransfer?.files;
  if (!dropped || dropped.length === 0) return;
  const first = dropped[0];
  if (first) {
    event.preventDefault();
    handleFilePicked([first]);
  }
}

onMounted(() => {
  applyHashPayload();
  if (typeof window !== 'undefined') {
    window.addEventListener('hashchange', applyHashPayload);
    window.addEventListener('paste', handleGlobalPaste);
    window.addEventListener('dragover', handleGlobalDragOver);
    window.addEventListener('drop', handleGlobalDrop);
    session.onCleanup(() => {
      window.removeEventListener('hashchange', applyHashPayload);
      window.removeEventListener('paste', handleGlobalPaste);
      window.removeEventListener('dragover', handleGlobalDragOver);
      window.removeEventListener('drop', handleGlobalDrop);
    });
  }
});
</script>

<template>
  <section class="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center py-6 sm:py-10">
    <header class="mb-5 flex items-start justify-between gap-3">
      <div class="min-w-0">
        <h1 class="text-xl font-medium tracking-tight text-ink">
          {{ tool.name }}
        </h1>
        <p class="mt-1 text-sm leading-relaxed text-ink-secondary">
          {{
            isFragmentAutoUnlock
              ? 'Enter the passphrase to decrypt this link locally.'
              : 'Encrypt text links or local files with Argon2id.'
          }}
        </p>
      </div>
      <div class="flex shrink-0 items-center gap-1.5">
        <SuiteButton
          variant="outline"
          compact
          @click="setMode(mode === 'lock' ? 'unlock' : 'lock')"
        >
          {{ mode === 'lock' ? 'Unlock' : 'Lock new' }}
        </SuiteButton>
        <ShortcutsPopover
          :open="showShortcuts"
          :shortcuts="shortcutsList"
          @toggle="showShortcuts = !showShortcuts"
          @close="showShortcuts = false"
        />
      </div>
    </header>

    <div class="overflow-hidden rounded-lg border border-border bg-surface">
      <!-- Quiet card header: mode label on left, compact Text | File toggle on right -->
      <div class="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5">
        <span class="text-xs font-medium text-ink">
          {{
            mode === 'unlock'
              ? targetKind === 'file'
                ? 'Unlock file (.enc)'
                : 'Unlock secret'
              : targetKind === 'file'
                ? 'Lock file (.enc)'
                : 'Lock secret'
          }}
        </span>
        <SegmentedControl
          v-if="!isFragmentAutoUnlock"
          :model-value="targetKind"
          :options="targetOptions"
          label="Secret Locker format"
          compact
          @update:model-value="setTargetKind"
        />
      </div>

      <div class="p-4 sm:p-5">
        <!-- TEXT LOCK MODE -->
        <form
          v-if="targetKind === 'text' && mode === 'lock'"
          class="space-y-4"
          @submit.prevent="handleLockText"
        >
          <div class="space-y-1.5">
            <div class="flex items-center justify-between gap-2">
              <label :for="plaintextId" class="text-xs font-medium text-ink"> Secret text </label>
              <span class="font-mono text-xs text-ink-muted tabular-nums">
                {{ plaintextByteCount }} B
                <span v-if="willUseArmoredBlock"> · Armored block</span>
              </span>
            </div>
            <textarea
              :id="plaintextId"
              :value="plaintext"
              rows="4"
              placeholder="Paste an API key, recovery code, or note…"
              class="w-full rounded-md border border-border bg-canvas p-3 text-sm text-ink placeholder:text-ink-muted focus:border-border-strong"
              @input="onPlaintextInput"
            />
            <p v-if="willUseArmoredBlock" class="text-xs text-ink-secondary">
              Over 4 KB — outputs a copyable armored block so messaging apps never truncate it.
            </p>
          </div>

          <SuiteInput
            v-model="passphrase"
            label="Passphrase"
            type="password"
            placeholder="Enter a strong passphrase"
            monospace
          >
            <template #label-action>
              <button
                type="button"
                class="text-xs font-medium text-ink-secondary underline decoration-border-strong underline-offset-4 hover:text-ink cursor-pointer"
                @click="handleGeneratePassphrase"
              >
                Generate passphrase
              </button>
            </template>
          </SuiteInput>

          <ProcessingGuardrailStrip :active="busy" :status-label @cancel="handleCancelWork" />

          <div class="flex flex-wrap items-center gap-2 pt-0.5">
            <SuiteButton type="submit" variant="primary" :disabled="busy">
              {{ busy ? 'Deriving Argon2id key…' : 'Lock secret' }}
            </SuiteButton>
            <SuiteButton
              v-if="plaintext || passphrase || lockedOutput"
              variant="ghost"
              :disabled="busy"
              class="ml-auto"
              @click="handleClearWipe"
            >
              Clear / Wipe
            </SuiteButton>
          </div>

          <div
            v-if="lockedOutput"
            class="space-y-2.5 rounded-md border border-border bg-surface-subtle p-3.5"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-medium text-ink">
                {{
                  lockedOutputKind === 'armored'
                    ? 'Encrypted armored block'
                    : 'Shareable #fragment link'
                }}
              </span>
              <span class="font-mono text-[11px] text-ink-muted">AES-256-GCM</span>
            </div>
            <output
              aria-label="Encrypted secret output"
              class="block max-h-36 overflow-auto rounded border border-border bg-surface p-2.5 font-mono text-xs break-all whitespace-pre-wrap text-ink"
            >
              {{ lockedOutput }}
            </output>
            <ActionExportBar
              :copy-text="lockedOutput"
              :copy-label="lockedOutputKind === 'armored' ? 'Copy armored block' : 'Copy link'"
              :show-clear="false"
              @copied="
                session.markClean();
                toastMessage = 'Encrypted secret copied.';
              "
            />
          </div>
        </form>

        <!-- TEXT UNLOCK MODE -->
        <form
          v-else-if="targetKind === 'text' && mode === 'unlock'"
          class="space-y-4"
          @submit.prevent="handleUnlockText"
        >
          <div v-if="!isFragmentAutoUnlock" class="space-y-1.5">
            <label :for="unlockInputId" class="text-xs font-medium text-ink">
              Encrypted link or armored block
            </label>
            <textarea
              :id="unlockInputId"
              :value="unlockInput"
              rows="3"
              placeholder="Paste a /lock#... link or -----BEGIN SUITE SECRET v1----- block"
              class="w-full rounded-md border border-border bg-canvas p-3 font-mono text-xs text-ink placeholder:text-ink-muted focus:border-border-strong"
              @input="handleUnlockInputChange"
            />
          </div>
          <p
            v-else
            class="truncate rounded-md border border-border bg-surface-subtle px-3 py-2 font-mono text-xs text-ink-secondary"
          >
            {{ unlockInput }}
          </p>

          <SuiteInput
            ref="unlockPassphraseRef"
            v-model="unlockPassphrase"
            label="Passphrase"
            type="password"
            placeholder="Enter passphrase to unlock"
            monospace
          />

          <ProcessingGuardrailStrip :active="busy" :status-label @cancel="handleCancelWork" />

          <div class="flex flex-wrap items-center gap-2 pt-0.5">
            <SuiteButton type="submit" variant="primary" :disabled="busy">
              {{ busy ? 'Unlocking…' : 'Unlock secret' }}
            </SuiteButton>
            <SuiteButton
              v-if="unlockInput || unlockPassphrase || decryptedText"
              variant="ghost"
              :disabled="busy"
              class="ml-auto"
              @click="handleClearWipe"
            >
              Clear / Wipe
            </SuiteButton>
          </div>

          <div
            v-if="decryptedText"
            class="space-y-2.5 rounded-md border border-border bg-surface-subtle p-3.5"
          >
            <span class="block text-xs font-medium text-success">Decrypted secret</span>
            <output
              aria-label="Decrypted secret output"
              class="block max-h-48 overflow-auto rounded border border-border bg-surface p-3 font-mono text-xs whitespace-pre-wrap text-ink"
            >
              {{ decryptedText }}
            </output>
            <ActionExportBar
              :copy-text="decryptedText"
              copy-label="Copy secret"
              :show-clear="false"
              @copied="toastMessage = 'Decrypted secret copied.'"
            />
          </div>
        </form>

        <!-- FILE (.enc) LOCK OR UNLOCK MODE -->
        <form
          v-else
          class="space-y-4"
          @submit.prevent="mode === 'lock' ? handleLockFile() : handleUnlockFile()"
        >
          <FileDropzone
            :title="
              selectedFile
                ? `${selectedFile.name} (${formatByteSize(selectedFile.size)})`
                : mode === 'unlock'
                  ? 'Drop an encrypted .enc file'
                  : 'Drop any local file to encrypt'
            "
            :description="
              selectedFile
                ? 'Choose another file to replace the current selection.'
                : 'Dropping a .enc file switches directly to Unlock mode.'
            "
            :button-label="selectedFile ? 'Replace file' : 'Choose file'"
            :accept="mode === 'unlock' ? '.enc,application/octet-stream' : ''"
            :compact="Boolean(selectedFile)"
            :disabled="busy"
            @files="handleFilePicked"
          />

          <ProcessingGuardrailStrip
            :active="busy"
            :status-label
            :warnings="fileGuardrailWarnings"
            :override-accepted="fileGuardrailAccepted"
            @cancel="handleCancelWork"
            @override="fileGuardrailAccepted = true"
          />

          <SuiteInput
            v-if="mode === 'lock'"
            v-model="passphrase"
            label="Passphrase"
            type="password"
            placeholder="Enter a strong passphrase"
            monospace
          >
            <template #label-action>
              <button
                type="button"
                class="text-xs font-medium text-ink-secondary underline decoration-border-strong underline-offset-4 hover:text-ink cursor-pointer"
                @click="handleGeneratePassphrase"
              >
                Generate passphrase
              </button>
            </template>
          </SuiteInput>

          <SuiteInput
            v-else
            ref="fileUnlockPassphraseRef"
            v-model="unlockPassphrase"
            label="Passphrase"
            type="password"
            placeholder="Enter passphrase to unlock file"
            monospace
          />

          <div class="flex flex-wrap items-center gap-2 pt-0.5">
            <SuiteButton
              type="submit"
              variant="primary"
              :disabled="busy || !selectedFile || fileBlockedByGuardrail"
            >
              {{ busy ? 'Working…' : mode === 'lock' ? 'Lock file (.enc)' : 'Unlock file' }}
            </SuiteButton>
            <ActionExportBar
              v-if="
                encryptedFileUrl || decryptedFileUrl || encryptedShareFile || decryptedShareFile
              "
              :download-url="mode === 'lock' ? encryptedFileUrl : decryptedFileUrl"
              :download-name="mode === 'lock' ? encryptedFileName : decryptedFileName"
              :download-label="mode === 'lock' ? 'Download .enc' : 'Download file'"
              :share-file="mode === 'lock' ? encryptedShareFile : decryptedShareFile"
              :show-clear="false"
            />
            <SuiteButton
              v-if="selectedFile || encryptedFileUrl || decryptedFileUrl"
              variant="ghost"
              :disabled="busy"
              class="ml-auto"
              @click="handleClearWipe"
            >
              Clear / Wipe
            </SuiteButton>
          </div>
        </form>

        <!-- Error / Offline KDF Retry Banner -->
        <div
          v-if="errorMessage"
          role="alert"
          class="mt-4 rounded-md border border-danger bg-surface-subtle p-3 text-xs text-ink"
        >
          <p class="font-medium text-danger">{{ errorMessage }}</p>
          <div v-if="showRetryKdf" class="mt-2">
            <SuiteButton variant="outline" compact @click="handleRetry"> Retry </SuiteButton>
          </div>
        </div>

        <div v-if="showDiagnostics" class="mt-4">
          <DiagnosticsBanner
            variant="error"
            :input="{
              toolId: 'lock',
              errorCode: errorCode || 'CRYPTO_FAILED',
              message: errorMessage || 'Secret Locker operation failed.',
              fileMime: selectedFile?.type,
              fileSizeBytes: selectedFile?.size,
            }"
            @dismiss="showDiagnostics = false"
          />
        </div>
      </div>
    </div>

    <p class="mt-3 text-center text-[11px] text-ink-muted">
      Stays on your device · Original filenames are encrypted inside .enc files
    </p>

    <SuiteToast :message="toastMessage" tone="success" @dismiss="toastMessage = ''" />
  </section>
</template>
