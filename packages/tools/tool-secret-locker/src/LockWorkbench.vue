<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { ref } from 'vue';
import {
  ActionExportBar,
  DiagnosticsBanner,
  ProcessingGuardrailStrip,
  SegmentedControl,
  ShortcutsPopover,
  SuiteButton,
  SuiteInput,
  SuiteTextarea,
  SuiteToast,
} from '@suite/ui';
import LockFileForm from './LockFileForm.vue';
import { useLockWorkbench } from './useLockWorkbench.ts';

const unlockPassphraseRef = ref<InstanceType<typeof SuiteInput> | null>(null);
const fileFormRef = ref<InstanceType<typeof LockFileForm> | null>(null);

const {
  tool,
  targetOptions,
  shortcutsList,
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
  toastMessage,
  toastTone,
  dismissToast,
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
} = useLockWorkbench({
  onFocusTextUnlockPassphrase: () => {
    unlockPassphraseRef.value?.focus();
  },
  onFocusFileUnlockPassphrase: () => {
    fileFormRef.value?.focusUnlockPassphrase();
  },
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
          {{ headerSubtitle }}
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
          {{ cardTitle }}
        </span>
        <SegmentedControl
          v-if="!isFragmentAutoUnlock && !isFileAutoUnlock"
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
          <SuiteTextarea
            v-model="plaintext"
            label="Secret text"
            :rows="4"
            placeholder="Paste an API key, recovery code, or note…"
            :hint="
              willUseArmoredBlock
                ? 'Over 4 KB — outputs a copyable armored block so messaging apps never truncate it.'
                : ''
            "
          >
            <template #label-action>
              <span class="font-mono text-xs text-ink-muted tabular-nums">
                {{ plaintextByteCount }} B
                <span v-if="willUseArmoredBlock"> · Armored block</span>
              </span>
            </template>
          </SuiteTextarea>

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
                class="inline-flex min-h-11 items-center px-1 text-xs font-medium text-ink-secondary underline decoration-border-strong underline-offset-4 hover:text-ink cursor-pointer md:min-h-7"
                @click="handleGeneratePassphrase"
              >
                Generate passphrase
              </button>
            </template>
          </SuiteInput>

          <ProcessingGuardrailStrip :active="busy" :status-label @cancel="handleCancelWork" />

          <div class="flex flex-wrap items-center gap-2 pt-0.5">
            <SuiteButton
              type="submit"
              :variant="lockedOutput ? 'outline' : 'primary'"
              :disabled="busy"
            >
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
            <span class="block text-xs font-medium text-ink">
              {{
                lockedOutputKind === 'armored'
                  ? 'Encrypted armored block'
                  : 'Shareable #fragment link'
              }}
            </span>
            <output
              aria-label="Encrypted secret output"
              class="block max-h-36 overflow-auto rounded border border-border bg-surface p-2.5 font-mono text-xs break-all whitespace-pre-wrap text-ink"
            >
              {{ lockedOutput }}
            </output>
            <ActionExportBar
              :framed="false"
              :copy-text="lockedOutput"
              :copy-label="lockedOutputKind === 'armored' ? 'Copy armored block' : 'Copy link'"
              :show-clear="false"
              @copied="handleEncryptedCopied"
              @copy-error="handleCopyError"
            />
          </div>
        </form>

        <!-- TEXT UNLOCK MODE -->
        <form
          v-else-if="targetKind === 'text' && mode === 'unlock'"
          class="space-y-4"
          @submit.prevent="handleUnlockText"
        >
          <SuiteTextarea
            v-if="!isFragmentAutoUnlock"
            :model-value="unlockInput"
            label="Encrypted link or armored block"
            :rows="3"
            monospace
            placeholder="Paste a /lock#... link or -----BEGIN SUITE SECRET v1----- block"
            @update:model-value="handleUnlockInputChange"
          />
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
            <SuiteButton
              type="submit"
              :variant="decryptedText ? 'outline' : 'primary'"
              :disabled="busy"
            >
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
              :framed="false"
              :copy-text="decryptedText"
              copy-label="Copy secret"
              :show-clear="false"
              @copied="handleDecryptedCopied"
              @copy-error="handleCopyError"
            />
          </div>
        </form>

        <!-- FILE (.enc) LOCK OR UNLOCK MODE -->
        <LockFileForm
          v-else
          ref="fileFormRef"
          :mode
          :selected-file
          :passphrase
          :unlock-passphrase
          :busy
          :status-label
          :guardrail-warnings="fileGuardrailWarnings"
          :guardrail-accepted="fileGuardrailAccepted"
          :blocked-by-guardrail="fileBlockedByGuardrail"
          :encrypted-file-url
          :encrypted-file-name
          :encrypted-share-file
          :decrypted-file-url
          :decrypted-file-name
          :decrypted-share-file
          @update:passphrase="passphrase = $event"
          @update:unlock-passphrase="unlockPassphrase = $event"
          @files-picked="handleFilePicked"
          @generate-passphrase="handleGeneratePassphrase"
          @override-guardrail="fileGuardrailAccepted = true"
          @cancel="handleCancelWork"
          @submit="handleSubmitFile"
          @clear="handleClearWipe"
        />

        <!-- Error / Offline KDF Retry Banner -->
        <div v-if="showDiagnostics" class="mt-4">
          <DiagnosticsBanner
            variant="error"
            :description="errorMessage || 'Secret Locker operation failed.'"
            :input="{
              toolId: 'lock',
              errorCode: errorCode || 'CRYPTO_FAILED',
              message: errorMessage || 'Secret Locker operation failed.',
              fileMime: selectedFile?.type,
              fileSizeBytes: selectedFile?.size,
            }"
            @dismiss="clearStatus"
          />
        </div>
        <div
          v-else-if="errorMessage"
          role="alert"
          class="mt-4 rounded-md border border-danger bg-surface-subtle p-3 text-xs text-ink"
        >
          <p class="font-medium text-danger">{{ errorMessage }}</p>
          <div v-if="showRetryKdf" class="mt-2">
            <SuiteButton variant="outline" compact @click="handleRetry"> Retry </SuiteButton>
          </div>
        </div>
      </div>
    </div>

    <p class="mt-3 text-center text-[11px] text-ink-muted">
      Stays on your device · Original filenames are encrypted inside .enc files
    </p>

    <SuiteToast :message="toastMessage" :tone="toastTone" @dismiss="dismissToast" />
  </section>
</template>
