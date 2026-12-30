<script setup lang="ts">
import '@tools/ui/styles/workbench.css';
import { useId } from 'vue';
import {
  ActionExportBar,
  InspectorPanel,
  SegmentedControl,
  ToolFeedbackRegion,
  UiButton,
  UiSwitch,
  UiToast,
  WorkbenchHeader,
} from '@tools/ui';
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
const wb = useResumeWorkbench();

const INSPECTOR_GROUPS = [
  {
    label: 'Template',
    options: RESUME_TEMPLATE_OPTIONS,
    get: () => wb.doc.value.template,
    set: wb.setTemplate,
  },
  {
    label: 'Page size',
    options: RESUME_PAGE_SIZE_OPTIONS,
    get: () => wb.doc.value.pageSize,
    set: wb.setPageSize,
  },
  {
    label: 'Spacing',
    options: RESUME_DENSITY_OPTIONS,
    get: () => wb.doc.value.density,
    set: wb.setDensity,
  },
] as const;
</script>

<template>
  <section
    class="flex w-full flex-1 flex-col gap-3.5 py-1"
    :class="wb.isDraggingJson.value ? 'ring-2 ring-border-strong rounded-lg' : ''"
    @dragover.prevent="wb.isDraggingJson.value = true"
    @dragleave.self="wb.isDraggingJson.value = false"
    @drop.prevent="wb.onWorkbenchDrop"
  >
    <WorkbenchHeader
      :title="wb.tool.name"
      :meta="wb.headerMeta.value"
      :shortcuts="RESUME_SHORTCUTS"
      :shortcuts-open="wb.showShortcuts.value"
      @open-settings="wb.mobileInspectorOpen.value = true"
      @update:shortcuts-open="wb.showShortcuts.value = $event"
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
          @change="wb.onImportInputChange"
        />
        <SegmentedControl
          :model-value="wb.mobilePane.value"
          :options="RESUME_MOBILE_PANE_OPTIONS"
          label="Workspace view"
          compact
          class="lg:hidden"
          @update:model-value="wb.setMobilePane"
        />
      </template>
    </WorkbenchHeader>

    <ToolFeedbackRegion
      tool-id="resume"
      :processing="wb.processing.value"
      status-label="Generating ATS-clean PDF locally…"
      :cancellable="false"
      :warnings="wb.guardrailResult.value.softWarnings"
      :override-accepted="wb.atsPageWarningAccepted.value"
      :error-message="wb.errorMessage.value"
      :error-code="wb.errorCode.value"
      :show-diagnostics="wb.showDiagnostics.value"
      fallback-error="Could not generate resume PDF locally."
      file-mime="application/pdf"
      @override="wb.atsPageWarningAccepted.value = true"
      @dismiss-error="wb.clearError"
    >
      <template #error-actions>
        <UiButton variant="ghost" compact @click="wb.clearError">Dismiss</UiButton>
      </template>
    </ToolFeedbackRegion>

    <div
      v-if="wb.unsupportedGlyphs.value.length > 0"
      role="status"
      class="rounded-lg border border-border-strong bg-surface-subtle px-3 py-2 text-xs text-ink-secondary"
    >
      Standard PDF-14 fonts normalize Latin characters automatically. Unsupported non-Latin glyphs
      ({{ wb.unsupportedGlyphs.value.slice(0, 8).join(' ') }}) will be replaced with
      <span class="font-mono">?</span> in exported PDFs.
    </div>

    <div class="flex min-h-0 flex-1 flex-col gap-4 md:flex-row md:items-start">
      <div class="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
        <div
          v-if="wb.emptyResume.value"
          class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-border bg-surface-subtle px-3.5 py-2.5 text-xs text-ink-secondary"
        >
          <span>
            Start typing below, drop a <span class="font-mono">.resume.json</span> file, or load a
            complete example.
          </span>
          <UiButton variant="outline" compact @click="wb.handleLoadSample"> Load sample </UiButton>
        </div>

        <div class="grid min-h-0 flex-1 gap-4 lg:grid-cols-2">
          <div
            class="min-w-0"
            :class="wb.mobilePane.value === 'edit' ? 'block' : 'hidden lg:block'"
          >
            <ResumeSectionEditor :doc="wb.doc.value" @update="wb.updateDocument" />
          </div>
          <div
            class="flex min-h-0 min-w-0 flex-col"
            :class="wb.mobilePane.value === 'preview' ? 'flex' : 'hidden lg:flex'"
          >
            <div class="lg:sticky lg:top-4">
              <ResumePreviewSheet :plan="wb.layoutPlan.value" :is-empty="wb.emptyResume.value" />
            </div>
          </div>
        </div>

        <ActionExportBar
          :share-file="wb.exportedFile.value"
          clear-label="Reset"
          :disabled="wb.processing.value"
          @clear="wb.handleReset"
        >
          <UiButton
            variant="primary"
            shortcut="⌘S"
            :disabled="wb.processing.value"
            @click="wb.handleExportPdf"
          >
            {{ wb.processing.value ? 'Generating PDF…' : 'Download PDF' }}
          </UiButton>
          <UiButton
            variant="outline"
            shortcut="⌘⇧S"
            :disabled="wb.processing.value"
            @click="wb.handleExportJson"
          >
            Export .resume.json
          </UiButton>
        </ActionExportBar>
      </div>

      <InspectorPanel
        title="Layout & sections"
        :mobile-open="wb.mobileInspectorOpen.value"
        collapsible
        @update:mobile-open="wb.mobileInspectorOpen.value = $event"
      >
        <div
          v-for="(g, idx) in INSPECTOR_GROUPS"
          :key="g.label"
          class="space-y-1.5"
          :class="idx > 0 ? 'border-t border-border pt-3' : ''"
        >
          <p class="text-[11px] font-medium text-ink-secondary">{{ g.label }}</p>
          <SegmentedControl
            :model-value="g.get()"
            :options="g.options"
            :label="g.label"
            @update:model-value="g.set"
          />
        </div>

        <div class="space-y-2 border-t border-border pt-3">
          <p class="text-[11px] font-medium text-ink-secondary">Visible sections</p>
          <UiSwitch
            v-for="k in wb.doc.value.sectionOrder"
            :key="`vis-${k}`"
            :model-value="wb.doc.value.sectionVisibility[k]"
            :label="`Show ${RESUME_SECTION_LABELS[k]}`"
            @update:model-value="wb.setSectionVisibility(k, $event)"
          />
        </div>
      </InspectorPanel>
    </div>

    <UiToast :toast="wb.toast" />
  </section>
</template>
