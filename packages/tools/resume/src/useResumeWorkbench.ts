import { computed, ref, shallowRef } from 'vue';
import {
  detectDeviceProfile,
  evaluateGuardrails,
  toExactArrayBuffer,
  triggerBrowserDownload,
  type GuardrailPolicy,
} from '@tools/core';
import {
  cmdKeyShortcut,
  escapeKeyShortcut,
  useKeyboardShortcuts,
  useWorkbenchBase,
  type SegmentedOption,
  type ShortcutDisplayItem,
} from '@tools/ui';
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
  type ResumeDocument,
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

export const RESUME_GUARDRAIL_POLICY: GuardrailPolicy = {
  rules: [
    {
      code: 'RESUME_PAGES',
      metric: 'pageCount',
      mobileLimit: 3,
      desktopLimit: 3,
      formatMessage: () =>
        'Resume exceeds 3 pages; most ATS parsers and recruiters prefer 1–2 pages.',
    },
  ],
};

export function useResumeWorkbench() {
  const base = useWorkbenchBase({
    toolId: 'resume',
    defaultStatus: 'Generating ATS-clean PDF locally…',
    defaultErrorCode: 'PDF_EXPORT_FAILED',
    intake: { preventDropNavigation: () => true },
  });

  const doc = shallowRef<ResumeDocument>(createBlankResume());
  const mobilePane = ref<'edit' | 'preview'>('edit');
  const isDraggingJson = ref(false);
  const atsPageWarningAccepted = ref(false);
  let lastJsonUrl = '';

  const layoutPlan = computed(() => planResumeLayout(doc.value));
  const emptyResume = computed(() => isResumeEmpty(doc.value));
  const unsupportedGlyphs = computed(() => detectUnsupportedResumeGlyphs(doc.value));
  const headerMeta = computed(() => {
    const n = layoutPlan.value.pages.length;
    return `${n === 1 ? '1 page' : `${n} pages`} · ${TEMPLATE_LABELS[doc.value.template]} · ${doc.value.pageSize === 'a4' ? 'A4' : 'US Letter'} · Stays on your device`;
  });
  const guardrailResult = computed(() =>
    evaluateGuardrails(RESUME_GUARDRAIL_POLICY, {
      device: detectDeviceProfile(),
      pageCount: layoutPlan.value.pages.length,
    }),
  );

  function updateDocument(next: ResumeDocument): void {
    doc.value = next;
    base.clearError();
    if (!isResumeEmpty(next)) base.session.markDirty();
  }

  const setTemplate = (v: string) =>
    updateDocument({ ...doc.value, template: v === 'minimal' || v === 'compact' ? v : 'classic' });
  const setPageSize = (v: string) =>
    updateDocument({ ...doc.value, pageSize: v === 'a4' ? 'a4' : 'letter' });
  const setDensity = (v: string) =>
    updateDocument({ ...doc.value, density: v === 'compact' || v === 'relaxed' ? v : 'standard' });
  const setMobilePane = (v: string) => {
    mobilePane.value = v === 'preview' ? 'preview' : 'edit';
  };
  const setSectionVisibility = (key: ResumeSectionKey, visible: boolean) =>
    updateDocument({
      ...doc.value,
      sectionVisibility: { ...doc.value.sectionVisibility, [key]: visible },
    });

  function handleLoadSample(): void {
    doc.value = createSampleResume();
    base.clearError();
    atsPageWarningAccepted.value = false;
    base.session.markDirty();
    base.toast.show('Sample resume loaded locally.', 'success');
  }

  async function importResumeFile(file: File): Promise<void> {
    base.clearError();
    if (file.size > RESUME_JSON_MAX_BYTES) {
      base.setError('Resume JSON file exceeds the 1 MB import limit.', 'FILE_TOO_LARGE', false);
      return;
    }
    try {
      doc.value = parseResumeJson(await file.text(), file.size);
      atsPageWarningAccepted.value = false;
      base.session.markDirty();
      base.toast.show('Imported .resume.json locally.', 'success');
    } catch (err: unknown) {
      base.setError(
        err instanceof ResumeImportError ? err.message : 'Could not read resume JSON file.',
        err instanceof ResumeImportError ? err.code : 'TEMPLATE_READ_FAILED',
        false,
      );
    }
  }

  function onImportInputChange(event: Event): void {
    if (!(event.target instanceof HTMLInputElement)) return;
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) void importResumeFile(file);
  }

  function onWorkbenchDrop(event: DragEvent): void {
    isDraggingJson.value = false;
    const file = event.dataTransfer?.files[0];
    if (file && (file.name.toLowerCase().endsWith('.json') || file.type === 'application/json')) {
      void importResumeFile(file);
    }
  }

  async function handleExportPdf(): Promise<void> {
    if (base.processing.value) return;
    base.clearError();
    base.processing.value = true;
    try {
      const { bytes, pageCount } = await generateResumePdf(doc.value);
      const filename = `${deriveResumeBasename(doc.value.basics.fullName)}.pdf`;
      base.setExport(new Blob([toExactArrayBuffer(bytes)], { type: 'application/pdf' }), filename);
      base.session.markClean();
      base.toast.show(
        `Downloaded ${filename} (${pageCount} ${pageCount === 1 ? 'page' : 'pages'}).`,
        'success',
      );
    } catch {
      base.setError(
        'Could not generate PDF locally (if offline, download all tools in About while online).',
        'PDF_EXPORT_FAILED',
        true,
      );
    } finally {
      base.processing.value = false;
    }
  }

  function handleExportJson(): void {
    base.clearError();
    const filename = `${deriveResumeBasename(doc.value.basics.fullName)}.resume.json`;
    const blob = new Blob([serializeResumeJson(doc.value)], {
      type: 'application/json;charset=utf-8',
    });
    if (lastJsonUrl) base.session.urls.revoke(lastJsonUrl);
    lastJsonUrl = base.session.urls.create(blob);
    triggerBrowserDownload(lastJsonUrl, filename);
    base.session.markClean();
    base.toast.show(`Exported ${filename}.`, 'success');
  }

  function handleReset(): void {
    doc.value = createBlankResume();
    atsPageWarningAccepted.value = false;
    lastJsonUrl = '';
    base.resetBase();
    base.toast.show('Resume fields reset.', 'default');
  }

  useKeyboardShortcuts(() => [
    base.shortcutsToggleDef(),
    cmdKeyShortcut('export-json', 's', 'Export .resume.json', handleExportJson, {
      shift: true,
      allowInInput: true,
    }),
    cmdKeyShortcut('export-pdf', 's', 'Download ATS-clean PDF', () => void handleExportPdf(), {
      allowInInput: true,
    }),
    escapeKeyShortcut(() => {
      if (base.showShortcuts.value) base.showShortcuts.value = false;
      else if (base.mobileInspectorOpen.value) base.mobileInspectorOpen.value = false;
    }, 'Close panel / shortcuts'),
  ]);

  return {
    ...base,
    doc,
    mobilePane,
    isDraggingJson,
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
