<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { ref, shallowRef } from 'vue';
import { formatByteSize } from '@suite/core';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  InspectorPanel,
  ProcessingGuardrailStrip,
  SegmentedControl,
  SuiteButton,
  SuiteInput,
  SuiteToast,
  WindowDropVeil,
  WorkbenchHeader,
} from '@suite/ui';
import EditInspector from './EditInspector.vue';
import { useEditWorkbench } from './useEditWorkbench.ts';

const canvasRef = ref<HTMLCanvasElement | null>(null);
const downloadAnchorRef = shallowRef<HTMLAnchorElement | null>(null);

const {
  tool,
  isWindowDragOver,
  editGroupOptions,
  shortcutsList,
  sourceFile,
  previewUrl,
  canvasWidth,
  canvasHeight,
  scaledForMobile,
  metadata,
  inspecting,
  canvasActivated,
  activeGroup,
  activeTool,
  markupColor,
  markupThickness,
  textDraft,
  pendingTextPoint,
  exportFormat,
  showExif,
  draftCropRect,
  exportedUrl,
  exportedName,
  exportedFile,
  mobileInspectorOpen,
  showShortcuts,
  guardrailWarnings,
  guardrailAccepted,
  acceptGuardrailOverride,
  fatalGuardrailMessage,
  errorMessage,
  showDiagnostics,
  toast,
  hasVisualEdits,
  needsOrientationBake,
  canUndo,
  canRedo,
  blockedByGuardrail,
  handleUndo,
  handleRedo,
  handleRotate90,
  handleFlipH,
  handleFlipV,
  handleApplyCrop,
  handleCancelCrop,
  handleCommitText,
  onStagePointerDown,
  onCanvasPointerDown,
  onCanvasPointerMove,
  onCanvasPointerUp,
  handleFilesPicked,
  setEditGroup,
  selectTool,
  handleExport,
  handleCopyImage,
  handleReset,
} = useEditWorkbench({ canvasRef, downloadAnchorRef });
</script>

<template>
  <!-- STAGE 1: Centered focal dropzone + clipboard paste -->
  <section
    v-if="!sourceFile"
    class="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center py-8"
  >
    <header class="mb-6 text-center">
      <h1 class="text-xl font-medium tracking-tight text-ink">
        {{ tool.name }}
      </h1>
      <p class="mt-1.5 text-sm leading-relaxed text-ink-secondary">
        Redact, annotate, crop, inspect, and losslessly strip photo EXIF metadata.
      </p>
    </header>

    <FileDropzone
      title="Drop an image to edit or redact"
      formats="JPEG · PNG · WEBP · PASTE ⌘/Ctrl+V"
      accept=".jpg,.jpeg,.png,.webp,image/*"
      button-label="Choose image"
      @files="handleFilesPicked"
    />

    <p v-if="errorMessage" role="alert" class="mt-3 text-xs text-danger">
      {{ errorMessage }}
    </p>
  </section>

  <!-- STAGE 2: Live single-image editor workbench -->
  <section v-else class="flex w-full flex-1 flex-col gap-3.5 py-1">
    <WorkbenchHeader
      v-model:shortcuts-open="showShortcuts"
      :title="tool.name"
      :shortcuts="shortcutsList"
      @open-settings="mobileInspectorOpen = true"
    >
      <template #meta>
        {{ sourceFile.name }} · {{ formatByteSize(sourceFile.size) }}
        <span v-if="canvasWidth > 0"> · {{ canvasWidth }}×{{ canvasHeight }} px</span>
        <span v-if="scaledForMobile && hasVisualEdits" class="text-warning">
          · Scaled for mobile memory
        </span>
      </template>

      <template #actions>
        <SuiteButton
          variant="outline"
          compact
          :disabled="!canUndo"
          shortcut="⌘Z"
          @click="handleUndo"
        >
          Undo
        </SuiteButton>
        <SuiteButton
          variant="outline"
          compact
          :disabled="!canRedo"
          shortcut="⌘⇧Z"
          @click="handleRedo"
        >
          Redo
        </SuiteButton>
      </template>
    </WorkbenchHeader>

    <ProcessingGuardrailStrip
      :warnings="guardrailWarnings"
      :override-accepted="guardrailAccepted"
      :fatal-message="fatalGuardrailMessage"
      @override="acceptGuardrailOverride"
    />

    <!-- 3-Mode Grouped Toolbar (shows only active mode's sub-tools) -->
    <div
      role="toolbar"
      aria-label="Editor tools"
      class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface px-2.5 py-1.5"
    >
      <SegmentedControl
        :model-value="activeGroup"
        :options="editGroupOptions"
        label="Editor mode"
        compact
        @update:model-value="setEditGroup"
      />

      <div v-if="activeGroup === 'redact'" class="flex flex-wrap items-center gap-1">
        <SuiteButton
          :variant="activeTool === 'redact-box' ? 'primary' : 'ghost'"
          compact
          shortcut="B"
          @click="selectTool('redact-box')"
        >
          Box
        </SuiteButton>
        <SuiteButton
          :variant="activeTool === 'redact-blur' ? 'primary' : 'ghost'"
          compact
          @click="selectTool('redact-blur')"
        >
          Blur
        </SuiteButton>
        <SuiteButton
          :variant="activeTool === 'redact-pixelate' ? 'primary' : 'ghost'"
          compact
          @click="selectTool('redact-pixelate')"
        >
          Pixelate
        </SuiteButton>
      </div>

      <div v-else-if="activeGroup === 'markup'" class="flex flex-wrap items-center gap-1">
        <SuiteButton
          :variant="activeTool === 'arrow' ? 'primary' : 'ghost'"
          compact
          shortcut="A"
          @click="selectTool('arrow')"
        >
          Arrow
        </SuiteButton>
        <SuiteButton
          :variant="activeTool === 'rect' ? 'primary' : 'ghost'"
          compact
          @click="selectTool('rect')"
        >
          Rect
        </SuiteButton>
        <SuiteButton
          :variant="activeTool === 'ellipse' ? 'primary' : 'ghost'"
          compact
          @click="selectTool('ellipse')"
        >
          Ellipse
        </SuiteButton>
        <SuiteButton
          :variant="activeTool === 'line' ? 'primary' : 'ghost'"
          compact
          @click="selectTool('line')"
        >
          Line
        </SuiteButton>
        <SuiteButton
          :variant="activeTool === 'text' ? 'primary' : 'ghost'"
          compact
          shortcut="T"
          @click="selectTool('text')"
        >
          Text
        </SuiteButton>
      </div>

      <div v-else class="flex flex-wrap items-center gap-1">
        <SuiteButton
          :variant="activeTool === 'crop' ? 'primary' : 'ghost'"
          compact
          shortcut="C"
          @click="selectTool('crop')"
        >
          Crop
        </SuiteButton>
        <SuiteButton variant="ghost" compact shortcut="R" @click="handleRotate90">
          Rotate 90°
        </SuiteButton>
        <SuiteButton variant="ghost" compact @click="handleFlipH"> Flip H </SuiteButton>
        <SuiteButton variant="ghost" compact @click="handleFlipV"> Flip V </SuiteButton>
      </div>
    </div>

    <!-- Inline crop confirmation bar -->
    <div
      v-if="activeTool === 'crop' && draftCropRect && draftCropRect.width > 0.02"
      class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-strong bg-surface-subtle px-3.5 py-2 text-xs"
    >
      <span class="text-ink-secondary">Crop selection ready.</span>
      <div class="flex items-center gap-2">
        <SuiteButton variant="primary" compact @click="handleApplyCrop"> Apply crop </SuiteButton>
        <SuiteButton variant="ghost" compact @click="handleCancelCrop"> Cancel </SuiteButton>
      </div>
    </div>

    <!-- Inline text annotation prompt -->
    <form
      v-if="pendingTextPoint"
      class="flex flex-wrap items-end gap-2 rounded-md border border-border-strong bg-surface p-3"
      @submit.prevent="handleCommitText"
    >
      <div class="min-w-0 flex-1">
        <SuiteInput v-model="textDraft" label="Text label" placeholder="Type annotation text…" />
      </div>
      <SuiteButton type="submit" variant="primary" compact> Place text </SuiteButton>
      <SuiteButton variant="ghost" compact @click="pendingTextPoint = null"> Cancel </SuiteButton>
    </form>

    <DiagnosticsBanner
      v-if="showDiagnostics"
      variant="error"
      :description="errorMessage || 'Image export failed.'"
      :input="{
        toolId: 'edit',
        errorCode: 'EDIT_FAILED',
        message: errorMessage,
        fileMime: sourceFile.type,
        fileSizeBytes: sourceFile.size,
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
      <SuiteButton variant="outline" compact @click="handleExport"> Retry </SuiteButton>
    </div>

    <div class="flex flex-1 flex-col gap-4 md:flex-row">
      <!-- Live editable canvas stage -->
      <div class="flex min-w-0 flex-1 flex-col gap-3">
        <div
          class="suite-checker-backdrop flex min-h-72 flex-1 items-center justify-center overflow-auto rounded-lg border border-border p-4"
        >
          <canvas
            v-if="canvasActivated"
            ref="canvasRef"
            role="img"
            :aria-label="`Editable canvas for ${sourceFile.name}`"
            class="max-h-[58dvh] max-w-full cursor-crosshair touch-none rounded border border-border/60 bg-transparent"
            @pointerdown="onCanvasPointerDown"
            @pointermove="onCanvasPointerMove"
            @pointerup="onCanvasPointerUp"
            @pointercancel="onCanvasPointerUp"
          />
          <img
            v-else
            :src="previewUrl"
            :alt="`Editable canvas for ${sourceFile.name}`"
            draggable="false"
            class="max-h-[58dvh] max-w-full cursor-crosshair touch-none rounded border border-border/60 object-contain select-none"
            @pointerdown="onStagePointerDown"
            @pointermove="onCanvasPointerMove"
            @pointerup="onCanvasPointerUp"
            @pointercancel="onCanvasPointerUp"
          />
        </div>

        <ActionExportBar :share-file="exportedFile" clear-label="Reset" @clear="handleReset">
          <SuiteButton
            variant="primary"
            :disabled="blockedByGuardrail"
            shortcut="⌘S"
            @click="handleExport"
          >
            {{
              hasVisualEdits ? `Export ${exportFormat.toUpperCase()}` : 'Strip metadata losslessly'
            }}
          </SuiteButton>
          <SuiteButton
            variant="outline"
            :disabled="blockedByGuardrail"
            shortcut="⌘C"
            @click="handleCopyImage"
          >
            Copy image
          </SuiteButton>
        </ActionExportBar>
        <a
          v-if="exportedUrl"
          ref="downloadAnchorRef"
          :href="exportedUrl"
          :download="exportedName"
          class="sr-only"
          tabindex="-1"
          aria-hidden="true"
        >
          Hidden export download
        </a>
      </div>

      <!-- Contextual 268px Inspector -->
      <InspectorPanel v-model:mobile-open="mobileInspectorOpen" title="Inspector" collapsible>
        <EditInspector
          :active-group
          :markup-color
          :markup-thickness
          :has-visual-edits
          :export-format
          :needs-orientation-bake
          :inspecting
          :metadata
          :show-exif
          @update:markup-color="markupColor = $event"
          @update:markup-thickness="markupThickness = $event"
          @update:export-format="exportFormat = $event"
          @update:show-exif="showExif = $event"
        />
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
