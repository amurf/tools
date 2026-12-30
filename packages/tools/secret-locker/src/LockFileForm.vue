<script setup lang="ts">
import { ref } from 'vue';
import { formatByteSize } from '@tools/core';
import { ActionExportBar, FileDropzone, UiButton, UiInput } from '@tools/ui';
import type { LockWorkbenchController } from './useLockWorkbench.ts';

const { wb } = defineProps<{ wb: LockWorkbenchController }>();

const fileUnlockPassphraseRef = ref<InstanceType<typeof UiInput> | null>(null);
defineExpose({ focusUnlockPassphrase: () => fileUnlockPassphraseRef.value?.focus() });
</script>

<template>
  <form class="space-y-4" @submit.prevent="wb.handleSubmitFile">
    <FileDropzone
      class="tabular-nums"
      :title="
        wb.selectedFile.value
          ? `${wb.selectedFile.value.name} (${formatByteSize(wb.selectedFile.value.size)})`
          : wb.mode.value === 'unlock'
            ? 'Drop an encrypted .enc file'
            : 'Drop any local file to encrypt'
      "
      :description="
        wb.selectedFile.value
          ? 'Choose another file to replace the current selection.'
          : 'Dropping a .enc file switches directly to Unlock mode.'
      "
      :button-label="wb.selectedFile.value ? 'Replace file' : 'Choose file'"
      :accept="wb.mode.value === 'unlock' ? '.enc,application/octet-stream' : ''"
      :compact="Boolean(wb.selectedFile.value)"
      footnote=""
      :disabled="wb.processing.value"
      @files="wb.handleFilePicked"
    />

    <UiInput
      v-if="wb.mode.value === 'lock'"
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

    <UiInput
      v-else
      ref="fileUnlockPassphraseRef"
      v-model="wb.unlockPassphrase.value"
      label="Passphrase"
      type="password"
      placeholder="Enter passphrase to unlock file"
      monospace
    />

    <div class="flex flex-wrap items-center gap-2 pt-0.5">
      <UiButton
        type="submit"
        variant="primary"
        :disabled="wb.processing.value || !wb.selectedFile.value || wb.guardrails.isBlocked.value"
      >
        {{
          wb.processing.value
            ? 'Working…'
            : wb.mode.value === 'lock'
              ? 'Lock file (.enc)'
              : 'Unlock file'
        }}
      </UiButton>
      <ActionExportBar
        v-if="wb.fileArtifact.value"
        :framed="false"
        :download-url="wb.fileArtifact.value.url"
        :download-name="wb.fileArtifact.value.name"
        :download-label="wb.mode.value === 'lock' ? 'Download .enc' : 'Download file'"
        download-variant="outline"
        :share-file="wb.fileArtifact.value.shareFile"
        :show-clear="false"
      />
      <UiButton
        v-if="wb.selectedFile.value || wb.fileArtifact.value"
        variant="ghost"
        :disabled="wb.processing.value"
        class="ml-auto"
        @click="wb.handleClearWipe"
      >
        Clear / Wipe
      </UiButton>
    </div>
  </form>
</template>
