<script setup lang="ts">
import '@tools/ui/styles/workbench.css';
import { ref } from 'vue';
import {
  ActionExportBar,
  SegmentedControl,
  ShortcutsPopover,
  ToolFeedbackRegion,
  UiButton,
  UiInput,
  UiTextarea,
  UiToast,
  WindowDropVeil,
} from '@tools/ui';
import LockFileForm from './LockFileForm.vue';
import { useLockWorkbench } from './useLockWorkbench.ts';

const unlockPassphraseRef = ref<InstanceType<typeof UiInput> | null>(null);
const fileFormRef = ref<InstanceType<typeof LockFileForm> | null>(null);

const wb = useLockWorkbench({
  onFocusTextUnlockPassphrase: () => unlockPassphraseRef.value?.focus(),
  onFocusFileUnlockPassphrase: () => fileFormRef.value?.focusUnlockPassphrase(),
});
</script>

<template>
  <section class="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center py-6 sm:py-10">
    <header class="mb-5 flex items-start justify-between gap-3">
      <div class="min-w-0">
        <h1 class="text-xl font-medium tracking-tight text-ink">{{ wb.tool.name }}</h1>
        <p class="mt-1 text-sm leading-relaxed text-ink-secondary">{{ wb.headerSubtitle.value }}</p>
      </div>
      <div class="flex shrink-0 items-center gap-1.5">
        <UiButton
          variant="outline"
          compact
          @click="wb.setMode(wb.mode.value === 'lock' ? 'unlock' : 'lock')"
        >
          {{ wb.mode.value === 'lock' ? 'Unlock' : 'Lock new' }}
        </UiButton>
        <ShortcutsPopover
          :open="wb.showShortcuts.value"
          :shortcuts="wb.shortcutsList"
          @toggle="wb.showShortcuts.value = !wb.showShortcuts.value"
          @close="wb.showShortcuts.value = false"
        />
      </div>
    </header>

    <div class="overflow-hidden rounded-lg border border-border bg-surface">
      <div class="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5">
        <span class="text-xs font-medium text-ink">{{ wb.cardTitle.value }}</span>
        <SegmentedControl
          v-if="!wb.isFragmentAutoUnlock.value && !wb.isFileAutoUnlock.value"
          :model-value="wb.targetKind.value"
          :options="wb.targetOptions"
          label="Secret Locker format"
          compact
          @update:model-value="wb.setTargetKind"
        />
      </div>

      <div class="p-4 sm:p-5">
        <!-- TEXT LOCK MODE -->
        <form
          v-if="wb.targetKind.value === 'text' && wb.mode.value === 'lock'"
          class="space-y-4"
          @submit.prevent="wb.handleLockText"
        >
          <UiTextarea
            v-model="wb.plaintext.value"
            label="Secret text"
            :rows="4"
            placeholder="Paste an API key, recovery code, or note…"
            :hint="
              wb.willUseArmoredBlock.value
                ? 'Over 4 KB — outputs a copyable armored block so messaging apps never truncate it.'
                : ''
            "
          >
            <template #label-action>
              <span class="font-mono text-xs text-ink-muted tabular-nums">
                {{ wb.plaintextByteCount.value }} B
                <span v-if="wb.willUseArmoredBlock.value"> · Armored block</span>
              </span>
            </template>
          </UiTextarea>

          <UiInput
            v-model="wb.passphrase.value"
            label="Passphrase"
            type="password"
            placeholder="Enter a strong passphrase"
            monospace
          >
            <template #label-action>
              <button
                type="button"
                class="inline-flex min-h-11 items-center px-1 text-xs font-medium text-ink-secondary underline decoration-border-strong underline-offset-4 hover:text-ink cursor-pointer md:min-h-7"
                @click="wb.handleGeneratePassphrase"
              >
                Generate passphrase
              </button>
            </template>
          </UiInput>

          <div class="flex flex-wrap items-center gap-2 pt-0.5">
            <UiButton
              type="submit"
              :variant="wb.lockedOutput.value ? 'outline' : 'primary'"
              :disabled="wb.processing.value"
            >
              {{ wb.processing.value ? 'Locking…' : 'Lock secret' }}
            </UiButton>
            <UiButton
              v-if="wb.plaintext.value || wb.passphrase.value || wb.lockedOutput.value"
              variant="ghost"
              :disabled="wb.processing.value"
              class="ml-auto"
              @click="wb.handleClearWipe"
            >
              Clear / Wipe
            </UiButton>
          </div>

          <div
            v-if="wb.lockedOutput.value"
            class="space-y-2.5 rounded-md border border-border bg-surface-subtle p-3.5"
          >
            <span class="block text-xs font-medium text-ink">
              {{
                wb.lockedOutputKind.value === 'armored'
                  ? 'Encrypted armored block'
                  : 'Shareable #fragment link'
              }}
            </span>
            <output
              aria-label="Encrypted secret output"
              class="block max-h-36 overflow-auto rounded border border-border bg-surface p-2.5 font-mono text-xs break-all whitespace-pre-wrap text-ink"
            >
              {{ wb.lockedOutput.value }}
            </output>
            <ActionExportBar
              :framed="false"
              :copy-text="wb.lockedOutput.value"
              :copy-label="
                wb.lockedOutputKind.value === 'armored' ? 'Copy armored block' : 'Copy link'
              "
              :show-clear="false"
              @copied="wb.handleEncryptedCopied"
              @copy-error="wb.handleCopyError"
            />
          </div>
        </form>

        <!-- TEXT UNLOCK MODE -->
        <form
          v-else-if="wb.targetKind.value === 'text' && wb.mode.value === 'unlock'"
          class="space-y-4"
          @submit.prevent="wb.handleUnlockText"
        >
          <UiTextarea
            v-if="!wb.isFragmentAutoUnlock.value"
            :model-value="wb.unlockInput.value"
            label="Encrypted link or armored block"
            :rows="3"
            monospace
            placeholder="Paste a /lock#... link or -----BEGIN SECRET LOCKER v1----- block"
            @update:model-value="wb.handleUnlockInputChange"
          />
          <p
            v-else
            class="truncate rounded-md border border-border bg-surface-subtle px-3 py-2 font-mono text-xs text-ink-secondary"
          >
            {{ wb.unlockInput.value }}
          </p>

          <UiInput
            ref="unlockPassphraseRef"
            v-model="wb.unlockPassphrase.value"
            label="Passphrase"
            type="password"
            placeholder="Enter passphrase to unlock"
            monospace
          />

          <div class="flex flex-wrap items-center gap-2 pt-0.5">
            <UiButton
              type="submit"
              :variant="wb.decryptedText.value ? 'outline' : 'primary'"
              :disabled="wb.processing.value"
            >
              {{ wb.processing.value ? 'Unlocking…' : 'Unlock secret' }}
            </UiButton>
            <UiButton
              v-if="wb.unlockInput.value || wb.unlockPassphrase.value || wb.decryptedText.value"
              variant="ghost"
              :disabled="wb.processing.value"
              class="ml-auto"
              @click="wb.handleClearWipe"
            >
              Clear / Wipe
            </UiButton>
          </div>

          <div
            v-if="wb.decryptedText.value"
            class="space-y-2.5 rounded-md border border-border bg-surface-subtle p-3.5"
          >
            <span class="block text-xs font-medium text-success">Decrypted secret</span>
            <output
              aria-label="Decrypted secret output"
              class="block max-h-48 overflow-auto rounded border border-border bg-surface p-3 font-mono text-xs whitespace-pre-wrap text-ink"
            >
              {{ wb.decryptedText.value }}
            </output>
            <ActionExportBar
              :framed="false"
              :copy-text="wb.decryptedText.value"
              copy-label="Copy secret"
              :show-clear="false"
              @copied="wb.handleDecryptedCopied"
              @copy-error="wb.handleCopyError"
            />
          </div>
        </form>

        <!-- FILE (.enc) LOCK OR UNLOCK MODE -->
        <LockFileForm v-else ref="fileFormRef" :wb />

        <div v-if="wb.hasFeedback.value" class="mt-4 space-y-2.5">
          <ToolFeedbackRegion
            tool-id="lock"
            :processing="wb.processing.value"
            :status-label="wb.statusLabel.value"
            :warnings="wb.targetKind.value === 'file' ? wb.guardrails.warnings.value : []"
            :override-accepted="wb.guardrails.overrideAccepted.value"
            :error-message="wb.errorMessage.value"
            :error-code="wb.errorCode.value || 'CRYPTO_FAILED'"
            :show-diagnostics="wb.showDiagnostics.value"
            fallback-error="Secret Locker operation failed."
            :file-mime="wb.selectedFile.value?.type"
            :file-size-bytes="wb.selectedFile.value?.size"
            @cancel="wb.handleCancelWork"
            @override="wb.guardrails.acceptOverride"
            @dismiss-error="wb.clearStatus"
          >
            <template #error-actions>
              <UiButton
                v-if="wb.showRetryKdf.value"
                variant="outline"
                compact
                @click="wb.handleRetry"
              >
                Retry
              </UiButton>
            </template>
          </ToolFeedbackRegion>
        </div>
      </div>
    </div>

    <p class="mt-3 text-center text-[11px] text-ink-muted">
      Stays on your device · Original filenames are encrypted inside .enc files
    </p>

    <UiToast :toast="wb.toast" />
  </section>

  <WindowDropVeil :visible="wb.isWindowDragOver.value" />
</template>
