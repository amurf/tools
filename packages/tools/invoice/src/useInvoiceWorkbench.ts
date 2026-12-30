import { computed, ref, shallowRef, watch } from 'vue';
import {
  BYTES_PER_MB,
  detectDeviceProfile,
  evaluateGuardrails,
  moveArrayItem,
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
import { processLogoImage, type ProcessedLogoAsset } from './invoice-logo.ts';
import {
  calculateInvoiceTotals,
  formatCents,
  type InvoiceDiscountType,
  type InvoiceTaxMode,
} from './invoice-math.ts';
import { generateInvoicePdf } from './invoice-pdf-engine.ts';
import {
  buildInvoiceFilename,
  createDefaultInvoiceDraft,
  createEmptyLineItem,
  createInvoiceLineId,
  findUnsupportedInvoiceWinAnsiChars,
  INVOICE_CURRENCY_PRESETS,
  INVOICE_MODE_LABELS,
  parseInvoiceTemplateJson,
  serializeInvoiceTemplate,
  type InvoiceDraft,
  type InvoicePageSize,
} from './invoice-schema.ts';

export const INVOICE_SHORTCUTS: readonly ShortcutDisplayItem[] = [
  { keys: '⌘/Ctrl + ↵', label: 'Add line item' },
  { keys: '⌘/Ctrl + S', label: 'Download PDF' },
  { keys: '⌘/Ctrl + Shift + S', label: 'Export .invoice.json' },
  { keys: 'Esc', label: 'Close panel / blur field' },
  { keys: '?', label: 'Toggle shortcuts' },
];
export const INVOICE_MOBILE_PANE_OPTIONS: readonly SegmentedOption[] = [
  { value: 'edit', label: 'Edit' },
  { value: 'preview', label: 'Preview' },
];
export const INVOICE_PAGE_SIZE_OPTIONS: readonly SegmentedOption[] = [
  { value: 'a4', label: 'A4' },
  { value: 'letter', label: 'US Letter' },
];
export const INVOICE_TAX_MODE_OPTIONS: readonly SegmentedOption[] = [
  { value: 'global', label: 'Global' },
  { value: 'per-line', label: 'Per-line' },
];
export const INVOICE_DISCOUNT_TYPE_OPTIONS: readonly SegmentedOption[] = [
  { value: 'none', label: 'None' },
  { value: 'percent', label: '%' },
  { value: 'fixed', label: 'Fixed' },
];

export const INVOICE_GUARDRAIL_POLICY: GuardrailPolicy = {
  rules: [
    {
      code: 'INVOICE_LINE_ITEMS',
      metric: 'itemCount',
      mobileLimit: 100,
      desktopLimit: 100,
      formatMessage: () =>
        'Over 100 line items will span multiple PDF pages and may take a moment to render.',
    },
    {
      code: 'INVOICE_LOGO_SIZE',
      metric: 'totalBytes',
      mobileLimit: 5 * BYTES_PER_MB,
      desktopLimit: 5 * BYTES_PER_MB,
      formatMessage: () =>
        'Logo image exceeds 5 MB; it will be downscaled and EXIF-stripped before embedding.',
    },
  ],
};

export function useInvoiceWorkbench() {
  const base = useWorkbenchBase({
    toolId: 'invoice',
    defaultStatus: 'Generating vector PDF locally…',
    defaultErrorCode: 'INVOICE_ERROR',
    intake: { preventDropNavigation: () => true },
  });

  const draft = ref<InvoiceDraft>(createDefaultInvoiceDraft());
  const logoAsset = shallowRef<ProcessedLogoAsset | null>(null);
  const logoUrl = ref('');
  const logoRawBytes = ref(0);
  const includeItemsInTemplate = ref(true);
  const mobilePane = ref<'edit' | 'preview'>('edit');
  const isDraggingJson = ref(false);
  const customCurrencyOpen = ref(false);
  const guardrailAccepted = ref(false);
  let lastJsonUrl = '';

  const totals = computed(() => calculateInvoiceTotals(draft.value));
  const unsupportedWinAnsiChars = computed(() => findUnsupportedInvoiceWinAnsiChars(draft.value));
  const guardrailResult = computed(() =>
    evaluateGuardrails(INVOICE_GUARDRAIL_POLICY, {
      device: detectDeviceProfile(),
      itemCount: draft.value.lineItems.length,
      totalBytes: logoRawBytes.value,
    }),
  );
  const needsGuardrailOverride = computed(
    () => guardrailResult.value.hasSoftWarning && !guardrailAccepted.value,
  );

  watch(
    () => guardrailResult.value.softWarnings.map((w) => w.code).join(','),
    (next, prev) => {
      if (next !== prev) guardrailAccepted.value = false;
    },
  );

  const headerSummary = computed(() => {
    const n = draft.value.lineItems.length;
    return `${INVOICE_MODE_LABELS[draft.value.mode]} · ${n === 1 ? '1 item' : `${n} items`} · ${formatCents(totals.value.totalCents, draft.value.currencySymbol)} · Stays on your device`;
  });
  const logoInfo = computed(() =>
    logoAsset.value ? `${logoAsset.value.width}×${logoAsset.value.height} PNG · EXIF stripped` : '',
  );
  const matchedPreset = computed(() =>
    INVOICE_CURRENCY_PRESETS.find(
      (p) => p.code === draft.value.currencyCode && p.symbol === draft.value.currencySymbol,
    ),
  );
  const isCustomCurrency = computed(
    () => customCurrencyOpen.value || matchedPreset.value === undefined,
  );
  const selectedCurrencyPreset = computed(() =>
    isCustomCurrency.value ? 'CUSTOM' : (matchedPreset.value?.code ?? 'CUSTOM'),
  );

  function updateDraft(next: InvoiceDraft): void {
    draft.value = next;
    base.clearError();
    base.session.markDirty();
  }

  const setPageSize = (v: string) => {
    if (v === 'a4' || v === 'letter')
      updateDraft({ ...draft.value, pageSize: v satisfies InvoicePageSize });
  };
  const setTaxMode = (v: string) => {
    if (v === 'global' || v === 'per-line')
      updateDraft({ ...draft.value, taxMode: v satisfies InvoiceTaxMode });
  };
  const setDiscountType = (v: string) => {
    if (v === 'none' || v === 'percent' || v === 'fixed') {
      updateDraft({ ...draft.value, discountType: v satisfies InvoiceDiscountType });
    }
  };

  function onCurrencyPresetChange(event: Event): void {
    if (!(event.target instanceof HTMLSelectElement)) return;
    const selectedCode = event.target.value;
    if (selectedCode === 'CUSTOM') {
      customCurrencyOpen.value = true;
      return;
    }
    const preset = INVOICE_CURRENCY_PRESETS.find((e) => e.code === selectedCode);
    if (preset) {
      customCurrencyOpen.value = false;
      updateDraft({ ...draft.value, currencyCode: preset.code, currencySymbol: preset.symbol });
    }
  }

  const addLineItem = () =>
    updateDraft({ ...draft.value, lineItems: [...draft.value.lineItems, createEmptyLineItem()] });

  function duplicateLineItem(index: number): void {
    const target = draft.value.lineItems[index];
    if (!target) return;
    const next = [...draft.value.lineItems];
    next.splice(index + 1, 0, { ...target, id: createInvoiceLineId() });
    updateDraft({ ...draft.value, lineItems: next });
  }

  function removeLineItem(index: number): void {
    if (draft.value.lineItems.length <= 1) return;
    updateDraft({ ...draft.value, lineItems: draft.value.lineItems.filter((_, i) => i !== index) });
  }

  function moveLineItem(index: number, delta: -1 | 1): void {
    const target = index + delta;
    if (target < 0 || target >= draft.value.lineItems.length) return;
    updateDraft({ ...draft.value, lineItems: moveArrayItem(draft.value.lineItems, index, target) });
  }

  function clearLogo(): void {
    if (logoAsset.value) {
      logoAsset.value.bytes.fill(0);
      logoAsset.value = null;
    }
    if (logoUrl.value) {
      base.session.urls.revoke(logoUrl.value);
      logoUrl.value = '';
    }
    logoRawBytes.value = 0;
  }

  async function handleLogoUpload(file: File): Promise<void> {
    base.clearError();
    try {
      const processed = await processLogoImage(file);
      clearLogo();
      logoRawBytes.value = file.size;
      guardrailAccepted.value = false;
      logoAsset.value = processed;
      logoUrl.value = base.session.urls.create(
        new Blob([toExactArrayBuffer(processed.bytes)], { type: processed.mime }),
      );
      base.session.markDirty();
      base.toast.show('Logo cleaned (EXIF stripped)', 'success');
    } catch {
      if (!logoAsset.value) logoRawBytes.value = 0;
      base.setError('Could not process logo image. Use PNG or JPEG.', 'LOGO_DECODE_FAILED', false);
    }
  }

  async function handleDownloadPdf(): Promise<void> {
    if (base.processing.value || needsGuardrailOverride.value) return;
    base.processing.value = true;
    base.clearError();
    try {
      const res = await generateInvoicePdf(draft.value, { logo: logoAsset.value });
      const filename = buildInvoiceFilename(draft.value, 'pdf');
      base.setExport(
        new Blob([toExactArrayBuffer(res.bytes)], { type: 'application/pdf' }),
        filename,
      );
      base.session.markClean();
      const pageNote = res.pageCount > 1 ? ` (${res.pageCount} pages)` : '';
      const glyphNote = res.hadWinAnsiSubstitutions ? ' · non-Latin chars normalized' : '';
      base.toast.show(`Downloaded ${filename}${pageNote}${glyphNote}`, 'success');
    } catch {
      base.setError(
        'Could not generate the invoice PDF. Please review fields and retry.',
        'PDF_EXPORT_FAILED',
        true,
      );
    } finally {
      base.processing.value = false;
    }
  }

  function handleExportJson(): void {
    base.clearError();
    const json = serializeInvoiceTemplate(draft.value, {
      includeLineItems: includeItemsInTemplate.value,
    });
    const filename = buildInvoiceFilename(draft.value, 'invoice.json');
    if (lastJsonUrl) base.session.urls.revoke(lastJsonUrl);
    lastJsonUrl = base.session.urls.create(new Blob([json], { type: 'application/json' }));
    triggerBrowserDownload(lastJsonUrl, filename);
    base.session.markClean();
    base.toast.show(`Exported ${filename}`, 'success');
  }

  async function importTemplateFile(file: File): Promise<void> {
    base.clearError();
    try {
      const parsed = parseInvoiceTemplateJson(await file.text(), { byteLength: file.size });
      if (!parsed.ok) {
        base.setError(parsed.message, parsed.errorCode, false);
        return;
      }
      const lineItems =
        parsed.draft.lineItems.length > 0 ? parsed.draft.lineItems : [createEmptyLineItem()];
      guardrailAccepted.value = false;
      customCurrencyOpen.value = false;
      draft.value = { ...parsed.draft, lineItems };
      base.session.markDirty();
      base.toast.show('Template imported locally', 'success');
    } catch {
      base.setError(
        'Could not read the selected .invoice.json file.',
        'TEMPLATE_READ_FAILED',
        false,
      );
    }
  }

  function onImportInputChange(event: Event): void {
    if (!(event.target instanceof HTMLInputElement)) return;
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) void importTemplateFile(file);
  }

  function onWorkbenchDrop(event: DragEvent): void {
    isDraggingJson.value = false;
    const file = event.dataTransfer?.files[0];
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.json') || file.type === 'application/json') void importTemplateFile(file);
    else if (
      file.type === 'image/png' ||
      file.type === 'image/jpeg' ||
      /\.(?:png|jpe?g)$/i.test(lower)
    ) {
      void handleLogoUpload(file);
    }
  }

  function resetSession(): void {
    clearLogo();
    lastJsonUrl = '';
    draft.value = createDefaultInvoiceDraft();
    guardrailAccepted.value = false;
    customCurrencyOpen.value = false;
    base.resetBase();
    base.toast.show('Invoice fields reset', 'default');
  }

  base.session.onDispose(clearLogo);

  useKeyboardShortcuts(() => [
    cmdKeyShortcut('add-item', 'Enter', 'Add line item', addLineItem, { allowInInput: true }),
    cmdKeyShortcut('export-json', 's', 'Export .invoice.json', handleExportJson, {
      shift: true,
      allowInInput: true,
    }),
    cmdKeyShortcut('export-pdf', 's', 'Download PDF', () => void handleDownloadPdf(), {
      allowInInput: true,
    }),
    base.shortcutsToggleDef(),
    escapeKeyShortcut(() => {
      if (base.showShortcuts.value) base.showShortcuts.value = false;
      else if (base.mobileInspectorOpen.value) base.mobileInspectorOpen.value = false;
      else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    }, 'Close panel / blur field'),
  ]);

  return {
    ...base,
    draft,
    logoUrl,
    includeItemsInTemplate,
    mobilePane,
    isDraggingJson,
    guardrailAccepted,
    needsGuardrailOverride,
    totals,
    unsupportedWinAnsiChars,
    guardrailResult,
    headerSummary,
    logoInfo,
    isCustomCurrency,
    selectedCurrencyPreset,
    updateDraft,
    setPageSize,
    setTaxMode,
    setDiscountType,
    onCurrencyPresetChange,
    addLineItem,
    duplicateLineItem,
    removeLineItem,
    moveLineItem,
    clearLogo,
    handleLogoUpload,
    handleDownloadPdf,
    handleExportJson,
    onImportInputChange,
    onWorkbenchDrop,
    resetSession,
  };
}
