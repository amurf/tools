<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue';
import {
  detectDeviceProfile,
  evaluateGuardrails,
  getToolById,
  toExactArrayBuffer,
} from '@suite/core';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  InspectorPanel,
  ProcessingGuardrailStrip,
  SegmentedControl,
  ShortcutsPopover,
  SuiteButton,
  SuiteSwitch,
  SuiteToast,
  isPrimaryModifier,
  useKeyboardShortcuts,
  useToolSession,
  type SegmentedOption,
  type ShortcutDisplayItem,
} from '@suite/ui';
import ResumePreviewSheet from './ResumePreviewSheet.vue';
import ResumeSectionEditor from './ResumeSectionEditor.vue';
import { planResumeLayout } from './resume-layout.ts';
import { generateResumePdf } from './resume-pdf-engine.ts';
import {
  RESUME_JSON_MAX_BYTES,
  RESUME_SECTION_LABELS,
  ResumeImportError,
  createBlankResume,
  createSampleResume,
  deriveResumeBasename,
  detectUnsupportedResumeGlyphs,
  isResumeEmpty,
  parseResumeJson,
  serializeResumeJson,
  type ResumeDensity,
  type ResumeDocument,
  type ResumePageSize,
  type ResumeSectionKey,
  type ResumeTemplateId,
} from './resume-schema.ts';

const tool = getToolById('resume');
const session = useToolSession();

const shortcutsList: readonly ShortcutDisplayItem[] = [
  { keys: '⌘/Ctrl + S', label: 'Download ATS-clean PDF' },
  { keys: '⌘/Ctrl + Shift + S', label: 'Export .resume.json' },
  { keys: 'Esc', label: 'Close panel / shortcuts' },
  { keys: '?', label: 'Toggle shortcuts' },
];

const templateOptions: readonly SegmentedOption[] = [
  { value: 'classic', label: 'Classic' },
  { value: 'minimal', label: 'Minimal' },
  { value: 'compact', label: 'Compact' },
];

const pageSizeOptions: readonly SegmentedOption[] = [
  { value: 'letter', label: 'US Letter' },
  { value: 'a4', label: 'A4' },
];

const densityOptions: readonly SegmentedOption[] = [
  { value: 'compact', label: 'Compact' },
  { value: 'standard', label: 'Standard' },
  { value: 'relaxed', label: 'Relaxed' },
];

const mobilePaneOptions: readonly SegmentedOption[] = [
  { value: 'edit', label: 'Edit' },
  { value: 'preview', label: 'Preview' },
];

const TEMPLATE_LABELS: Readonly<Record<ResumeTemplateId, string>> = {
  classic: 'Classic',
  minimal: 'Minimal',
  compact: 'Compact',
};

const doc = shallowRef<ResumeDocument>(createBlankResume());
const editorRef = ref<InstanceType<typeof ResumeSectionEditor> | null>(null);
const mobilePane = ref<'edit' | 'preview'>('edit');
const mobileInspectorOpen = ref(false);
const showShortcuts = ref(false);
const exportingPdf = ref(false);
const importError = ref('');
const exportError = ref('');
const showDiagnostics = ref(false);
const toastMessage = ref('');
const atsPageWarningAccepted = ref(false);

const layoutPlan = computed(() => planResumeLayout(doc.value));
const emptyResume = computed(() => isResumeEmpty(doc.value));
const unsupportedGlyphs = computed(() => detectUnsupportedResumeGlyphs(doc.value));

const guardrailResult = computed(() =>
  evaluateGuardrails({
    toolId: 'resume',
    device: detectDeviceProfile(),
    pageCount: layoutPlan.value.pages.length,
  }),
);

function updateDocument(next: ResumeDocument): void {
  doc.value = next;
  importError.value = '';
  exportError.value = '';
  if (!isResumeEmpty(next)) {
    session.markDirty();
  }
}

function setTemplate(value: string): void {
  const template: ResumeTemplateId = value === 'minimal' || value === 'compact' ? value : 'classic';
  updateDocument({ ...doc.value, template });
}

function setPageSize(value: string): void {
  const pageSize: ResumePageSize = value === 'a4' ? 'a4' : 'letter';
  updateDocument({ ...doc.value, pageSize });
}

function setDensity(value: string): void {
  const density: ResumeDensity = value === 'compact' || value === 'relaxed' ? value : 'standard';
  updateDocument({ ...doc.value, density });
}

function setMobilePane(value: string): void {
  mobilePane.value = value === 'preview' ? 'preview' : 'edit';
}

function setSectionVisibility(key: ResumeSectionKey, visible: boolean): void {
  updateDocument({
    ...doc.value,
    sectionVisibility: { ...doc.value.sectionVisibility, [key]: visible },
  });
}

function handleStartBlank(): void {
  doc.value = createBlankResume();
  importError.value = '';
  exportError.value = '';
  showDiagnostics.value = false;
  atsPageWarningAccepted.value = false;
  session.markClean();
  mobilePane.value = 'edit';
  editorRef.value?.focusFullName();
}

function handleLoadSample(): void {
  doc.value = createSampleResume();
  importError.value = '';
  exportError.value = '';
  showDiagnostics.value = false;
  atsPageWarningAccepted.value = false;
  session.markDirty();
  toastMessage.value = 'Sample resume loaded locally.';
}

async function handleImportFiles(files: File[]): Promise<void> {
  const file = files[0];
  if (!file) return;
  importError.value = '';
  exportError.value = '';
  showDiagnostics.value = false;

  if (file.size > RESUME_JSON_MAX_BYTES) {
    importError.value = 'Resume JSON file exceeds the 1 MB import limit.';
    return;
  }

  try {
    const text = await file.text();
    const imported = parseResumeJson(text, file.size);
    doc.value = imported;
    atsPageWarningAccepted.value = false;
    session.markDirty();
    toastMessage.value = 'Imported .resume.json locally.';
  } catch (error: unknown) {
    if (error instanceof ResumeImportError) {
      importError.value = error.message;
    } else {
      importError.value = 'Could not read resume JSON file.';
    }
  }
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = session.urls.create(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => {
    session.urls.revoke(url);
  }, 1500);
}

async function handleExportPdf(): Promise<void> {
  if (exportingPdf.value) return;
  exportError.value = '';
  showDiagnostics.value = false;
  exportingPdf.value = true;

  try {
    const { bytes, pageCount } = await generateResumePdf(doc.value);
    const filename = `${deriveResumeBasename(doc.value.basics.fullName)}.pdf`;
    const blob = new Blob([toExactArrayBuffer(bytes)], { type: 'application/pdf' });
    triggerBlobDownload(blob, filename);
    session.markClean();
    toastMessage.value = `Downloaded ${filename} (${pageCount} ${pageCount === 1 ? 'page' : 'pages'}).`;
  } catch {
    exportError.value =
      'Could not generate PDF locally (if offline, download all tools in About while online).';
    showDiagnostics.value = true;
  } finally {
    exportingPdf.value = false;
  }
}

function handleExportJson(): void {
  exportError.value = '';
  const jsonText = serializeResumeJson(doc.value);
  const filename = `${deriveResumeBasename(doc.value.basics.fullName)}.resume.json`;
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  triggerBlobDownload(blob, filename);
  session.markClean();
  toastMessage.value = `Exported ${filename}.`;
}

function handleWipe(): void {
  doc.value = createBlankResume();
  importError.value = '';
  exportError.value = '';
  showDiagnostics.value = false;
  atsPageWarningAccepted.value = false;
  mobileInspectorOpen.value = false;
  session.urls.revokeAll();
  session.markClean();
  toastMessage.value = 'Resume fields wiped.';
}

onBeforeUnmount(() => {
  session.urls.revokeAll();
});

useKeyboardShortcuts(() => [
  {
    id: 'toggle-shortcuts',
    keys: '?',
    label: 'Toggle shortcuts',
    match: (e) => e.key === '?' && !e.metaKey && !e.ctrlKey && !e.altKey,
    handler: () => {
      showShortcuts.value = !showShortcuts.value;
    },
  },
  {
    id: 'export-json',
    keys: '⌘⇧S',
    label: 'Export .resume.json',
    allowInInput: true,
    match: (e) => isPrimaryModifier(e) && e.shiftKey && e.key.toLowerCase() === 's',
    handler: () => {
      handleExportJson();
    },
  },
  {
    id: 'export-pdf',
    keys: '⌘S',
    label: 'Download ATS-clean PDF',
    allowInInput: true,
    match: (e) => isPrimaryModifier(e) && !e.shiftKey && e.key.toLowerCase() === 's',
    handler: () => {
      void handleExportPdf();
    },
  },
  {
    id: 'escape',
    keys: 'Esc',
    label: 'Close panel / shortcuts',
    allowInInput: true,
    match: (e) => e.key === 'Escape',
    handler: () => {
      if (showShortcuts.value) showShortcuts.value = false;
      else if (mobileInspectorOpen.value) mobileInspectorOpen.value = false;
    },
  },
]);
</script>

<template>
  <section class="flex w-full flex-1 flex-col gap-3.5 py-1">
    <!-- Slim Single-Row Header -->
    <header class="flex items-start justify-between gap-3 sm:items-center">
      <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
        <h1 class="shrink-0 text-sm font-medium tracking-tight text-ink">
          {{ tool.name }}
        </h1>
        <span class="hidden h-3.5 w-px shrink-0 bg-border sm:inline-block" aria-hidden="true" />
        <p class="w-full truncate font-mono text-xs text-ink-secondary tabular-nums sm:w-auto">
          {{ layoutPlan.pages.length }} {{ layoutPlan.pages.length === 1 ? 'page' : 'pages' }} ·
          {{ TEMPLATE_LABELS[doc.template] }} · {{ doc.pageSize === 'a4' ? 'A4' : 'US Letter' }} ·
          Stays on your device
        </p>
      </div>

      <div class="flex shrink-0 items-center gap-2">
        <SegmentedControl
          :model-value="mobilePane"
          :options="mobilePaneOptions"
          label="Workspace pane"
          compact
          class="lg:hidden"
          @update:model-value="setMobilePane"
        />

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
    <div
      v-if="importError || exportError"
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

    <DiagnosticsBanner
      v-if="showDiagnostics"
      variant="error"
      :input="{
        toolId: 'resume',
        errorCode: 'PDF_EXPORT_FAILED',
        message: 'Could not generate resume PDF locally.',
        fileMime: 'application/pdf',
      }"
      @dismiss="showDiagnostics = false"
    />

    <!-- Main Workbench: Structured Editor + Live Print Preview + Collapsible 268px Inspector -->
    <div class="flex min-h-0 flex-1 flex-col gap-4 md:flex-row">
      <div class="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
        <!-- Quick Entry Actions (Start blank / Load sample / Import .resume.json) -->
        <div
          class="flex flex-col gap-2.5 rounded-lg border border-border bg-surface p-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <div class="flex flex-wrap items-center gap-2">
            <SuiteButton variant="outline" compact @click="handleLoadSample">
              Load sample
            </SuiteButton>
            <SuiteButton variant="ghost" compact @click="handleStartBlank">
              Start blank
            </SuiteButton>
          </div>

          <div class="w-full sm:max-w-xs">
            <FileDropzone
              compact
              title="Drop .resume.json (≤ 1 MB)"
              accept=".json,application/json"
              button-label="Import .resume.json"
              @files="handleImportFiles"
            />
          </div>
        </div>

        <!-- Side-by-side on lg+, Segmented Edit / Preview on smaller screens -->
        <div class="grid min-h-0 flex-1 gap-4 lg:grid-cols-2">
          <div class="min-w-0" :class="mobilePane === 'edit' ? 'block' : 'hidden lg:block'">
            <ResumeSectionEditor ref="editorRef" :doc @update="updateDocument" />
          </div>

          <div
            class="flex min-h-0 min-w-0 flex-col"
            :class="mobilePane === 'preview' ? 'flex' : 'hidden lg:flex'"
          >
            <ResumePreviewSheet :plan="layoutPlan" :is-empty="emptyResume" />
          </div>
        </div>

        <!-- Pinned Bottom Action / Export Bar -->
        <div
          class="sticky bottom-0 -mx-4 border-t border-border bg-surface px-4 py-2.5 md:static md:mx-0 md:rounded-lg md:border md:px-3.5"
        >
          <ActionExportBar clear-label="Wipe" :disabled="exportingPdf" @clear="handleWipe">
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
      </div>

      <!-- Desktop 268px Inspector / Mobile Bottom Sheet -->
      <InspectorPanel
        title="Layout & Sections"
        :mobile-open="mobileInspectorOpen"
        collapsible
        @update:mobile-open="mobileInspectorOpen = $event"
      >
        <div class="space-y-4">
          <div class="space-y-1.5">
            <p class="text-[11px] font-medium text-ink-secondary">Template</p>
            <SegmentedControl
              :model-value="doc.template"
              :options="templateOptions"
              label="Template"
              @update:model-value="setTemplate"
            />
          </div>

          <div class="space-y-1.5 border-t border-border pt-3">
            <p class="text-[11px] font-medium text-ink-secondary">Page size</p>
            <SegmentedControl
              :model-value="doc.pageSize"
              :options="pageSizeOptions"
              label="Page size"
              @update:model-value="setPageSize"
            />
          </div>

          <div class="space-y-1.5 border-t border-border pt-3">
            <p class="text-[11px] font-medium text-ink-secondary">Spacing</p>
            <SegmentedControl
              :model-value="doc.density"
              :options="densityOptions"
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
        </div>
      </InspectorPanel>
    </div>

    <SuiteToast :message="toastMessage" tone="success" @dismiss="toastMessage = ''" />
  </section>
</template>
