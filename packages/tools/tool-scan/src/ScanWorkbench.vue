<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { ref } from 'vue';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  ProcessingGuardrailStrip,
  SegmentedControl,
  StagePreviewFrame,
  SuiteButton,
  SuiteToast,
  WindowDropVeil,
  WorkbenchHeader,
} from '@suite/ui';
import ScanInspector from './ScanInspector.vue';
import ScanPageStrip from './ScanPageStrip.vue';
import ScanQuadCanvas from './ScanQuadCanvas.vue';
import { useScanWorkbench } from './useScanWorkbench.ts';

const quadCanvasRef = ref<InstanceType<typeof ScanQuadCanvas> | null>(null);

const {
  tool,
  isWindowDragOver,
  stageCameraInputId,
  stageCameraInputRef,
  shortcutsList,
  viewModeOptions,
  pages,
  activePageId,
  viewMode,
  filterMode,
  pagePreset,
  exportFormat,
  pdfPageSize,
  contrast,
  jpegQuality,
  previewUrl,
  mobileInspectorOpen,
  showShortcuts,
  processing,
  processingProgress,
  statusLabel,
  exportedFile,
  guardrailWarnings,
  guardrailAccepted,
  acceptGuardrailOverride,
  errorMessage,
  errorCode,
  showDiagnostics,
  toast,
  activeIndex,
  activePage,
  totalInputBytes,
  stripItems,
  headerSummary,
  exportButtonLabel,
  needsGuardrailOverride,
  primaryFileMime,
  cancelPendingWork,
  clearError,
  handleIncomingFiles,
  onStageCameraInput,
  selectPage,
  movePage,
  rotatePageById,
  removePage,
  updateActiveQuad,
  autoDetectActiveCorners,
  resetActiveCorners,
  onViewModeChange,
  runExport,
  resetWorkbench,
} = useScanWorkbench({ quadCanvasRef });
</script>

<template>
  <section class="flex w-full flex-1 flex-col">
    <!-- Stage 1: Idle Intake -->
    <div
      v-if="pages.length === 0"
      class="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-8"
    >
      <header class="mb-6 text-center">
        <h1 class="text-xl font-medium tracking-tight text-ink">
          {{ tool.name }}
        </h1>
        <p class="mt-1.5 text-sm leading-relaxed text-ink-secondary">
          Dewarp paper documents and receipts, remove shadows, and export clean multi-page PDFs.
        </p>
      </header>

      <FileDropzone
        title="Drop document or receipt photos"
        description="Paste, pick from gallery, or add multiple pages for one PDF."
        formats="JPEG · PNG · WEBP"
        accept=".jpg,.jpeg,.png,.webp,image/*"
        multiple
        :disabled="processing"
        button-label="Choose photos"
        @files="handleIncomingFiles"
      />

      <!-- Direct mobile camera trigger (zero getUserMedia friction; hidden on desktop) -->
      <div class="mt-4 flex items-center justify-center md:hidden">
        <label :for="stageCameraInputId" class="sr-only">Scan with camera</label>
        <input
          :id="stageCameraInputId"
          ref="stageCameraInputRef"
          type="file"
          accept="image/*"
          capture="environment"
          :disabled="processing"
          class="sr-only"
          @change="onStageCameraInput"
        />
        <SuiteButton variant="outline" :disabled="processing" @click="stageCameraInputRef?.click()">
          Scan with camera
        </SuiteButton>
      </div>

      <div v-if="processing || errorMessage" class="mt-4 w-full space-y-3">
        <ProcessingGuardrailStrip
          :active="processing"
          :status-label
          :progress="processingProgress"
          @cancel="cancelPendingWork"
        />

        <DiagnosticsBanner
          v-if="showDiagnostics && errorMessage"
          variant="error"
          heading="Could not load photo"
          :description="errorMessage"
          :input="{
            toolId: 'scan',
            errorCode: errorCode || 'DECODE_FAILED',
            message: errorMessage,
            fileMime: primaryFileMime,
          }"
          @dismiss="clearError"
        />
      </div>
    </div>

    <!-- Stage 2: Active Perspective & Scan Cleanup Workbench -->
    <div v-else class="flex flex-1 flex-col gap-3">
      <WorkbenchHeader
        :title="tool.name"
        :meta="headerSummary"
        :shortcuts="shortcutsList"
        :shortcuts-open="showShortcuts"
        @open-settings="mobileInspectorOpen = true"
        @update:shortcuts-open="showShortcuts = $event"
      >
        <template #actions>
          <SegmentedControl
            :model-value="viewMode"
            :options="viewModeOptions"
            label="Workbench view"
            compact
            @update:model-value="onViewModeChange"
          />
        </template>
      </WorkbenchHeader>

      <ProcessingGuardrailStrip
        :active="processing"
        :status-label
        :progress="processingProgress"
        :warnings="guardrailWarnings"
        :override-accepted="guardrailAccepted"
        @cancel="cancelPendingWork"
        @override="acceptGuardrailOverride"
      />

      <DiagnosticsBanner
        v-if="showDiagnostics && errorMessage"
        variant="error"
        heading="Scan processing issue"
        :description="errorMessage"
        :input="{
          toolId: 'scan',
          errorCode: errorCode || 'PROCESS_FAILED',
          message: errorMessage,
          fileMime: primaryFileMime,
          fileSizeBytes: totalInputBytes,
        }"
        @dismiss="clearError"
      />

      <!-- Main desktop flex stage + collapsible right inspector -->
      <div class="flex flex-1 flex-col gap-3 md:flex-row md:items-start">
        <div class="flex min-w-0 flex-1 flex-col gap-3">
          <!-- Stage canvas: Corners quad editor OR live Before/After Preview -->
          <template v-if="activePage && viewMode === 'corners'">
            <ScanQuadCanvas
              ref="quadCanvasRef"
              :image-url="activePage.sourceUrl"
              :quad="activePage.quad"
              :page-number="activeIndex + 1"
              :disabled="processing"
              @update:quad="updateActiveQuad"
            />

            <div class="flex flex-wrap items-center gap-1.5">
              <SuiteButton
                variant="outline"
                compact
                :disabled="processing"
                @click="autoDetectActiveCorners"
              >
                Auto-detect corners
              </SuiteButton>
              <SuiteButton
                variant="outline"
                compact
                :disabled="processing"
                @click="resetActiveCorners"
              >
                Reset corners
              </SuiteButton>
              <SuiteButton
                variant="outline"
                compact
                shortcut="R"
                :disabled="processing"
                @click="activePage && rotatePageById(activePage.id)"
              >
                Rotate 90°
              </SuiteButton>
            </div>
          </template>

          <StagePreviewFrame
            v-else-if="activePage"
            :original-url="activePage.sourceUrl"
            :processed-url="previewUrl"
            original-label="Original"
            processed-label="Scanned"
            :alt="`Before and after scan preview for page ${activeIndex + 1}`"
          />

          <!-- Multi-page session strip -->
          <ScanPageStrip
            :pages="stripItems"
            :active-page-id
            :disabled="processing"
            @select="selectPage"
            @add-files="handleIncomingFiles"
            @move="movePage"
            @rotate="rotatePageById"
            @remove="removePage"
          />

          <!-- Self-framed 1-click export + single ghost Reset -->
          <ActionExportBar
            :share-file="exportedFile"
            clear-label="Reset"
            :disabled="processing"
            @clear="resetWorkbench"
          >
            <SuiteButton
              variant="primary"
              shortcut="⌘S"
              :disabled="processing || needsGuardrailOverride"
              @click="runExport"
            >
              {{ exportButtonLabel }}
            </SuiteButton>
          </ActionExportBar>
        </div>

        <ScanInspector
          :mobile-open="mobileInspectorOpen"
          :filter-mode
          :page-preset
          :export-format
          :pdf-page-size
          :contrast
          :jpeg-quality
          :disabled="processing"
          @update:mobile-open="mobileInspectorOpen = $event"
          @update:filter-mode="filterMode = $event"
          @update:page-preset="pagePreset = $event"
          @update:export-format="exportFormat = $event"
          @update:pdf-page-size="pdfPageSize = $event"
          @update:contrast="contrast = $event"
          @update:jpeg-quality="jpegQuality = $event"
        />
      </div>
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
