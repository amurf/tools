import { computed, onBeforeUnmount, ref, shallowRef } from 'vue';
import {
  detectDeviceProfile,
  evaluateGuardrails,
  getToolById,
  toExactArrayBuffer,
  triggerBrowserDownload,
} from '@suite/core';
import {
  isPrimaryModifier,
  useKeyboardShortcuts,
  useToolSession,
  useWindowFileIntake,
  type SegmentedOption,
  type ShortcutDisplayItem,
} from '@suite/ui';
import { planResumeLayout } from './resume-layout.ts';
import { generateResumePdf } from './resume-pdf-engine.ts';
import {
  RESUME_JSON_MAX_BYTES,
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

export const RESUME_SHORTCUTS: readonly ShortcutDisplayItem[] = [
  { keys: '⌘/Ctrl + S', label: 'Download ATS-clean PDF' },
  { keys: '⌘/Ctrl + Shift + S', label: 'Export .resume.json' },
  { keys: 'Esc', label: 'Close panel / shortcuts' },
  { keys: '?', label: 'Toggle shortcuts' },
];

export const RESUME_TEMPLATE_OPTIONS: readonly SegmentedOption[] = [
  { value: 'classic', label: 'Classic' },
  { value: 'minimal', label: 'Minimal' },
  { value: 'compact', label: 'Compact' },
];

export const RESUME_PAGE_SIZE_OPTIONS: readonly SegmentedOption[] = [
  { value: 'letter', label: 'US Letter' },
  { value: 'a4', label: 'A4' },
];

export const RESUME_DENSITY_OPTIONS: readonly SegmentedOption[] = [
  { value: 'compact', label: 'Compact' },
  { value: 'standard', label: 'Standard' },
  { value: 'relaxed', label: 'Relaxed' },
];

export const RESUME_MOBILE_PANE_OPTIONS: readonly SegmentedOption[] = [
  { value: 'edit', label: 'Edit' },
  { value: 'preview', label: 'Preview' },
];

const TEMPLATE_LABELS: Readonly<Record<ResumeTemplateId, string>> = {
  classic: 'Classic',
  minimal: 'Minimal',
  compact: 'Compact',
};

export function useResumeWorkbench() {
  const tool = getToolById('resume');
  const session = useToolSession();

  const doc = shallowRef<ResumeDocument>(createBlankResume());
  const mobilePane = ref<'edit' | 'preview'>('edit');
  const mobileInspectorOpen = ref(false);
  const showShortcuts = ref(false);
  const isDraggingJson = ref(false);
  const exportingPdf = ref(false);
  const lastExportedFile = shallowRef<File | null>(null);
  const importError = ref('');
  const exportError = ref('');
  const showDiagnostics = ref(false);
  const toastMessage = ref('');
  const toastTone = ref<'default' | 'success' | 'warning' | 'danger'>('default');
  const atsPageWarningAccepted = ref(false);

  const layoutPlan = computed(() => planResumeLayout(doc.value));
  const emptyResume = computed(() => isResumeEmpty(doc.value));
  const unsupportedGlyphs = computed(() => detectUnsupportedResumeGlyphs(doc.value));

  const headerMeta = computed(() => {
    const count = layoutPlan.value.pages.length;
    const pageLabel = count === 1 ? '1 page' : `${count} pages`;
    const sizeLabel = doc.value.pageSize === 'a4' ? 'A4' : 'US Letter';
    return `${pageLabel} · ${TEMPLATE_LABELS[doc.value.template]} · ${sizeLabel} · Stays on your device`;
  });

  const guardrailResult = computed(() =>
    evaluateGuardrails({
      toolId: 'resume',
      device: detectDeviceProfile(),
      pageCount: layoutPlan.value.pages.length,
    }),
  );

  function showToast(
    message: string,
    tone: 'default' | 'success' | 'warning' | 'danger' = 'default',
  ): void {
    toastMessage.value = message;
    toastTone.value = tone;
  }

  function updateDocument(next: ResumeDocument): void {
    doc.value = next;
    importError.value = '';
    exportError.value = '';
    if (!isResumeEmpty(next)) {
      session.markDirty();
    }
  }

  function setTemplate(value: string): void {
    const template: ResumeTemplateId =
      value === 'minimal' || value === 'compact' ? value : 'classic';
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

  function handleLoadSample(): void {
    doc.value = createSampleResume();
    importError.value = '';
    exportError.value = '';
    showDiagnostics.value = false;
    atsPageWarningAccepted.value = false;
    session.markDirty();
    showToast('Sample resume loaded locally.', 'success');
  }

  async function importResumeFile(file: File): Promise<void> {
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
      showToast('Imported .resume.json locally.', 'success');
    } catch (error: unknown) {
      if (error instanceof ResumeImportError) {
        importError.value = error.message;
      } else {
        importError.value = 'Could not read resume JSON file.';
      }
    }
  }

  function onImportInputChange(event: Event): void {
    if (!(event.target instanceof HTMLInputElement)) return;
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) {
      void importResumeFile(file);
    }
  }

  function onWorkbenchDrop(event: DragEvent): void {
    isDraggingJson.value = false;
    const file = event.dataTransfer?.files[0];
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.json') || file.type === 'application/json') {
      void importResumeFile(file);
    }
  }

  let lastExportUrl = '';

  function triggerBlobDownload(blob: Blob, filename: string): void {
    if (lastExportUrl) {
      session.urls.revoke(lastExportUrl);
      lastExportUrl = '';
    }
    const url = session.urls.create(blob);
    lastExportUrl = url;
    triggerBrowserDownload(url, filename);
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
      lastExportedFile.value = new File([blob], filename, { type: 'application/pdf' });
      triggerBlobDownload(blob, filename);
      session.markClean();
      showToast(
        `Downloaded ${filename} (${pageCount} ${pageCount === 1 ? 'page' : 'pages'}).`,
        'success',
      );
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
    showToast(`Exported ${filename}.`, 'success');
  }

  function handleReset(): void {
    doc.value = createBlankResume();
    importError.value = '';
    exportError.value = '';
    showDiagnostics.value = false;
    atsPageWarningAccepted.value = false;
    mobileInspectorOpen.value = false;
    lastExportedFile.value = null;
    lastExportUrl = '';
    session.urls.revokeAll();
    session.markClean();
    showToast('Resume fields reset.', 'default');
  }

  useWindowFileIntake({
    preventDropNavigation: () => true,
  });

  onBeforeUnmount(() => {
    lastExportedFile.value = null;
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
      keys: '⌘/Ctrl + Shift + S',
      label: 'Export .resume.json',
      allowInInput: true,
      match: (e) => isPrimaryModifier(e) && e.shiftKey && e.key.toLowerCase() === 's',
      handler: () => {
        handleExportJson();
      },
    },
    {
      id: 'export-pdf',
      keys: '⌘/Ctrl + S',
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

  return {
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
    toastMessage,
    toastTone,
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
  };
}
