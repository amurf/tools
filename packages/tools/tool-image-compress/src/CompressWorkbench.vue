<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { shallowRef } from 'vue';
import { formatByteSize } from '@suite/core';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  InspectorDisclosure,
  InspectorPanel,
  ProcessingGuardrailStrip,
  SegmentedControl,
  StagePreviewFrame,
  SuiteButton,
  SuiteInput,
  SuiteSlider,
  SuiteToast,
  WindowDropVeil,
  WorkbenchHeader,
} from '@suite/ui';
import { useCompressWorkbench } from './useCompressWorkbench.ts';

const downloadAnchorRef = shallowRef<HTMLAnchorElement | null>(null);

const {
  tool,
  isWindowDragOver,
  session,
  formatOptions,
  presetOptions,
  shortcutsList,
  items,
  activeIndex,
  formatChoice,
  quality,
  maxWidthStr,
  maxHeightStr,
  mobileInspectorOpen,
  showAdvanced,
  showShortcuts,
  processing,
  processingProgress,
  statusLabel,
  errorMessage,
  errorCode,
  showDiagnostics,
  toast,
  guardrailWarnings,
  guardrailAccepted,
  fatalGuardrailMessage,
  unavailableOfflineFormats,
  nativeFallbackNotice,
  zipBuilding,
  activeItem,
  completedItems,
  totalSavings,
  activePreset,
  activeSavings,
  blockedByGuardrail,
  setFormatChoice,
  setPreset,
  handleFilesPicked,
  compressAllItems,
  handleCancel,
  handleAcceptGuardrail,
  handleClearAll,
  handleDownloadAllZip,
} = useCompressWorkbench({ downloadAnchorRef });
</script>

<template>
  <!-- STAGE 1: Clean centered focal dropzone -->
  <section
    v-if="items.length === 0"
    class="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center py-8"
  >
    <header class="mb-6 text-center">
      <h1 class="text-xl font-medium tracking-tight text-ink">
        {{ tool.name }}
      </h1>
      <p class="mt-1.5 text-sm leading-relaxed text-ink-secondary">
        Batch optimize, resize, convert between JPEG, PNG, and WebP, and strip EXIF metadata.
      </p>
    </header>

    <FileDropzone
      title="Drop images to optimize or convert"
      formats="JPEG · PNG · WEBP · PASTE ⌘/Ctrl+V"
      accept=".jpg,.jpeg,.png,.webp,image/*"
      multiple
      button-label="Choose images"
      @files="handleFilesPicked"
    />
  </section>

  <!-- STAGE 2: Active workbench -->
  <section v-else class="flex w-full flex-1 flex-col gap-3.5 py-1">
    <WorkbenchHeader
      v-model:shortcuts-open="showShortcuts"
      :title="tool.name"
      :shortcuts="shortcutsList"
      @open-settings="mobileInspectorOpen = true"
    >
      <template #meta>
        <template v-if="activeItem">
          {{ activeItem.file.name }} · {{ formatByteSize(activeItem.file.size) }}
          <template v-if="activeItem.outputBytes > 0">
            → {{ formatByteSize(activeItem.outputBytes) }}
            <span
              v-if="activeSavings"
              :class="activeSavings.saved ? 'font-medium text-success' : 'text-ink-muted'"
            >
              ({{ activeSavings.label }})
            </span>
          </template>
          <template v-if="totalSavings">
            · {{ items.length }} files ({{ totalSavings.label }})
          </template>
        </template>
      </template>
    </WorkbenchHeader>

    <ProcessingGuardrailStrip
      :active="processing"
      :status-label
      :progress="processingProgress"
      :warnings="guardrailWarnings"
      :override-accepted="guardrailAccepted"
      :fatal-message="fatalGuardrailMessage"
      @cancel="handleCancel"
      @override="handleAcceptGuardrail"
    />

    <div
      v-if="nativeFallbackNotice"
      role="status"
      class="rounded-md border border-warning bg-surface-subtle px-3.5 py-2.5 text-xs text-ink-secondary"
    >
      Using native browser JPEG/PNG encoder while offline (high-efficiency encoders aren't saved
      yet). For full offline compression, use
      <strong class="font-medium text-ink">Download all tools</strong> in About while online.
    </div>

    <DiagnosticsBanner
      v-if="showDiagnostics"
      variant="error"
      :description="errorMessage || 'Image compression failed.'"
      :input="{
        toolId: 'compress',
        errorCode: errorCode || 'COMPRESS_FAILED',
        message: errorMessage || 'Image compression failed.',
        fileMime: activeItem?.file.type,
        fileSizeBytes: activeItem?.file.size,
      }"
      @dismiss="
        showDiagnostics = false;
        errorMessage = '';
      "
    />

    <div
      v-else-if="errorMessage"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-danger bg-surface-subtle px-3.5 py-2.5 text-xs text-ink"
    >
      <p class="font-medium text-danger">{{ errorMessage }}</p>
      <SuiteButton variant="outline" compact @click="compressAllItems"> Retry </SuiteButton>
    </div>

    <div class="flex flex-1 flex-col gap-4 md:flex-row">
      <!-- Main Stage & Compare Frame -->
      <div class="flex min-w-0 flex-1 flex-col gap-3">
        <StagePreviewFrame
          :original-url="activeItem?.originalUrl ?? ''"
          :processed-url="activeItem?.outputUrl ?? ''"
          original-label="Original"
          :processed-label="
            activeItem?.outputMime
              ? activeItem.outputMime.replace('image/', '').toUpperCase()
              : 'Optimized'
          "
          :alt="activeItem ? `Preview of ${activeItem.file.name}` : 'Image preview'"
        />

        <!-- Multi-image selector strip -->
        <div
          v-if="items.length > 1"
          class="flex gap-2 overflow-x-auto pb-1"
          role="listbox"
          aria-label="Loaded images"
        >
          <button
            v-for="(item, idx) in items"
            :key="item.id"
            type="button"
            role="option"
            :aria-selected="idx === activeIndex"
            class="min-h-11 shrink-0 rounded-md border px-3 py-2 text-left text-xs cursor-pointer md:min-h-0"
            :class="
              idx === activeIndex
                ? 'border-accent bg-surface font-medium text-ink'
                : 'border-border bg-surface-subtle text-ink-secondary hover:text-ink'
            "
            @click="activeIndex = idx"
          >
            <div class="max-w-36 truncate">{{ item.file.name }}</div>
            <div class="mt-0.5 font-mono text-[11px] tabular-nums text-ink-muted">
              {{
                item.outputBytes > 0
                  ? `${formatByteSize(item.file.size)} → ${formatByteSize(item.outputBytes)}`
                  : formatByteSize(item.file.size)
              }}
            </div>
          </button>
        </div>

        <ActionExportBar
          :download-url="activeItem?.outputUrl ?? ''"
          :download-name="activeItem?.outputName ?? ''"
          :download-label="
            activeItem?.outputName ? `Download ${activeItem.outputName}` : 'Download'
          "
          :share-file="activeItem?.outputFile ?? null"
          clear-label="Reset"
          :disabled="processing"
          @downloaded="session.markClean()"
          @shared="session.markClean()"
          @clear="handleClearAll"
        >
          <SuiteButton
            v-if="completedItems.length > 1"
            variant="outline"
            :disabled="processing || zipBuilding"
            @click="handleDownloadAllZip"
          >
            {{ zipBuilding ? 'Building ZIP…' : `Download All (${completedItems.length}) (.zip)` }}
          </SuiteButton>
        </ActionExportBar>
        <a
          v-if="activeItem?.outputUrl"
          ref="downloadAnchorRef"
          :href="activeItem.outputUrl"
          :download="activeItem.outputName"
          class="sr-only"
          tabindex="-1"
          aria-hidden="true"
        >
          Hidden shortcut download
        </a>
      </div>

      <!-- Desktop 268px Inspector / Mobile Swipe-Dismissible Bottom Sheet -->
      <InspectorPanel v-model:mobile-open="mobileInspectorOpen" title="Output" collapsible>
        <div class="space-y-1.5">
          <span class="block text-[11px] font-medium text-ink-secondary">Format</span>
          <SegmentedControl
            :model-value="formatChoice"
            :options="formatOptions"
            label="Output format"
            @update:model-value="setFormatChoice"
          />
          <p v-if="unavailableOfflineFormats.length > 0" class="text-xs text-warning">
            Offline unavailable codecs: {{ unavailableOfflineFormats.join(', ') }}
          </p>
        </div>

        <div class="space-y-1.5">
          <span class="block text-[11px] font-medium text-ink-secondary">Quality</span>
          <SegmentedControl
            :model-value="activePreset"
            :options="presetOptions"
            label="Quality preset"
            @update:model-value="setPreset"
          />
        </div>

        <InspectorDisclosure v-model="showAdvanced" label="Advanced" summary="quality, resize">
          <SuiteSlider
            v-model="quality"
            label="Fine quality"
            :min="20"
            :max="98"
            :step="1"
            :value-label="`${quality}%`"
            :disabled="processing"
          />

          <div class="space-y-2">
            <span class="block text-[11px] font-medium text-ink-secondary">
              Max dimensions (aspect-locked)
            </span>
            <div class="grid grid-cols-2 gap-2">
              <SuiteInput
                v-model="maxWidthStr"
                label="Max width"
                type="number"
                placeholder="Original"
                monospace
              />
              <SuiteInput
                v-model="maxHeightStr"
                label="Max height"
                type="number"
                placeholder="Original"
                monospace
              />
            </div>
            <SuiteButton
              variant="outline"
              compact
              :disabled="processing || blockedByGuardrail"
              class="w-full"
              @click="compressAllItems"
            >
              Apply resize
            </SuiteButton>
          </div>
        </InspectorDisclosure>

        <div class="border-t border-border pt-3">
          <FileDropzone
            title="Add more images"
            accept=".jpg,.jpeg,.png,.webp,image/*"
            multiple
            compact
            button-label="Add images"
            :disabled="processing"
            @files="handleFilesPicked"
          />
          <p class="mt-2.5 text-[11px] leading-relaxed text-ink-muted">
            EXIF &amp; GPS metadata are stripped automatically on export.
          </p>
        </div>
      </InspectorPanel>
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
