import { computed, ref, shallowRef, watch } from 'vue';
import {
  BYTES_PER_MB,
  detectDeviceProfile,
  evaluateGuardrails,
  getToolById,
  toExactArrayBuffer,
  triggerBrowserDownload,
  type GuardrailPolicy,
} from '@tools/core';
import {
  isPrimaryModifier,
  useKeyboardShortcuts,
  useToast,
  useToolSession,
  useWindowFileIntake,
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
  const tool = getToolById('invoice');
  const session = useToolSession();

  // Active in-memory invoice state (100% stateless — zero browser storage)
  const draft = ref<InvoiceDraft>(createDefaultInvoiceDraft());
  const logoAsset = shallowRef<ProcessedLogoAsset | null>(null);
  const logoUrl = ref('');
  const logoRawBytes = ref(0);
  const includeItemsInTemplate = ref(true);

  const mobilePane = ref<'edit' | 'preview'>('edit');
  const mobileInspectorOpen = ref(false);
  const showShortcuts = ref(false);
  const isDraggingJson = ref(false);
  const customCurrencyOpen = ref(false);

  const exporting = ref(false);
  const guardrailAccepted = ref(false);
  const lastExportedFile = shallowRef<File | null>(null);
  const errorMessage = ref('');
  const errorCode = ref('INVOICE_ERROR');
  const showDiagnostics = ref(false);
  const toast = useToast();

  const totals = computed(() =>
    calculateInvoiceTotals({
      lineItems: draft.value.lineItems,
      taxMode: draft.value.taxMode,
      globalTaxRate: draft.value.globalTaxRate,
      discountType: draft.value.discountType,
      discountValue: draft.value.discountValue,
    }),
  );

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
    () => guardrailResult.value.softWarnings.map((warning) => warning.code).join(','),
    (next, prev) => {
      if (next !== prev) {
        guardrailAccepted.value = false;
      }
    },
  );

  const headerSummary = computed(() => {
    const modeLabel = INVOICE_MODE_LABELS[draft.value.mode];
    const count = draft.value.lineItems.length;
    const itemLabel = count === 1 ? '1 item' : `${count} items`;
    const totalStr = formatCents(totals.value.totalCents, draft.value.currencySymbol);
    return `${modeLabel} · ${itemLabel} · ${totalStr} · Stays on your device`;
  });

  const logoInfo = computed(() =>
    logoAsset.value ? `${logoAsset.value.width}×${logoAsset.value.height} PNG · EXIF stripped` : '',
  );

  const matchedCurrencyPreset = computed(() =>
    INVOICE_CURRENCY_PRESETS.find(
      (preset) =>
        preset.code === draft.value.currencyCode && preset.symbol === draft.value.currencySymbol,
    ),
  );

  const isCustomCurrency = computed(
    () => customCurrencyOpen.value || matchedCurrencyPreset.value === undefined,
  );

  const selectedCurrencyPreset = computed(() =>
    isCustomCurrency.value ? 'CUSTOM' : (matchedCurrencyPreset.value?.code ?? 'CUSTOM'),
  );

  function updateDraft(next: InvoiceDraft): void {
    draft.value = next;
    errorMessage.value = '';
    session.markDirty();
  }

  function setPageSize(value: string): void {
    if (value === 'a4' || value === 'letter') {
      updateDraft({ ...draft.value, pageSize: value satisfies InvoicePageSize });
    }
  }

  function setTaxMode(value: string): void {
    if (value === 'global' || value === 'per-line') {
      updateDraft({ ...draft.value, taxMode: value satisfies InvoiceTaxMode });
    }
  }

  function setDiscountType(value: string): void {
    if (value === 'none' || value === 'percent' || value === 'fixed') {
      updateDraft({ ...draft.value, discountType: value satisfies InvoiceDiscountType });
    }
  }

  function onCurrencyPresetChange(event: Event): void {
    if (!(event.target instanceof HTMLSelectElement)) return;
    const selectedCode = event.target.value;
    if (selectedCode === 'CUSTOM') {
      customCurrencyOpen.value = true;
      return;
    }
    const preset = INVOICE_CURRENCY_PRESETS.find((entry) => entry.code === selectedCode);
    if (preset) {
      customCurrencyOpen.value = false;
      updateDraft({
        ...draft.value,
        currencyCode: preset.code,
        currencySymbol: preset.symbol,
      });
    }
  }

  function addLineItem(): void {
    updateDraft({
      ...draft.value,
      lineItems: [...draft.value.lineItems, createEmptyLineItem()],
    });
  }

  function duplicateLineItem(index: number): void {
    const target = draft.value.lineItems[index];
    if (!target) return;
    const copy = { ...target, id: createInvoiceLineId() };
    const next = [...draft.value.lineItems];
    next.splice(index + 1, 0, copy);
    updateDraft({ ...draft.value, lineItems: next });
  }

  function removeLineItem(index: number): void {
    if (draft.value.lineItems.length <= 1) return;
    const next = draft.value.lineItems.filter((_, idx) => idx !== index);
    updateDraft({ ...draft.value, lineItems: next });
  }

  function moveLineItem(index: number, delta: -1 | 1): void {
    const targetIndex = index + delta;
    if (targetIndex < 0 || targetIndex >= draft.value.lineItems.length) return;
    const next = [...draft.value.lineItems];
    const moving = next[index];
    const swapping = next[targetIndex];
    if (!moving || !swapping) return;
    next[index] = swapping;
    next[targetIndex] = moving;
    updateDraft({ ...draft.value, lineItems: next });
  }

  function clearLogo(): void {
    if (logoAsset.value) {
      logoAsset.value.bytes.fill(0);
      logoAsset.value = null;
    }
    if (logoUrl.value) {
      session.urls.revoke(logoUrl.value);
      logoUrl.value = '';
    }
    logoRawBytes.value = 0;
  }

  async function handleLogoUpload(file: File): Promise<void> {
    errorMessage.value = '';
    try {
      const processed = await processLogoImage(file);
      clearLogo();
      logoRawBytes.value = file.size;
      guardrailAccepted.value = false;
      logoAsset.value = processed;
      const blob = new Blob([toExactArrayBuffer(processed.bytes)], { type: processed.mime });
      logoUrl.value = session.urls.create(blob);
      session.markDirty();
      toast.show('Logo cleaned (EXIF stripped)', 'success');
    } catch {
      if (!logoAsset.value) {
        logoRawBytes.value = 0;
      }
      errorCode.value = 'LOGO_DECODE_FAILED';
      errorMessage.value = 'Could not process logo image. Use PNG or JPEG.';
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

  async function handleDownloadPdf(): Promise<void> {
    if (exporting.value || needsGuardrailOverride.value) return;
    exporting.value = true;
    errorMessage.value = '';
    showDiagnostics.value = false;

    try {
      const result = await generateInvoicePdf(draft.value, { logo: logoAsset.value });
      const filename = buildInvoiceFilename(draft.value, 'pdf');
      const blob = new Blob([toExactArrayBuffer(result.bytes)], { type: 'application/pdf' });
      lastExportedFile.value = new File([blob], filename, { type: 'application/pdf' });
      triggerBlobDownload(blob, filename);
      session.markClean();

      const pageNote = result.pageCount > 1 ? ` (${result.pageCount} pages)` : '';
      const glyphNote = result.hadWinAnsiSubstitutions ? ' · non-Latin chars normalized' : '';
      toast.show(`Downloaded ${filename}${pageNote}${glyphNote}`, 'success');
    } catch {
      errorCode.value = 'PDF_EXPORT_FAILED';
      errorMessage.value = 'Could not generate the invoice PDF. Please review fields and retry.';
      showDiagnostics.value = true;
    } finally {
      exporting.value = false;
    }
  }

  function handleExportJson(): void {
    errorMessage.value = '';
    const json = serializeInvoiceTemplate(draft.value, {
      includeLineItems: includeItemsInTemplate.value,
    });
    const filename = buildInvoiceFilename(draft.value, 'invoice.json');
    const blob = new Blob([json], { type: 'application/json' });
    triggerBlobDownload(blob, filename);
    session.markClean();
    toast.show(`Exported ${filename}`, 'success');
  }

  async function importTemplateFile(file: File): Promise<void> {
    errorMessage.value = '';
    try {
      const rawText = await file.text();
      const parsed = parseInvoiceTemplateJson(rawText, { byteLength: file.size });
      if (!parsed.ok) {
        errorCode.value = parsed.errorCode;
        errorMessage.value = parsed.message;
        return;
      }

      const hydratedItems =
        parsed.draft.lineItems.length > 0 ? parsed.draft.lineItems : [createEmptyLineItem()];
      guardrailAccepted.value = false;
      customCurrencyOpen.value = false;
      draft.value = { ...parsed.draft, lineItems: hydratedItems };
      session.markDirty();
      toast.show('Template imported locally', 'success');
    } catch {
      errorCode.value = 'TEMPLATE_READ_FAILED';
      errorMessage.value = 'Could not read the selected .invoice.json file.';
    }
  }

  function onImportInputChange(event: Event): void {
    if (!(event.target instanceof HTMLInputElement)) return;
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) {
      void importTemplateFile(file);
    }
  }

  function onWorkbenchDrop(event: DragEvent): void {
    isDraggingJson.value = false;
    const file = event.dataTransfer?.files[0];
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.json') || file.type === 'application/json') {
      void importTemplateFile(file);
    } else if (
      file.type === 'image/png' ||
      file.type === 'image/jpeg' ||
      lower.endsWith('.png') ||
      lower.endsWith('.jpg') ||
      lower.endsWith('.jpeg')
    ) {
      void handleLogoUpload(file);
    }
  }

  function resetSession(): void {
    clearLogo();
    lastExportUrl = '';
    draft.value = createDefaultInvoiceDraft();
    guardrailAccepted.value = false;
    customCurrencyOpen.value = false;
    lastExportedFile.value = null;
    errorMessage.value = '';
    showDiagnostics.value = false;
    session.urls.revokeAll();
    session.markClean();
    toast.show('Invoice fields reset', 'default');
  }

  useWindowFileIntake({
    preventDropNavigation: () => true,
  });

  session.onDispose(() => {
    clearLogo();
    lastExportedFile.value = null;
  });

  useKeyboardShortcuts(() => [
    {
      id: 'add-item',
      keys: '⌘/Ctrl + ↵',
      label: 'Add line item',
      allowInInput: true,
      match: (e) => isPrimaryModifier(e) && e.key === 'Enter',
      handler: () => addLineItem(),
    },
    {
      id: 'export-json',
      keys: '⌘/Ctrl + Shift + S',
      label: 'Export .invoice.json',
      allowInInput: true,
      match: (e) => isPrimaryModifier(e) && e.shiftKey && e.key.toLowerCase() === 's',
      handler: () => {
        handleExportJson();
      },
    },
    {
      id: 'export-pdf',
      keys: '⌘/Ctrl + S',
      label: 'Download PDF',
      allowInInput: true,
      match: (e) => isPrimaryModifier(e) && !e.shiftKey && e.key.toLowerCase() === 's',
      handler: () => {
        void handleDownloadPdf();
      },
    },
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
      id: 'escape',
      keys: 'Esc',
      label: 'Close panel / blur field',
      allowInInput: true,
      match: (e) => e.key === 'Escape',
      handler: () => {
        if (showShortcuts.value) {
          showShortcuts.value = false;
        } else if (mobileInspectorOpen.value) {
          mobileInspectorOpen.value = false;
        } else if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
      },
    },
  ]);

  return {
    tool,
    draft,
    logoUrl,
    includeItemsInTemplate,
    mobilePane,
    mobileInspectorOpen,
    showShortcuts,
    isDraggingJson,
    exporting,
    guardrailAccepted,
    needsGuardrailOverride,
    lastExportedFile,
    errorMessage,
    errorCode,
    showDiagnostics,
    toast,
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
