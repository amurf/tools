<script setup lang="ts">
import '@tools/ui/styles/workbench.css';
import { ref, shallowRef } from 'vue';
import { formatByteSize } from '@tools/core';
import {
  ActionExportBar,
  InspectorPanel,
  SegmentedControl,
  ToolFeedbackRegion,
  ToolIntakeStage,
  UiButton,
  UiInput,
  UiToast,
  WindowDropVeil,
  WorkbenchHeader,
} from '@tools/ui';
import type { EditToolMode } from './editor-engine.ts';
import EditInspector from './EditInspector.vue';
import { useEditWorkbench, type EditGroup } from './useEditWorkbench.ts';

const canvasRef = ref<HTMLCanvasElement | null>(null);
const downloadAnchorRef = shallowRef<HTMLAnchorElement | null>(null);
const wb = useEditWorkbench({ canvasRef, downloadAnchorRef });

const GROUP_TOOLS: Readonly<
  Record<
    Exclude<EditGroup, 'trim'>,
    readonly { mode: EditToolMode; label: string; shortcut?: string }[]
  >
> = {
  redact: [
    { mode: 'redact-box', label: 'Box', shortcut: 'B' },
    { mode: 'redact-blur', label: 'Blur' },
    { mode: 'redact-pixelate', label: 'Pixelate' },
  ],
  markup: [
    { mode: 'arrow', label: 'Arrow', shortcut: 'A' },
    { mode: 'rect', label: 'Rect' },
    { mode: 'ellipse', label: 'Ellipse' },
    { mode: 'line', label: 'Line' },
    { mode: 'text', label: 'Text', shortcut: 'T' },
  ],
};

const TRIM_ACTIONS = [
  { label: 'Rotate 90°', shortcut: 'R', run: wb.handleRotate90 },
  { label: 'Flip H', run: wb.handleFlipH },
  { label: 'Flip V', run: wb.handleFlipV },
] as const;
</script>

<template>
  <ToolIntakeStage
    v-if="!wb.sourceFile.value"
    :title="wb.tool.name"
    description="Redact, annotate, crop, inspect, and losslessly strip photo EXIF metadata."
    drop-title="Drop an image to edit or redact"
    formats="JPEG · PNG · WEBP · PASTE ⌘/Ctrl+V"
    accept=".jpg,.jpeg,.png,.webp,image/*"
    button-label="Choose image"
    :error-message="wb.errorMessage.value"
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
        {{ wb.sourceFile.value.name }} · {{ formatByteSize(wb.sourceFile.value.size) }}
        <span v-if="wb.canvasMeta.value.width > 0">
          · {{ wb.canvasMeta.value.width }}×{{ wb.canvasMeta.value.height }} px
        </span>
        <span
          v-if="wb.canvasMeta.value.scaledForMobile && wb.hasVisualEdits.value"
          class="text-warning"
        >
          · Scaled for mobile memory
        </span>
      </template>

      <template #actions>
        <UiButton
          variant="outline"
          compact
          :disabled="!wb.canUndo.value"
          shortcut="⌘Z"
          @click="wb.handleUndo"
        >
          Undo
        </UiButton>
        <UiButton
          variant="outline"
          compact
          :disabled="!wb.canRedo.value"
          shortcut="⌘⇧Z"
          @click="wb.handleRedo"
        >
          Redo
        </UiButton>
      </template>
    </WorkbenchHeader>

    <ToolFeedbackRegion
      tool-id="edit"
      :warnings="wb.guardrails.warnings.value"
      :override-accepted="wb.guardrails.overrideAccepted.value"
      :error-message="wb.errorMessage.value"
      error-code="EDIT_FAILED"
      :show-diagnostics="wb.showDiagnostics.value"
      fallback-error="Image export failed."
      :file-mime="wb.sourceFile.value.type"
      :file-size-bytes="wb.sourceFile.value.size"
      @override="wb.guardrails.acceptOverride"
      @dismiss-error="wb.clearError"
    >
      <template #error-actions>
        <UiButton variant="outline" compact @click="wb.handleExport">Retry</UiButton>
      </template>
    </ToolFeedbackRegion>

    <div
      role="toolbar"
      aria-label="Editor tools"
      class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface px-2.5 py-1.5"
    >
      <SegmentedControl
        :model-value="wb.activeGroup.value"
        :options="wb.editGroupOptions"
        label="Editor mode"
        compact
        @update:model-value="wb.setEditGroup"
      />

      <div v-if="wb.activeGroup.value !== 'trim'" class="flex flex-wrap items-center gap-1">
        <UiButton
          v-for="item in GROUP_TOOLS[wb.activeGroup.value]"
          :key="item.mode"
          :variant="wb.activeTool.value === item.mode ? 'primary' : 'ghost'"
          compact
          :shortcut="item.shortcut"
          @click="wb.selectTool(item.mode)"
        >
          {{ item.label }}
        </UiButton>
      </div>

      <div v-else class="flex flex-wrap items-center gap-1">
        <UiButton
          :variant="wb.activeTool.value === 'crop' ? 'primary' : 'ghost'"
          compact
          shortcut="C"
          @click="wb.selectTool('crop')"
        >
          Crop
        </UiButton>
        <UiButton
          v-for="action in TRIM_ACTIONS"
          :key="action.label"
          variant="ghost"
          compact
          :shortcut="'shortcut' in action ? action.shortcut : undefined"
          @click="action.run"
        >
          {{ action.label }}
        </UiButton>
      </div>
    </div>

    <div
      v-if="
        wb.activeTool.value === 'crop' &&
        wb.draftCropRect.value &&
        wb.draftCropRect.value.width > 0.02
      "
      class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-strong bg-surface-subtle px-3.5 py-2 text-xs"
    >
      <span class="text-ink-secondary">Crop selection ready.</span>
      <div class="flex items-center gap-2">
        <UiButton variant="primary" compact @click="wb.handleApplyCrop">Apply crop</UiButton>
        <UiButton variant="ghost" compact @click="wb.handleCancelCrop">Cancel</UiButton>
      </div>
    </div>

    <form
      v-if="wb.pendingTextPoint.value"
      class="flex flex-wrap items-end gap-2 rounded-md border border-border-strong bg-surface p-3"
      @submit.prevent="wb.handleCommitText"
    >
      <div class="min-w-0 flex-1">
        <UiInput
          v-model="wb.textDraft.value"
          label="Text label"
          placeholder="Type annotation text…"
        />
      </div>
      <UiButton type="submit" variant="primary" compact>Place text</UiButton>
      <UiButton variant="ghost" compact @click="wb.pendingTextPoint.value = null">Cancel</UiButton>
    </form>

    <div class="flex flex-1 flex-col gap-4 md:flex-row">
      <div class="flex min-w-0 flex-1 flex-col gap-3">
        <div
          class="ui-checker-backdrop flex min-h-72 flex-1 items-center justify-center overflow-auto rounded-lg border border-border p-4"
        >
          <canvas
            v-if="wb.canvasActivated.value"
            ref="canvasRef"
            role="img"
            :aria-label="`Editable canvas for ${wb.sourceFile.value.name}`"
            class="max-h-[58dvh] max-w-full cursor-crosshair touch-none rounded border border-border/60 bg-transparent"
            @pointerdown="wb.onCanvasPointerDown"
            @pointermove="wb.onCanvasPointerMove"
            @pointerup="wb.onCanvasPointerUp"
            @pointercancel="wb.onCanvasPointerUp"
          />
          <img
            v-else
            :src="wb.previewUrl.value"
            :alt="`Editable canvas for ${wb.sourceFile.value.name}`"
            draggable="false"
            class="max-h-[58dvh] max-w-full cursor-crosshair touch-none rounded border border-border/60 object-contain select-none"
            @pointerdown="wb.onStagePointerDown"
            @pointermove="wb.onCanvasPointerMove"
            @pointerup="wb.onCanvasPointerUp"
            @pointercancel="wb.onCanvasPointerUp"
          />
        </div>

        <ActionExportBar
          :share-file="wb.exportedFile.value"
          clear-label="Reset"
          @clear="wb.handleReset"
        >
          <UiButton
            variant="primary"
            :disabled="wb.guardrails.isBlocked.value"
            shortcut="⌘S"
            @click="wb.handleExport"
          >
            {{
              wb.hasVisualEdits.value
                ? `Export ${wb.exportFormat.value.toUpperCase()}`
                : 'Strip metadata losslessly'
            }}
          </UiButton>
          <UiButton
            variant="outline"
            :disabled="wb.guardrails.isBlocked.value"
            shortcut="⌘C"
            @click="wb.handleCopyImage"
          >
            Copy image
          </UiButton>
        </ActionExportBar>
        <a
          v-if="wb.exportedUrl.value"
          ref="downloadAnchorRef"
          :href="wb.exportedUrl.value"
          :download="wb.exportedName.value"
          class="sr-only"
          tabindex="-1"
          aria-hidden="true"
        >
          Hidden export download
        </a>
      </div>

      <InspectorPanel
        v-model:mobile-open="wb.mobileInspectorOpen.value"
        title="Inspector"
        collapsible
      >
        <EditInspector
          v-model:markup-color="wb.markupColor.value"
          v-model:markup-thickness="wb.markupThickness.value"
          v-model:export-format="wb.exportFormat.value"
          v-model:show-exif="wb.showExif.value"
          :active-group="wb.activeGroup.value"
          :has-visual-edits="wb.hasVisualEdits.value"
          :needs-orientation-bake="wb.needsOrientationBake.value"
          :inspecting="wb.inspecting.value"
          :metadata="wb.metadata.value"
        />
      </InspectorPanel>
    </div>

    <UiToast :toast="wb.toast" />
  </section>

  <WindowDropVeil :visible="wb.isWindowDragOver.value" />
</template>
