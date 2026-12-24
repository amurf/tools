<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { shallowRef } from 'vue';
import { formatByteSize } from '@suite/core';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  ProcessingGuardrailStrip,
  ShortcutsPopover,
  StagePreviewFrame,
  SuiteButton,
  SuiteToast,
} from '@suite/ui';
import PdfCompressInspector from './PdfCompressInspector.vue';
import { usePdfCompressWorkbench } from './usePdfCompressWorkbench.ts';

const addInputRef = shallowRef<HTMLInputElement | null>(null);

const {
  tool,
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
  toastMessage,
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
  resetAll,
} = usePdfCompressWorkbench();
</script>

<template>
  <section class="flex flex-1 flex-col gap-4">
    <!-- Stage 1: Idle Intake -->
    <div
      v-if="items.length === 0"
      class="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center gap-4 py-8"
    >
      <header class="text-center">
        <h1 class="text-xl font-medium tracking-tight text-ink">
          {{ tool.name }}
        </h1>
        <p class="mt-1.5 text-sm text-ink-secondary">
          Shrink PDFs with lossless structural compaction, image downsampling, and portal size caps.
        </p>
      </header>

      <FileDropzone
        title="Drop PDF files here"
        description="Lossless structural compaction or smart image optimization — 100% in your browser."
        formats="PDF · Single or batch"
        accept=".pdf,application/pdf"
        button-label="Choose PDFs"
        multiple
        @files="handleFilesPicked"
      />

      <div
        v-if="errorMessage"
        role="alert"
        class="rounded-lg border border-danger/30 bg-surface p-3 text-xs text-danger"
      >
        {{ errorMessage }}
      </div>
    </div>

    <!-- Stage 2: Active Compression Workbench -->
    <template v-else>
      <header class="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div class="flex min-w-0 flex-wrap items-center gap-2">
          <h1 class="text-sm font-medium text-ink">
            {{ tool.name }}
          </h1>
          <span class="hidden h-3.5 w-px bg-border sm:inline-block" aria-hidden="true" />
          <p class="font-mono text-xs text-ink-secondary tabular-nums">
            {{ headerSummary }}
          </p>
        </div>

        <div class="flex items-center gap-1.5">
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
          <SuiteButton
            variant="outline"
            compact
            class="md:hidden"
            @click="mobileInspectorOpen = true"
          >
            Settings
          </SuiteButton>
          <ShortcutsPopover
            :open="showShortcuts"
            :shortcuts="shortcutsList"
            @toggle="showShortcuts = !showShortcuts"
            @close="showShortcuts = false"
          />
        </div>
      </header>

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
        <p class="font-medium">
          Digital signature detected ({{ signedItems.length }}
          {{ signedItems.length === 1 ? 'file' : 'files' }}).
        </p>
        <p class="mt-0.5 text-ink-secondary">
          Compressing, re-encoding images, or stripping metadata will invalidate cryptographic
          digital signatures in the output PDF.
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
          <p class="font-medium text-warning">QPDF WebAssembly engine is not cached offline yet.</p>
          <p class="mt-0.5 text-ink-secondary">
            Reconnect once (or download tools for offline use in About) and click Retry.
          </p>
        </div>
        <SuiteButton variant="outline" compact @click="compressAllItems()">Retry</SuiteButton>
      </div>

      <!-- Inline Error + Scrubbed Diagnostics Trigger -->
      <div
        v-else-if="errorMessage"
        role="alert"
        class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-danger/30 bg-surface px-3 py-2.5 text-xs text-danger"
      >
        <span>{{ errorMessage }}</span>
        <SuiteButton variant="ghost" compact @click="showDiagnostics = !showDiagnostics">
          Diagnostics
        </SuiteButton>
      </div>

      <DiagnosticsBanner
        v-if="showDiagnostics"
        :input="{
          toolId: 'pdf-compress',
          errorCode: errorCode || undefined,
          message: 'Local PDF compression failed to complete.',
          fileMime: 'application/pdf',
          fileSizeBytes: totalOriginalBytes,
        }"
        variant="error"
        @dismiss="showDiagnostics = false"
      />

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
                class="flex min-w-0 flex-1 flex-col items-start text-left cursor-pointer"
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
                  <span
                    v-if="item.telemetry.meetsTarget === false"
                    class="text-[11px] text-warning"
                  >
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
                  class="rounded border border-border px-2 py-1 text-[11px] text-ink-secondary hover:border-border-strong hover:text-ink"
                  :aria-label="`Download ${item.outputName}`"
                  @click="markExportDownloaded"
                >
                  Save
                </a>

                <button
                  v-if="items.length > 1"
                  type="button"
                  class="rounded px-1.5 py-1 text-[11px] text-ink-muted hover:text-ink cursor-pointer"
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

      <!-- Pinned Export Bar (Single Primary Export + Single Ghost Reset) -->
      <ActionExportBar
        :download-url="items.length === 1 ? (activeItem?.outputUrl ?? '') : ''"
        :download-name="items.length === 1 ? (activeItem?.outputName ?? '') : ''"
        download-label="Download PDF"
        :share-file="items.length === 1 ? (activeItem?.outputFile ?? null) : null"
        clear-label="Reset"
        :disabled="processing || blockedByGuardrail"
        @downloaded="markExportDownloaded"
        @shared="toastMessage = 'Compressed PDF shared'"
        @clear="resetAll"
      >
        <SuiteButton
          v-if="items.length > 1"
          variant="primary"
          :disabled="processing || zipBuilding || completedItems.length === 0 || blockedByGuardrail"
          @click="downloadBatchZip"
        >
          {{ zipBuilding ? 'Building ZIP…' : `Download All (${completedItems.length}) (.zip)` }}
        </SuiteButton>
      </ActionExportBar>
    </template>

    <SuiteToast :message="toastMessage" @dismiss="toastMessage = ''" />
  </section>
</template>
