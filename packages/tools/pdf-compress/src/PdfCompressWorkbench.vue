<script setup lang="ts">
import '@tools/ui/styles/workbench.css';
import { shallowRef } from 'vue';
import { formatByteSize } from '@tools/core';
import {
  ActionExportBar,
  StagePreviewFrame,
  ToolFeedbackRegion,
  ToolIntakeStage,
  UiButton,
  UiToast,
  WindowDropVeil,
  WorkbenchHeader,
} from '@tools/ui';
import PdfCompressInspector from './PdfCompressInspector.vue';
import { usePdfCompressWorkbench } from './usePdfCompressWorkbench.ts';

const addInputRef = shallowRef<HTMLInputElement | null>(null);
const wb = usePdfCompressWorkbench();
</script>

<template>
  <ToolIntakeStage
    v-if="wb.items.value.length === 0"
    :title="wb.tool.name"
    description="Shrink PDFs with lossless structural compaction, image downsampling, and portal size caps."
    drop-title="Drop PDF files here"
    formats="PDF"
    accept=".pdf,application/pdf"
    button-label="Choose PDFs"
    multiple
    :processing="wb.processing.value"
    :status-label="wb.statusLabel.value"
    :progress="wb.processingProgress.value"
    :error-message="wb.errorMessage.value"
    @files="wb.handleFilesPicked"
    @cancel="wb.cancelActiveProcessing"
  />

  <section v-else class="flex w-full flex-1 flex-col gap-3.5 py-1">
    <WorkbenchHeader
      v-model:shortcuts-open="wb.showShortcuts.value"
      :title="wb.tool.name"
      :meta="wb.headerSummary.value"
      :shortcuts="wb.shortcutsList"
      @open-settings="wb.mobileInspectorOpen.value = true"
    >
      <template #actions>
        <input
          ref="addInputRef"
          type="file"
          accept=".pdf,application/pdf"
          multiple
          class="sr-only"
          aria-label="Add more PDFs"
          @change="wb.onAddInputChange"
        />
        <UiButton
          variant="ghost"
          compact
          :disabled="wb.processing.value"
          @click="addInputRef?.click()"
        >
          Add PDFs
        </UiButton>
      </template>
    </WorkbenchHeader>

    <ToolFeedbackRegion
      tool-id="pdf-compress"
      :processing="wb.processing.value"
      :status-label="wb.statusLabel.value"
      :progress="wb.processingProgress.value"
      :warnings="wb.guardrails.warnings.value"
      :override-accepted="wb.guardrails.overrideAccepted.value"
      :error-message="wb.wasmUnavailableOffline.value ? '' : wb.errorMessage.value"
      :error-code="wb.errorCode.value || 'PROCESSING_FAILED'"
      :show-diagnostics="!wb.wasmUnavailableOffline.value && wb.showDiagnostics.value"
      fallback-error="Local PDF compression failed to complete."
      file-mime="application/pdf"
      :file-size-bytes="wb.totalOriginalBytes.value"
      @cancel="wb.cancelActiveProcessing"
      @override="wb.acceptGuardrailOverride"
      @dismiss-error="wb.clearError"
    >
      <template #error-actions>
        <UiButton variant="ghost" compact @click="wb.showDiagnostics.value = true"
          >Diagnostics</UiButton
        >
      </template>
    </ToolFeedbackRegion>

    <div
      v-if="wb.signedItems.value.length > 0"
      role="alert"
      class="rounded-lg border border-warning/35 bg-surface px-3 py-2.5 text-xs text-warning"
    >
      <p class="font-medium tabular-nums">
        Digital signature detected ({{ wb.signedItems.value.length }}
        {{ wb.signedItems.value.length === 1 ? 'file' : 'files' }}).
      </p>
      <p class="mt-0.5 text-ink-secondary">
        Compressing, re-encoding images, or stripping metadata will invalidate cryptographic digital
        signatures in the output PDF.
      </p>
    </div>

    <div
      v-if="wb.intakeErrorMessage.value"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/35 bg-surface px-3 py-2 text-xs text-warning"
    >
      <span>{{ wb.intakeErrorMessage.value }}</span>
      <UiButton variant="ghost" compact @click="wb.intakeErrorMessage.value = ''">Dismiss</UiButton>
    </div>

    <div
      v-if="wb.wasmUnavailableOffline.value"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/35 bg-surface px-3 py-2.5 text-xs"
    >
      <div class="min-w-0 flex-1">
        <p class="font-medium text-warning">PDF compression isn't saved for offline use yet.</p>
        <p class="mt-0.5 text-ink-secondary">
          Reconnect once (or download tools for offline use in About) and click Retry.
        </p>
      </div>
      <UiButton variant="outline" compact @click="wb.compressAllItems()">Retry</UiButton>
    </div>

    <div class="flex flex-1 flex-col gap-4 md:flex-row md:items-start">
      <div class="flex min-w-0 flex-1 flex-col gap-3">
        <ul
          aria-label="PDF compression queue"
          class="divide-y divide-border rounded-lg border border-border bg-surface"
        >
          <li
            v-for="(item, idx) in wb.items.value"
            :key="item.id"
            class="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs"
            :class="idx === wb.activeIndex.value ? 'bg-surface-subtle/70' : ''"
          >
            <button
              type="button"
              class="flex min-h-11 min-w-0 flex-1 flex-col items-start justify-center text-left cursor-pointer md:min-h-0"
              @click="wb.selectItem(idx)"
            >
              <span class="truncate font-medium text-ink max-w-full">{{ item.file.name }}</span>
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
                <span v-if="item.telemetry.meetsTarget === false" class="text-[11px] text-warning"
                  >Above target</span
                >
              </template>
              <span v-else-if="item.status === 'processing'" class="text-ink-muted">Working…</span>
              <span v-else-if="item.status === 'error'" class="text-danger">Failed</span>
              <span v-else class="text-ink-muted">{{
                formatByteSize(item.inputBytes.byteLength)
              }}</span>

              <a
                v-if="wb.items.value.length > 1 && item.outputUrl"
                :href="item.outputUrl"
                :download="item.outputName"
                class="inline-flex min-h-11 min-w-11 items-center justify-center rounded border border-border px-2.5 text-xs text-ink-secondary hover:border-border-strong hover:text-ink md:min-h-7 md:min-w-0 md:px-2 md:text-[11px]"
                :aria-label="`Download ${item.outputName}`"
                @click="wb.markExported('downloaded')"
              >
                Save
              </a>
              <button
                v-if="wb.items.value.length > 1"
                type="button"
                class="inline-flex min-h-11 min-w-11 items-center justify-center rounded text-xs text-ink-muted hover:bg-surface-subtle hover:text-ink cursor-pointer md:min-h-7 md:min-w-7 md:text-[11px]"
                :aria-label="`Remove ${item.file.name}`"
                @click="wb.removeItem(idx)"
              >
                ×
              </button>
            </div>
          </li>
        </ul>

        <StagePreviewFrame
          v-if="wb.activeItem.value"
          :original-url="wb.activeItem.value.originalPreviewUrl"
          :processed-url="wb.activeItem.value.compressedPreviewUrl"
          original-label="Original (p. 1)"
          processed-label="Compressed (p. 1)"
          :alt="`Page 1 legibility preview for ${wb.activeItem.value.file.name}`"
        >
          <p class="text-xs text-ink-muted">
            {{
              wb.processing.value
                ? 'Compressing PDF locally…'
                : 'Page 1 legibility preview will appear here once rendered.'
            }}
          </p>
        </StagePreviewFrame>

        <ActionExportBar
          :download-url="wb.items.value.length === 1 ? (wb.activeItem.value?.outputUrl ?? '') : ''"
          :download-name="
            wb.items.value.length === 1 ? (wb.activeItem.value?.outputName ?? '') : ''
          "
          download-label="Download PDF"
          :share-file="
            wb.items.value.length === 1 ? (wb.activeItem.value?.outputFile ?? null) : null
          "
          clear-label="Reset"
          :disabled="wb.processing.value || wb.guardrails.isBlocked.value"
          @downloaded="wb.markExported('downloaded')"
          @shared="wb.markExported('shared')"
          @clear="wb.resetAll"
        >
          <UiButton
            v-if="wb.items.value.length > 1"
            variant="primary"
            :disabled="
              wb.processing.value ||
              wb.zipBuilding.value ||
              wb.completedItems.value.length === 0 ||
              wb.guardrails.isBlocked.value
            "
            @click="wb.downloadBatchZip"
          >
            {{
              wb.zipBuilding.value
                ? 'Building ZIP…'
                : `Download All (${wb.completedItems.value.length}) (.zip)`
            }}
          </UiButton>
        </ActionExportBar>
      </div>

      <PdfCompressInspector
        :mode="wb.settings.value.mode"
        :dpi="wb.settings.value.dpi"
        :jpeg-quality="wb.settings.value.jpegQuality"
        :grayscale="wb.settings.value.grayscale"
        :strip-metadata="wb.settings.value.stripMetadata"
        :target-preset="wb.settings.value.targetPreset"
        :disabled="wb.processing.value"
        :mobile-open="wb.mobileInspectorOpen.value"
        :embedded-image-count="wb.activeItem.value?.inspection.embeddedImageCount ?? 0"
        @update:mode="wb.onModeChange"
        @update:dpi="wb.patchSettings({ dpi: $event }, true)"
        @update:jpeg-quality="wb.patchSettings({ jpegQuality: $event }, true)"
        @update:grayscale="wb.patchSettings({ grayscale: $event })"
        @update:strip-metadata="wb.patchSettings({ stripMetadata: $event })"
        @update:target-preset="wb.onTargetPresetChange"
        @update:mobile-open="wb.mobileInspectorOpen.value = $event"
      />
    </div>

    <UiToast :toast="wb.toast" />
  </section>

  <WindowDropVeil :visible="wb.isWindowDragOver.value" />
</template>
