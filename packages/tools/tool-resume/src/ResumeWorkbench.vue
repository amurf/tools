<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { useId } from 'vue';
import {
  ActionExportBar,
  DiagnosticsBanner,
  InspectorPanel,
  ProcessingGuardrailStrip,
  SegmentedControl,
  SuiteButton,
  SuiteSwitch,
  SuiteToast,
  WorkbenchHeader,
} from '@suite/ui';
import ResumePreviewSheet from './ResumePreviewSheet.vue';
import ResumeSectionEditor from './ResumeSectionEditor.vue';
import { RESUME_SECTION_LABELS } from './resume-schema.ts';
import {
  RESUME_DENSITY_OPTIONS,
  RESUME_MOBILE_PANE_OPTIONS,
  RESUME_PAGE_SIZE_OPTIONS,
  RESUME_SHORTCUTS,
  RESUME_TEMPLATE_OPTIONS,
  useResumeWorkbench,
} from './useResumeWorkbench.ts';

const importInputId = useId();

const {
  tool,
  doc,
  mobilePane,
  mobileInspectorOpen,
  showShortcuts,
  isDraggingJson,
  exportingPdf,
  lastExportedFile,
  importError,
  exportError,
  showDiagnostics,
  toast,
  atsPageWarningAccepted,
  layoutPlan,
  emptyResume,
  unsupportedGlyphs,
  headerMeta,
  guardrailResult,
  updateDocument,
  setTemplate,
  setPageSize,
  setDensity,
  setMobilePane,
  setSectionVisibility,
  handleLoadSample,
  onImportInputChange,
  onWorkbenchDrop,
  handleExportPdf,
  handleExportJson,
  handleReset,
} = useResumeWorkbench();
</script>

<template>
  <section
    class="flex w-full flex-1 flex-col gap-3.5 py-1"
    :class="isDraggingJson ? 'ring-2 ring-border-strong rounded-lg' : ''"
    @dragover.prevent="isDraggingJson = true"
    @dragleave.self="isDraggingJson = false"
    @drop.prevent="onWorkbenchDrop"
  >
    <WorkbenchHeader
      :title="tool.name"
      :meta="headerMeta"
      :shortcuts="RESUME_SHORTCUTS"
      :shortcuts-open="showShortcuts"
      @open-settings="mobileInspectorOpen = true"
      @update:shortcuts-open="showShortcuts = $event"
    >
      <template #actions>
        <label
          :for="importInputId"
          class="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-md border border-border bg-surface px-2.5 text-xs font-medium text-ink-secondary hover:border-border-strong hover:text-ink md:min-h-7"
        >
          Import<span class="hidden sm:inline">&nbsp;.resume.json</span>
        </label>
        <input
          :id="importInputId"
          type="file"
          accept=".json,application/json"
          class="sr-only"
          aria-label="Import .resume.json"
          @change="onImportInputChange"
        />

        <SegmentedControl
          :model-value="mobilePane"
          :options="RESUME_MOBILE_PANE_OPTIONS"
          label="Workspace view"
          compact
          class="lg:hidden"
          @update:model-value="setMobilePane"
        />
      </template>
    </WorkbenchHeader>

    <!-- ATS >3 Page Soft Warning & Active Export Strip -->
    <ProcessingGuardrailStrip
      :active="exportingPdf"
      status-label="Generating ATS-clean PDF locally…"
      :cancellable="false"
      :warnings="guardrailResult.softWarnings"
      :override-accepted="atsPageWarningAccepted"
      @override="atsPageWarningAccepted = true"
    />

    <!-- Calm Inline Non-Latin Glyph Notice (Standard PDF-14 WinAnsi Policy) -->
    <div
      v-if="unsupportedGlyphs.length > 0"
      role="status"
      class="rounded-lg border border-border-strong bg-surface-subtle px-3 py-2 text-xs text-ink-secondary"
    >
      Standard PDF-14 fonts normalize Latin characters automatically. Unsupported non-Latin glyphs
      ({{ unsupportedGlyphs.slice(0, 8).join(' ') }}) will be replaced with
      <span class="font-mono">?</span> in exported PDFs.
    </div>

    <!-- Import / Export Error Notice -->
    <DiagnosticsBanner
      v-if="showDiagnostics"
      variant="error"
      :description="exportError || importError || 'Could not generate resume PDF locally.'"
      :input="{
        toolId: 'resume',
        errorCode: 'PDF_EXPORT_FAILED',
        message: 'Could not generate resume PDF locally.',
        fileMime: 'application/pdf',
      }"
      @dismiss="
        showDiagnostics = false;
        exportError = '';
        importError = '';
      "
    />

    <div
      v-else-if="importError || exportError"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-strong bg-surface p-3 text-xs text-danger"
    >
      <span>{{ importError || exportError }}</span>
      <SuiteButton
        variant="ghost"
        compact
        @click="
          importError = '';
          exportError = '';
        "
      >
        Dismiss
      </SuiteButton>
    </div>

    <!-- Main Workbench: Structured Editor + Live Print Preview + Self-Framed Action Bar | Collapsible Inspector -->
    <div class="flex min-h-0 flex-1 flex-col gap-4 md:flex-row md:items-start">
      <div class="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
        <!-- Blank-state sample loader (disappears as soon as content exists) -->
        <div
          v-if="emptyResume"
          class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-border bg-surface-subtle px-3.5 py-2.5 text-xs text-ink-secondary"
        >
          <span>
            Start typing below, drop a <span class="font-mono">.resume.json</span> file, or load a
            complete example.
          </span>
          <SuiteButton variant="outline" compact @click="handleLoadSample">
            Load sample
          </SuiteButton>
        </div>

        <!-- Side-by-side on lg+, Segmented Edit / Preview on smaller screens -->
        <div class="grid min-h-0 flex-1 gap-4 lg:grid-cols-2">
          <div class="min-w-0" :class="mobilePane === 'edit' ? 'block' : 'hidden lg:block'">
            <ResumeSectionEditor :doc @update="updateDocument" />
          </div>

          <div
            class="flex min-h-0 min-w-0 flex-col"
            :class="mobilePane === 'preview' ? 'flex' : 'hidden lg:flex'"
          >
            <div class="lg:sticky lg:top-4">
              <ResumePreviewSheet :plan="layoutPlan" :is-empty="emptyResume" />
            </div>
          </div>
        </div>

        <ActionExportBar
          :share-file="lastExportedFile"
          clear-label="Reset"
          :disabled="exportingPdf"
          @clear="handleReset"
        >
          <SuiteButton
            variant="primary"
            shortcut="⌘S"
            :disabled="exportingPdf"
            @click="handleExportPdf"
          >
            {{ exportingPdf ? 'Generating PDF…' : 'Download PDF' }}
          </SuiteButton>
          <SuiteButton
            variant="outline"
            shortcut="⌘⇧S"
            :disabled="exportingPdf"
            @click="handleExportJson"
          >
            Export .resume.json
          </SuiteButton>
        </ActionExportBar>
      </div>

      <!-- Desktop 268px Inspector / Mobile Bottom Sheet -->
      <InspectorPanel
        title="Layout & sections"
        :mobile-open="mobileInspectorOpen"
        collapsible
        @update:mobile-open="mobileInspectorOpen = $event"
      >
        <div class="space-y-1.5">
          <p class="text-[11px] font-medium text-ink-secondary">Template</p>
          <SegmentedControl
            :model-value="doc.template"
            :options="RESUME_TEMPLATE_OPTIONS"
            label="Template"
            @update:model-value="setTemplate"
          />
        </div>

        <div class="space-y-1.5 border-t border-border pt-3">
          <p class="text-[11px] font-medium text-ink-secondary">Page size</p>
          <SegmentedControl
            :model-value="doc.pageSize"
            :options="RESUME_PAGE_SIZE_OPTIONS"
            label="Page size"
            @update:model-value="setPageSize"
          />
        </div>

        <div class="space-y-1.5 border-t border-border pt-3">
          <p class="text-[11px] font-medium text-ink-secondary">Spacing</p>
          <SegmentedControl
            :model-value="doc.density"
            :options="RESUME_DENSITY_OPTIONS"
            label="Spacing"
            @update:model-value="setDensity"
          />
        </div>

        <div class="space-y-2 border-t border-border pt-3">
          <p class="text-[11px] font-medium text-ink-secondary">Visible sections</p>
          <SuiteSwitch
            v-for="sectionKey in doc.sectionOrder"
            :key="`vis-${sectionKey}`"
            :model-value="doc.sectionVisibility[sectionKey]"
            :label="`Show ${RESUME_SECTION_LABELS[sectionKey]}`"
            @update:model-value="setSectionVisibility(sectionKey, $event)"
          />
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
</template>
