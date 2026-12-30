<script setup lang="ts">
import '@tools/ui/styles/workbench.css';
import { shallowRef } from 'vue';
import { formatByteSize } from '@tools/core';
import {
  ActionExportBar,
  FileDropzone,
  InspectorDisclosure,
  InspectorPanel,
  SegmentedControl,
  StagePreviewFrame,
  ToolFeedbackRegion,
  ToolIntakeStage,
  UiButton,
  UiInput,
  UiSlider,
  UiToast,
  WindowDropVeil,
  WorkbenchHeader,
} from '@tools/ui';
import { useCompressWorkbench } from './useCompressWorkbench.ts';

const downloadAnchorRef = shallowRef<HTMLAnchorElement | null>(null);
const wb = useCompressWorkbench({ downloadAnchorRef });
</script>

<template>
  <ToolIntakeStage
    v-if="wb.items.value.length === 0"
    :title="wb.tool.name"
    description="Batch optimize, resize, convert between JPEG, PNG, and WebP, and strip EXIF metadata."
    drop-title="Drop images to optimize or convert"
    formats="JPEG · PNG · WEBP · PASTE ⌘/Ctrl+V"
    accept=".jpg,.jpeg,.png,.webp,image/*"
    multiple
    button-label="Choose images"
    @files="wb.handleFilesPicked"
  />

  <section v-else class="flex w-full flex-1 flex-col gap-3.5 py-1">
    <WorkbenchHeader
      v-model:shortcuts-open="wb.showShortcuts.value"
      :title="wb.tool.name"
      :shortcuts="wb.shortcutsList"
      @open-settings="wb.mobileInspectorOpen.value = true"
    >
      <template #meta>
        <template v-if="wb.activeItem.value">
          {{ wb.activeItem.value.file.name }} · {{ formatByteSize(wb.activeItem.value.file.size) }}
          <template v-if="wb.activeItem.value.outputBytes > 0">
            → {{ formatByteSize(wb.activeItem.value.outputBytes) }}
            <span
              v-if="wb.activeSavings.value"
              :class="wb.activeSavings.value.saved ? 'font-medium text-success' : 'text-ink-muted'"
            >
              ({{ wb.activeSavings.value.label }})
            </span>
          </template>
          <template v-if="wb.totalSavings.value">
            · {{ wb.items.value.length }} files ({{ wb.totalSavings.value.label }})
          </template>
        </template>
      </template>
    </WorkbenchHeader>

    <ToolFeedbackRegion
      tool-id="compress"
      :processing="wb.processing.value"
      :status-label="wb.statusLabel.value"
      :progress="wb.processingProgress.value"
      :warnings="wb.guardrails.warnings.value"
      :override-accepted="wb.guardrails.overrideAccepted.value"
      :fatal-message="wb.fatalGuardrailMessage.value"
      :error-message="wb.errorMessage.value"
      :error-code="wb.errorCode.value || 'COMPRESS_FAILED'"
      :show-diagnostics="wb.showDiagnostics.value"
      fallback-error="Image compression failed."
      :file-mime="wb.activeItem.value?.file.type"
      :file-size-bytes="wb.activeItem.value?.file.size"
      @cancel="wb.handleCancel"
      @override="wb.handleAcceptGuardrail"
      @dismiss-error="wb.clearError"
    >
      <template #error-actions>
        <UiButton variant="outline" compact @click="wb.compressAllItems">Retry</UiButton>
      </template>
    </ToolFeedbackRegion>

    <div
      v-if="wb.nativeFallbackNotice.value"
      role="status"
      class="rounded-md border border-warning bg-surface-subtle px-3.5 py-2.5 text-xs text-ink-secondary"
    >
      Using native browser JPEG/PNG encoder while offline (high-efficiency encoders aren't saved
      yet). For full offline compression, use
      <strong class="font-medium text-ink">Download all tools</strong> in About while online.
    </div>

    <div class="flex flex-1 flex-col gap-4 md:flex-row">
      <div class="flex min-w-0 flex-1 flex-col gap-3">
        <StagePreviewFrame
          :original-url="wb.activeItem.value?.originalUrl ?? ''"
          :processed-url="wb.activeItem.value?.outputUrl ?? ''"
          original-label="Original"
          :processed-label="
            wb.activeItem.value?.outputMime
              ? wb.activeItem.value.outputMime.replace('image/', '').toUpperCase()
              : 'Optimized'
          "
          :alt="
            wb.activeItem.value ? `Preview of ${wb.activeItem.value.file.name}` : 'Image preview'
          "
        />

        <div
          v-if="wb.items.value.length > 1"
          class="flex gap-2 overflow-x-auto pb-1"
          role="listbox"
          aria-label="Loaded images"
        >
          <button
            v-for="(item, idx) in wb.items.value"
            :key="item.id"
            type="button"
            role="option"
            :aria-selected="idx === wb.activeIndex.value"
            class="min-h-11 shrink-0 rounded-md border px-3 py-2 text-left text-xs cursor-pointer md:min-h-0"
            :class="
              idx === wb.activeIndex.value
                ? 'border-accent bg-surface font-medium text-ink'
                : 'border-border bg-surface-subtle text-ink-secondary hover:text-ink'
            "
            @click="wb.activeIndex.value = idx"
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
          :download-url="wb.activeItem.value?.outputUrl ?? ''"
          :download-name="wb.activeItem.value?.outputName ?? ''"
          :download-label="
            wb.activeItem.value?.outputName
              ? `Download ${wb.activeItem.value.outputName}`
              : 'Download'
          "
          :share-file="wb.activeItem.value?.outputFile ?? null"
          clear-label="Reset"
          :disabled="wb.processing.value"
          @downloaded="wb.session.markClean()"
          @shared="wb.session.markClean()"
          @clear="wb.handleClearAll"
        >
          <UiButton
            v-if="wb.completedItems.value.length > 1"
            variant="outline"
            :disabled="wb.processing.value || wb.zipBuilding.value"
            @click="wb.handleDownloadAllZip"
          >
            {{
              wb.zipBuilding.value
                ? 'Building ZIP…'
                : `Download All (${wb.completedItems.value.length}) (.zip)`
            }}
          </UiButton>
        </ActionExportBar>
        <a
          v-if="wb.activeItem.value?.outputUrl"
          ref="downloadAnchorRef"
          :href="wb.activeItem.value.outputUrl"
          :download="wb.activeItem.value.outputName"
          class="sr-only"
          tabindex="-1"
          aria-hidden="true"
        >
          Hidden shortcut download
        </a>
      </div>

      <InspectorPanel v-model:mobile-open="wb.mobileInspectorOpen.value" title="Output" collapsible>
        <div class="space-y-1.5">
          <span class="block text-[11px] font-medium text-ink-secondary">Format</span>
          <SegmentedControl
            :model-value="wb.formatChoice.value"
            :options="wb.formatOptions"
            label="Output format"
            @update:model-value="wb.setFormatChoice"
          />
          <p v-if="wb.unavailableOfflineFormats.value.length > 0" class="text-xs text-warning">
            Offline unavailable codecs: {{ wb.unavailableOfflineFormats.value.join(', ') }}
          </p>
        </div>

        <div class="space-y-1.5">
          <span class="block text-[11px] font-medium text-ink-secondary">Quality</span>
          <SegmentedControl
            :model-value="wb.activePreset.value"
            :options="wb.presetOptions"
            label="Quality preset"
            @update:model-value="wb.setPreset"
          />
        </div>

        <InspectorDisclosure
          v-model="wb.showAdvanced.value"
          label="Advanced"
          summary="quality, resize"
        >
          <UiSlider
            v-model="wb.quality.value"
            label="Fine quality"
            :min="20"
            :max="98"
            :step="1"
            :value-label="`${wb.quality.value}%`"
            :disabled="wb.processing.value"
          />

          <div class="space-y-2">
            <span class="block text-[11px] font-medium text-ink-secondary">
              Max dimensions (aspect-locked)
            </span>
            <div class="grid grid-cols-2 gap-2">
              <UiInput
                v-model="wb.maxWidthStr.value"
                label="Max width"
                type="number"
                placeholder="Original"
                monospace
              />
              <UiInput
                v-model="wb.maxHeightStr.value"
                label="Max height"
                type="number"
                placeholder="Original"
                monospace
              />
            </div>
            <UiButton
              variant="outline"
              compact
              :disabled="wb.processing.value || wb.blockedByGuardrail.value"
              class="w-full"
              @click="wb.compressAllItems"
            >
              Apply resize
            </UiButton>
          </div>
        </InspectorDisclosure>

        <div class="border-t border-border pt-3">
          <FileDropzone
            title="Add more images"
            accept=".jpg,.jpeg,.png,.webp,image/*"
            multiple
            compact
            button-label="Add images"
            :disabled="wb.processing.value"
            @files="wb.handleFilesPicked"
          />
          <p class="mt-2.5 text-[11px] leading-relaxed text-ink-muted">
            EXIF &amp; GPS metadata are stripped automatically on export.
          </p>
        </div>
      </InspectorPanel>
    </div>

    <UiToast :toast="wb.toast" />
  </section>

  <WindowDropVeil :visible="wb.isWindowDragOver.value" />
</template>
