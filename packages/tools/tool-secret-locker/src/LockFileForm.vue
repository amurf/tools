<script setup lang="ts">
import { ref } from 'vue';
import { formatByteSize, type GuardrailWarning } from '@suite/core';
import {
  ActionExportBar,
  FileDropzone,
  ProcessingGuardrailStrip,
  SuiteButton,
  SuiteInput,
} from '@suite/ui';

const {
  mode,
  selectedFile,
  passphrase,
  unlockPassphrase,
  busy,
  statusLabel,
  guardrailWarnings,
  guardrailAccepted,
  blockedByGuardrail,
  encryptedFileUrl,
  encryptedFileName,
  encryptedShareFile,
  decryptedFileUrl,
  decryptedFileName,
  decryptedShareFile,
} = defineProps<{
  mode: 'lock' | 'unlock';
  selectedFile: File | null;
  passphrase: string;
  unlockPassphrase: string;
  busy: boolean;
  statusLabel: string;
  guardrailWarnings: readonly GuardrailWarning[];
  guardrailAccepted: boolean;
  blockedByGuardrail: boolean;
  encryptedFileUrl: string;
  encryptedFileName: string;
  encryptedShareFile: File | null;
  decryptedFileUrl: string;
  decryptedFileName: string;
  decryptedShareFile: File | null;
}>();

const emit = defineEmits<{
  'update:passphrase': [value: string];
  'update:unlockPassphrase': [value: string];
  filesPicked: [files: File[]];
  generatePassphrase: [];
  overrideGuardrail: [];
  cancel: [];
  submit: [];
  clear: [];
}>();

const fileUnlockPassphraseRef = ref<InstanceType<typeof SuiteInput> | null>(null);

function focusUnlockPassphrase(): void {
  fileUnlockPassphraseRef.value?.focus();
}

defineExpose({ focusUnlockPassphrase });
</script>

<template>
  <form class="space-y-4" @submit.prevent="emit('submit')">
    <FileDropzone
      class="tabular-nums"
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
      footnote=""
      :disabled="busy"
      @files="emit('filesPicked', $event)"
    />

    <ProcessingGuardrailStrip
      :active="busy"
      :status-label
      :warnings="guardrailWarnings"
      :override-accepted="guardrailAccepted"
      @cancel="emit('cancel')"
      @override="emit('overrideGuardrail')"
    />

    <SuiteInput
      v-if="mode === 'lock'"
      :model-value="passphrase"
      label="Passphrase"
      type="password"
      placeholder="Enter a strong passphrase"
      monospace
      @update:model-value="emit('update:passphrase', $event)"
    >
      <template #label-action>
        <button
          type="button"
          class="inline-flex min-h-11 items-center px-1 text-xs font-medium text-ink-secondary underline decoration-border-strong underline-offset-4 hover:text-ink cursor-pointer md:min-h-7"
          @click="emit('generatePassphrase')"
        >
          Generate passphrase
        </button>
      </template>
    </SuiteInput>

    <SuiteInput
      v-else
      ref="fileUnlockPassphraseRef"
      :model-value="unlockPassphrase"
      label="Passphrase"
      type="password"
      placeholder="Enter passphrase to unlock file"
      monospace
      @update:model-value="emit('update:unlockPassphrase', $event)"
    />

    <div class="flex flex-wrap items-center gap-2 pt-0.5">
      <SuiteButton
        type="submit"
        variant="primary"
        :disabled="busy || !selectedFile || blockedByGuardrail"
      >
        {{ busy ? 'Working…' : mode === 'lock' ? 'Lock file (.enc)' : 'Unlock file' }}
      </SuiteButton>
      <ActionExportBar
        v-if="encryptedFileUrl || decryptedFileUrl || encryptedShareFile || decryptedShareFile"
        :framed="false"
        :download-url="mode === 'lock' ? encryptedFileUrl : decryptedFileUrl"
        :download-name="mode === 'lock' ? encryptedFileName : decryptedFileName"
        :download-label="mode === 'lock' ? 'Download .enc' : 'Download file'"
        download-variant="outline"
        :share-file="mode === 'lock' ? encryptedShareFile : decryptedShareFile"
        :show-clear="false"
      />
      <SuiteButton
        v-if="selectedFile || encryptedFileUrl || decryptedFileUrl"
        variant="ghost"
        :disabled="busy"
        class="ml-auto"
        @click="emit('clear')"
      >
        Clear / Wipe
      </SuiteButton>
    </div>
  </form>
</template>
