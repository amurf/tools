<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { computed, nextTick, onMounted, ref, useId } from 'vue';
import { getToolById, LOCK_FRAGMENT_MAX_BYTES } from '@suite/core';
import {
  ActionExportBar,
  DiagnosticsBanner,
  isPrimaryModifier,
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
  decryptTextSecret,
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

const modeOptions: readonly SegmentedOption[] = [
  { value: 'lock', label: 'Lock' },
  { value: 'unlock', label: 'Unlock' },
];

const shortcutsList: readonly ShortcutDisplayItem[] = [
  { keys: '⌘/Ctrl + C', label: 'Copy output or secret' },
  { keys: 'Esc', label: 'Close popover / clear error' },
  { keys: '?', label: 'Toggle shortcuts' },
];

const mode = ref<'lock' | 'unlock'>('lock');
const plaintext = ref('');
const passphrase = ref('');
const lockedOutput = ref('');
const lockedOutputKind = ref<'fragment' | 'armored' | null>(null);

const unlockInput = ref('');
const unlockPassphrase = ref('');
const decryptedText = ref('');

const busy = ref(false);
const errorMessage = ref('');
const errorCode = ref('');
const showRetryKdf = ref(false);
const showDiagnostics = ref(false);
const showShortcuts = ref(false);
const toastMessage = ref('');

const plaintextId = useId();
const unlockInputId = useId();
const unlockPassphraseRef = ref<InstanceType<typeof SuiteInput> | null>(null);

const plaintextByteCount = computed(() => new TextEncoder().encode(plaintext.value).byteLength);
const willUseArmoredBlock = computed(() => plaintextByteCount.value > LOCK_FRAGMENT_MAX_BYTES);

const activeCopyableText = computed(() =>
  mode.value === 'lock' ? lockedOutput.value : decryptedText.value,
);

function setMode(next: string): void {
  if (next === 'lock' || next === 'unlock') {
    mode.value = next;
    errorMessage.value = '';
    showRetryKdf.value = false;
  }
}

function handleGeneratePassphrase(): void {
  passphrase.value = generateMemorablePassphrase();
  toastMessage.value = 'Generated local passphrase.';
}

async function handleLock(): Promise<void> {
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
  try {
    const result = await encryptTextSecret(plaintext.value, passphrase.value, kdfRunner.deriveKey);
    lockedOutputKind.value = result.mode;
    if (result.mode === 'armored') {
      lockedOutput.value = result.armoredBlock;
    } else {
      const origin = typeof window !== 'undefined' ? window.location.origin : 'https://suite.tld';
      lockedOutput.value = `${origin}/lock#${result.base64url}`;
    }
    session.markDirty();
  } catch (error: unknown) {
    handleLockerError(error, 'CRYPTO_LOCK_FAILED');
  } finally {
    busy.value = false;
  }
}

async function handleUnlock(): Promise<void> {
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
  if (mode.value === 'lock') {
    void handleLock();
  } else {
    void handleUnlock();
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
  plaintext.value = '';
  passphrase.value = '';
  lockedOutput.value = '';
  lockedOutputKind.value = null;
  unlockInput.value = '';
  unlockPassphrase.value = '';
  decryptedText.value = '';
  errorMessage.value = '';
  errorCode.value = '';
  showRetryKdf.value = false;
  showDiagnostics.value = false;
  session.urls.revokeAll();
  session.markClean();

  if (typeof window !== 'undefined' && window.location.hash) {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  }
  toastMessage.value = 'Cleared all secret fields and URL fragment.';
}

async function copyActiveResult(): Promise<void> {
  if (!activeCopyableText.value) return;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(activeCopyableText.value);
      toastMessage.value = 'Copied to clipboard.';
    }
  } catch {
    toastMessage.value = 'Copy blocked by browser.';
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
    label: 'Close popover / clear error',
    allowInInput: true,
    match: (e) => e.key === 'Escape',
    handler: () => {
      if (showShortcuts.value) {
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
      mode.value = 'unlock';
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

onMounted(() => {
  applyHashPayload();
  if (typeof window !== 'undefined') {
    window.addEventListener('hashchange', applyHashPayload);
    session.onCleanup(() => {
      window.removeEventListener('hashchange', applyHashPayload);
    });
  }
});
</script>

<template>
  <section class="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center py-4 sm:py-8">
    <header class="mb-6 flex items-start justify-between gap-4">
      <div>
        <h1 class="text-xl font-medium tracking-tight text-ink">
          {{ tool.name }}
        </h1>
        <p class="mt-1 text-sm leading-relaxed text-ink-secondary">
          Encrypt text into zero-server <code class="text-xs text-ink">#fragment</code> links or
          armored blocks.
        </p>
      </div>
      <ShortcutsPopover
        :open="showShortcuts"
        :shortcuts="shortcutsList"
        @toggle="showShortcuts = !showShortcuts"
        @close="showShortcuts = false"
      />
    </header>

    <div class="rounded-lg border border-border bg-surface p-5 sm:p-6">
      <SegmentedControl
        :model-value="mode"
        :options="modeOptions"
        label="Secret Locker mode"
        @update:model-value="setMode"
      />

      <!-- LOCK MODE -->
      <form v-if="mode === 'lock'" class="mt-5 space-y-4" @submit.prevent="handleLock">
        <div class="space-y-1.5">
          <div class="flex items-center justify-between gap-2">
            <label :for="plaintextId" class="text-xs font-medium text-ink"> Secret text </label>
            <span class="font-mono text-xs text-ink-muted">
              {{ plaintextByteCount }} B
              <span v-if="willUseArmoredBlock"> · Armored block</span>
            </span>
          </div>
          <textarea
            :id="plaintextId"
            v-model="plaintext"
            rows="4"
            placeholder="Paste an API key, recovery code, or note…"
            class="w-full rounded-md border border-border-strong bg-surface p-3 text-sm text-ink placeholder:text-ink-muted"
          />
          <p v-if="willUseArmoredBlock" class="text-xs text-ink-secondary">
            Over 4 KB — will output a copyable armored text block so messaging apps never truncate
            it.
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

        <div class="flex flex-wrap items-center gap-2 pt-1">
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
          class="space-y-3 rounded-md border border-border bg-surface-subtle p-4"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-medium text-ink">
              {{
                lockedOutputKind === 'armored'
                  ? 'Encrypted armored block'
                  : 'Shareable #fragment link'
              }}
            </span>
            <span class="font-mono text-xs text-ink-muted">AES-256-GCM · Argon2id</span>
          </div>
          <pre
            class="max-h-40 overflow-auto rounded border border-border bg-surface p-2.5 font-mono text-xs break-all whitespace-pre-wrap text-ink"
          ><code>{{ lockedOutput }}</code></pre>
          <ActionExportBar
            :copy-text="lockedOutput"
            :copy-label="lockedOutputKind === 'armored' ? 'Copy armored block' : 'Copy link'"
            clear-label="Clear / Wipe"
            @copied="toastMessage = 'Encrypted secret copied.'"
            @clear="handleClearWipe"
          />
        </div>
      </form>

      <!-- UNLOCK MODE -->
      <form v-else class="mt-5 space-y-4" @submit.prevent="handleUnlock">
        <div class="space-y-1.5">
          <label :for="unlockInputId" class="text-xs font-medium text-ink">
            Encrypted link or armored block
          </label>
          <textarea
            :id="unlockInputId"
            :value="unlockInput"
            rows="3"
            placeholder="Paste a /lock#... link or -----BEGIN SUITE SECRET v1----- block"
            class="w-full rounded-md border border-border-strong bg-surface p-3 font-mono text-xs text-ink placeholder:text-ink-muted"
            @input="handleUnlockInputChange"
          />
        </div>

        <SuiteInput
          ref="unlockPassphraseRef"
          v-model="unlockPassphrase"
          label="Passphrase"
          type="password"
          placeholder="Enter passphrase to unlock"
          monospace
        />

        <div class="flex flex-wrap items-center gap-2 pt-1">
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
          class="space-y-3 rounded-md border border-border bg-surface-subtle p-4"
        >
          <span class="block text-xs font-medium text-success">Decrypted secret</span>
          <pre
            class="max-h-48 overflow-auto rounded border border-border bg-surface p-3 font-mono text-xs whitespace-pre-wrap text-ink"
          ><code>{{ decryptedText }}</code></pre>
          <ActionExportBar
            :copy-text="decryptedText"
            copy-label="Copy secret"
            clear-label="Clear / Wipe"
            @copied="toastMessage = 'Decrypted secret copied.'"
            @clear="handleClearWipe"
          />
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
          }"
          @dismiss="showDiagnostics = false"
        />
      </div>

      <p class="mt-5 border-t border-border pt-3 text-center text-xs text-ink-muted">
        Stays on your device · URL #fragments are never sent to servers
      </p>
    </div>

    <SuiteToast :message="toastMessage" tone="success" @dismiss="toastMessage = ''" />
  </section>
</template>
