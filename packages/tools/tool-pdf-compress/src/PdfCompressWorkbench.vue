<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { shallowRef } from 'vue';
import { formatByteSize } from '@suite/core';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  ProcessingGuardrailStrip,
  StagePreviewFrame,
  SuiteButton,
  SuiteToast,
  WindowDropVeil,
  WorkbenchHeader,
} from '@suite/ui';
import PdfCompressInspector from './PdfCompressInspector.vue';
import { usePdfCompressWorkbench } from './usePdfCompressWorkbench.ts';

const addInputRef = shallowRef<HTMLInputElement | null>(null);

const {
  tool,
  isWindowDragOver,
  shortcutsList,
  items,
  activeIndex,
  mode,
  dpi,
  jpegQuality,
  grayscale,
  stripMetadata,
  targetPreset,
  mobileInspectorOpen,
  showShortcuts,
  processing,
  processingProgress,
  statusLabel,
  zipBuilding,
  guardrailWarnings,
  guardrailAccepted,
  intakeErrorMessage,
  errorMessage,
  errorCode,
  wasmUnavailableOffline,
  showDiagnostics,
  toast,
  activeItem,
  completedItems,
  totalOriginalBytes,
  signedItems,
  blockedByGuardrail,
  headerSummary,
  compressAllItems,
  onModeChange,
  onTargetPresetChange,
  onDpiChange,
  onQualityChange,
  onGrayscaleChange,
  onStripMetadataChange,
  handleFilesPicked,
  onAddInputChange,
  selectItem,
  removeItem,
  cancelActiveProcessing,
  acceptGuardrailOverride,
  downloadBatchZip,
  markExportDownloaded,
  markExportShared,
  resetAll,
} = usePdfCompressWorkbench();
</script>

<template>
  <!-- Stage 1: Idle Intake -->
  <section
    v-if="items.length === 0"
    class="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center py-8"
  >
    <header class="mb-6 text-center">
      <h1 class="text-xl font-medium tracking-tight text-ink">
        {{ tool.name }}
      </h1>
      <p class="mt-1.5 text-sm leading-relaxed text-ink-secondary">
        Shrink PDFs with lossless structural compaction, image downsampling, and portal size caps.
      </p>
    </header>

    <FileDropzone
      title="Drop PDF files here"
      formats="PDF"
      accept=".pdf,application/pdf"
      button-label="Choose PDFs"
      multiple
      :disabled="processing"
      @files="handleFilesPicked"
    />

    <ProcessingGuardrailStrip
      :active="processing"
      :status-label
      :progress="processingProgress"
      class="mt-4 w-full"
      @cancel="cancelActiveProcessing"
    />

    <div
      v-if="errorMessage"
      role="alert"
      class="mt-4 w-full rounded-lg border border-danger/30 bg-surface p-3 text-xs text-danger"
    >
      {{ errorMessage }}
    </div>
  </section>

  <!-- Stage 2: Active Compression Workbench -->
  <section v-else class="flex w-full flex-1 flex-col gap-3.5 py-1">
    <WorkbenchHeader
      v-model:shortcuts-open="showShortcuts"
      :title="tool.name"
      :meta="headerSummary"
      :shortcuts="shortcutsList"
      @open-settings="mobileInspectorOpen = true"
    >
      <template #actions>
        <input
          ref="addInputRef"
          type="file"
          accept=".pdf,application/pdf"
          multiple
          class="sr-only"
          aria-label="Add more PDFs"
          @change="onAddInputChange"
        />
        <SuiteButton variant="ghost" compact :disabled="processing" @click="addInputRef?.click()">
          Add PDFs
        </SuiteButton>
      </template>
    </WorkbenchHeader>

    <ProcessingGuardrailStrip
      :active="processing"
      :status-label
      :progress="processingProgress"
      :warnings="guardrailWarnings"
      :override-accepted="guardrailAccepted"
      @cancel="cancelActiveProcessing"
      @override="acceptGuardrailOverride"
    />

    <!-- Digital Signature Warning -->
    <div
      v-if="signedItems.length > 0"
      role="alert"
      class="rounded-lg border border-warning/35 bg-surface px-3 py-2.5 text-xs text-warning"
    >
      <p class="font-medium tabular-nums">
        Digital signature detected ({{ signedItems.length }}
        {{ signedItems.length === 1 ? 'file' : 'files' }}).
      </p>
      <p class="mt-0.5 text-ink-secondary">
        Compressing, re-encoding images, or stripping metadata will invalidate cryptographic digital
        signatures in the output PDF.
      </p>
    </div>

    <!-- Batch Intake Rejection Notice (preserved across compression passes) -->
    <div
      v-if="intakeErrorMessage"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/35 bg-surface px-3 py-2 text-xs text-warning"
    >
      <span>{{ intakeErrorMessage }}</span>
      <SuiteButton variant="ghost" compact @click="intakeErrorMessage = ''">Dismiss</SuiteButton>
    </div>

    <!-- Offline Uncached WASM Recovery Banner -->
    <div
      v-if="wasmUnavailableOffline"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/35 bg-surface px-3 py-2.5 text-xs"
    >
      <div class="min-w-0 flex-1">
        <p class="font-medium text-warning">PDF compression isn't saved for offline use yet.</p>
        <p class="mt-0.5 text-ink-secondary">
          Reconnect once (or download tools for offline use in About) and click Retry.
        </p>
      </div>
      <SuiteButton variant="outline" compact @click="compressAllItems()">Retry</SuiteButton>
    </div>

    <!-- Inline Error + Scrubbed Diagnostics Trigger -->
    <DiagnosticsBanner
      v-else-if="showDiagnostics"
      :description="errorMessage || 'Local PDF compression failed to complete.'"
      :input="{
        toolId: 'pdf-compress',
        errorCode: errorCode || undefined,
        message: 'Local PDF compression failed to complete.',
        fileMime: 'application/pdf',
        fileSizeBytes: totalOriginalBytes,
      }"
      variant="error"
      @dismiss="
        showDiagnostics = false;
        errorMessage = '';
      "
    />

    <div
      v-else-if="errorMessage"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-danger/30 bg-surface px-3 py-2.5 text-xs text-danger"
    >
      <span>{{ errorMessage }}</span>
      <SuiteButton variant="ghost" compact @click="showDiagnostics = true">
        Diagnostics
      </SuiteButton>
    </div>

    <!-- Main Stage + Collapsible Inspector -->
    <div class="flex flex-1 flex-col gap-4 md:flex-row md:items-start">
      <div class="flex min-w-0 flex-1 flex-col gap-3">
        <!-- Queue / Per-File Savings List -->
        <ul
          aria-label="PDF compression queue"
          class="divide-y divide-border rounded-lg border border-border bg-surface"
        >
          <li
            v-for="(item, idx) in items"
            :key="item.id"
            class="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs"
            :class="idx === activeIndex ? 'bg-surface-subtle/70' : ''"
          >
            <button
              type="button"
              class="flex min-h-11 min-w-0 flex-1 flex-col items-start justify-center text-left cursor-pointer md:min-h-0"
              @click="selectItem(idx)"
            >
              <span class="truncate font-medium text-ink max-w-full">
                {{ item.file.name }}
              </span>
              <span class="mt-0.5 font-mono text-[11px] text-ink-muted tabular-nums">
                {{ item.inspection.pageCount }}
                {{ item.inspection.pageCount === 1 ? 'page' : 'pages' }}
                <template v-if="item.inspection.embeddedImageCount > 0">
                  · {{ item.inspection.embeddedImageCount }}
                  {{ item.inspection.embeddedImageCount === 1 ? 'image' : 'images' }}
                </template>
                <template v-if="item.inspection.hasSignatures"> · Signed</template>
              </span>
            </button>

            <div class="flex items-center gap-2 font-mono tabular-nums">
              <template v-if="item.status === 'done' && item.telemetry">
                <span class="text-ink-secondary">
                  {{ formatByteSize(item.telemetry.originalBytes) }} →
                  {{ formatByteSize(item.telemetry.finalBytes) }}
                </span>
                <span
                  v-if="item.telemetry.keptOriginal"
                  class="rounded border border-border px-1.5 py-0.5 text-[11px] text-ink-muted"
                >
                  Already optimal
                </span>
                <span
                  v-else
                  class="rounded px-1.5 py-0.5 text-[11px] font-medium"
                  :class="item.telemetry.savedBytes > 0 ? 'text-success' : 'text-ink-secondary'"
                >
                  {{ item.telemetry.percentLabel }}
                </span>
                <span v-if="item.telemetry.meetsTarget === false" class="text-[11px] text-warning">
                  Above target
                </span>
              </template>
              <span v-else-if="item.status === 'processing'" class="text-ink-muted">
                Working…
              </span>
              <span v-else-if="item.status === 'error'" class="text-danger"> Failed </span>
              <span v-else class="text-ink-muted">
                {{ formatByteSize(item.inputBytes.byteLength) }}
              </span>

              <a
                v-if="items.length > 1 && item.outputUrl"
                :href="item.outputUrl"
                :download="item.outputName"
                class="inline-flex min-h-11 min-w-11 items-center justify-center rounded border border-border px-2.5 text-xs text-ink-secondary hover:border-border-strong hover:text-ink md:min-h-7 md:min-w-0 md:px-2 md:text-[11px]"
                :aria-label="`Download ${item.outputName}`"
                @click="markExportDownloaded"
              >
                Save
              </a>

              <button
                v-if="items.length > 1"
                type="button"
                class="inline-flex min-h-11 min-w-11 items-center justify-center rounded text-xs text-ink-muted hover:bg-surface-subtle hover:text-ink cursor-pointer md:min-h-7 md:min-w-7 md:text-[11px]"
                :aria-label="`Remove ${item.file.name}`"
                @click="removeItem(idx)"
              >
                ×
              </button>
            </div>
          </li>
        </ul>

        <!-- Page 1 Legibility Preview -->
        <StagePreviewFrame
          v-if="activeItem"
          :original-url="activeItem.originalPreviewUrl"
          :processed-url="activeItem.compressedPreviewUrl"
          original-label="Original (p. 1)"
          processed-label="Compressed (p. 1)"
          :alt="`Page 1 legibility preview for ${activeItem.file.name}`"
        >
          <p class="text-xs text-ink-muted">
            {{
              processing
                ? 'Compressing PDF locally…'
                : 'Page 1 legibility preview will appear here once rendered.'
            }}
          </p>
        </StagePreviewFrame>

        <!-- Pinned Export Bar inside desktop main stage column -->
        <ActionExportBar
          :download-url="items.length === 1 ? (activeItem?.outputUrl ?? '') : ''"
          :download-name="items.length === 1 ? (activeItem?.outputName ?? '') : ''"
          download-label="Download PDF"
          :share-file="items.length === 1 ? (activeItem?.outputFile ?? null) : null"
          clear-label="Reset"
          :disabled="processing || blockedByGuardrail"
          @downloaded="markExportDownloaded"
          @shared="markExportShared"
          @clear="resetAll"
        >
          <SuiteButton
            v-if="items.length > 1"
            variant="primary"
            :disabled="
              processing || zipBuilding || completedItems.length === 0 || blockedByGuardrail
            "
            @click="downloadBatchZip"
          >
            {{ zipBuilding ? 'Building ZIP…' : `Download All (${completedItems.length}) (.zip)` }}
          </SuiteButton>
        </ActionExportBar>
      </div>

      <PdfCompressInspector
        :mode
        :dpi
        :jpeg-quality
        :grayscale
        :strip-metadata
        :target-preset
        :disabled="processing"
        :mobile-open="mobileInspectorOpen"
        :embedded-image-count="activeItem?.inspection.embeddedImageCount ?? 0"
        @update:mode="onModeChange"
        @update:dpi="onDpiChange"
        @update:jpeg-quality="onQualityChange"
        @update:grayscale="onGrayscaleChange"
        @update:strip-metadata="onStripMetadataChange"
        @update:target-preset="onTargetPresetChange"
        @update:mobile-open="mobileInspectorOpen = $event"
      />
    </div>

    <SuiteToast
      :message="toast.message.value"
      :tone="toast.tone.value"
      :trigger="toast.trigger.value"
      @dismiss="toast.dismiss"
    />
  </section>

  <WindowDropVeil :visible="isWindowDragOver" />
</template>
