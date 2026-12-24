<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { computed, ref, shallowRef, useId } from 'vue';
import {
  detectDeviceProfile,
  evaluateGuardrails,
  getToolById,
  toExactArrayBuffer,
} from '@suite/core';
import {
  ActionExportBar,
  DiagnosticsBanner,
  InspectorPanel,
  isPrimaryModifier,
  ProcessingGuardrailStrip,
  SegmentedControl,
  ShortcutsPopover,
  SuiteButton,
  SuiteInput,
  SuiteSwitch,
  SuiteToast,
  useKeyboardShortcuts,
  useToolSession,
  type SegmentedOption,
  type ShortcutDisplayItem,
} from '@suite/ui';
import InvoiceEditorForm from './InvoiceEditorForm.vue';
import InvoiceLivePreview from './InvoiceLivePreview.vue';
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

const tool = getToolById('invoice');
const session = useToolSession();
const importInputId = useId();
const currencySelectId = useId();

const shortcuts: readonly ShortcutDisplayItem[] = [
  { keys: '⌘/Ctrl + ↵', label: 'Add line item' },
  { keys: '⌘/Ctrl + S', label: 'Export PDF' },
  { keys: 'Esc', label: 'Close panel / blur field' },
  { keys: '?', label: 'Toggle shortcuts' },
];

const mobilePaneOptions: readonly SegmentedOption[] = [
  { value: 'edit', label: 'Edit' },
  { value: 'preview', label: 'Preview' },
];

const pageSizeOptions: readonly SegmentedOption[] = [
  { value: 'a4', label: 'A4' },
  { value: 'letter', label: 'US Letter' },
];

const taxModeOptions: readonly SegmentedOption[] = [
  { value: 'global', label: 'Global' },
  { value: 'per-line', label: 'Per-line' },
];

const discountTypeOptions: readonly SegmentedOption[] = [
  { value: 'none', label: 'None' },
  { value: 'percent', label: '%' },
  { value: 'fixed', label: 'Fixed' },
];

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

const exporting = ref(false);
const lastExportedFile = shallowRef<File | null>(null);
const errorMessage = ref('');
const errorCode = ref('INVOICE_ERROR');
const showDiagnostics = ref(false);
const toastMessage = ref('');
const toastTone = ref<'default' | 'success' | 'warning' | 'danger'>('default');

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
  evaluateGuardrails({
    toolId: 'invoice',
    device: detectDeviceProfile(),
    itemCount: draft.value.lineItems.length,
    totalBytes: logoRawBytes.value,
  }),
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

const selectedCurrencyPreset = computed(() => {
  const match = INVOICE_CURRENCY_PRESETS.find((preset) => preset.code === draft.value.currencyCode);
  return match ? match.code : 'CUSTOM';
});

function showToast(
  message: string,
  tone: 'default' | 'success' | 'warning' | 'danger' = 'default',
): void {
  toastMessage.value = message;
  toastTone.value = tone;
}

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
  const preset = INVOICE_CURRENCY_PRESETS.find((entry) => entry.code === selectedCode);
  if (preset) {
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
  logoRawBytes.value = file.size;
  try {
    const processed = await processLogoImage(file);
    clearLogo();
    logoRawBytes.value = file.size;
    logoAsset.value = processed;
    const blob = new Blob([toExactArrayBuffer(processed.bytes)], { type: processed.mime });
    logoUrl.value = session.urls.create(blob);
    session.markDirty();
    showToast('Logo cleaned (EXIF stripped)', 'success');
  } catch (err) {
    logoRawBytes.value = 0;
    errorCode.value = 'LOGO_DECODE_FAILED';
    errorMessage.value = err instanceof Error ? err.message : 'Could not process logo image.';
  }
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = session.urls.create(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => {
    session.urls.revoke(url);
  }, 15_000);
}

async function handleDownloadPdf(): Promise<void> {
  if (exporting.value) return;
  exporting.value = true;
  errorMessage.value = '';
  showDiagnostics.value = false;

  try {
    const result = await generateInvoicePdf(draft.value, { logo: logoAsset.value });
    const filename = buildInvoiceFilename(draft.value, 'pdf');
    const blob = new Blob([toExactArrayBuffer(result.bytes)], { type: 'application/pdf' });
    lastExportedFile.value = new File([blob], filename, { type: 'application/pdf' });
    triggerBlobDownload(blob, filename);

    const pageNote = result.pageCount > 1 ? ` (${result.pageCount} pages)` : '';
    const glyphNote = result.hadWinAnsiSubstitutions ? ' · non-Latin chars normalized' : '';
    showToast(`Downloaded ${filename}${pageNote}${glyphNote}`, 'success');
  } catch {
    errorCode.value = 'PDF_EXPORT_FAILED';
    errorMessage.value = 'Could not generate the invoice PDF. Please review fields and retry.';
    showDiagnostics.value = true;
  } finally {
    exporting.value = false;
  }
}

function handleSaveTemplate(): void {
  errorMessage.value = '';
  const json = serializeInvoiceTemplate(draft.value, {
    includeLineItems: includeItemsInTemplate.value,
  });
  const filename = buildInvoiceFilename(draft.value, 'invoice.json');
  const blob = new Blob([json], { type: 'application/json' });
  triggerBlobDownload(blob, filename);
  showToast(`Saved ${filename}`, 'success');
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
    draft.value = { ...parsed.draft, lineItems: hydratedItems };
    session.markDirty();
    showToast('Template imported locally', 'success');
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
  const file = event.dataTransfer?.files?.[0];
  if (!file) return;
  if (file.name.toLowerCase().endsWith('.json') || file.type === 'application/json') {
    void importTemplateFile(file);
  } else if (file.type === 'image/png' || file.type === 'image/jpeg') {
    void handleLogoUpload(file);
  }
}

function wipeSession(): void {
  clearLogo();
  draft.value = createDefaultInvoiceDraft();
  lastExportedFile.value = null;
  errorMessage.value = '';
  showDiagnostics.value = false;
  session.urls.revokeAll();
  session.markClean();
  showToast('All invoice fields wiped from memory', 'default');
}

session.onCleanup(() => {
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
    id: 'export-pdf',
    keys: '⌘/Ctrl + S',
    label: 'Export PDF',
    allowInInput: true,
    match: (e) => isPrimaryModifier(e) && e.key.toLowerCase() === 's',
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
</script>

<template>
  <section
    class="flex flex-1 flex-col gap-4 py-4"
    :class="isDraggingJson ? 'ring-2 ring-border-strong rounded-lg' : ''"
    @dragover.prevent="isDraggingJson = true"
    @dragleave.self="isDraggingJson = false"
    @drop.prevent="onWorkbenchDrop"
  >
    <!-- Slim single-row workbench header -->
    <header class="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
      <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
        <h1 class="text-sm font-medium tracking-tight text-ink">
          {{ tool.name }}
        </h1>
        <span class="hidden h-3.5 w-px bg-border sm:inline-block" aria-hidden="true" />
        <p class="font-mono text-xs text-ink-secondary tabular-nums">
          {{ headerSummary }}
        </p>
      </div>

      <div class="flex items-center gap-2">
        <label
          :for="importInputId"
          class="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-md border border-border bg-surface px-3 text-xs font-medium text-ink-secondary hover:border-border-strong hover:text-ink md:min-h-7"
        >
          Import .invoice.json
        </label>
        <input
          :id="importInputId"
          type="file"
          accept=".json,application/json"
          class="sr-only"
          aria-label="Import .invoice.json template"
          @change="onImportInputChange"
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
          :shortcuts
          @toggle="showShortcuts = !showShortcuts"
          @close="showShortcuts = false"
        />
      </div>
    </header>

    <!-- Guardrails, errors & WinAnsi glyph warning -->
    <ProcessingGuardrailStrip
      :active="exporting"
      status-label="Generating vector PDF locally…"
      :cancellable="false"
      :warnings="guardrailResult.softWarnings"
      :override-accepted="true"
    />

    <div
      v-if="errorMessage"
      role="alert"
      class="rounded-lg border border-danger/40 bg-surface px-4 py-3 text-xs text-danger"
    >
      {{ errorMessage }}
    </div>

    <div
      v-if="unsupportedWinAnsiChars.length > 0"
      role="status"
      class="rounded-lg border border-warning/40 bg-surface px-4 py-2.5 text-xs text-warning"
    >
      Some characters ({{ unsupportedWinAnsiChars.slice(0, 6).join(' ') }}) are outside standard PDF
      fonts and will be normalized on PDF export.
    </div>

    <DiagnosticsBanner
      v-if="showDiagnostics"
      :input="{
        toolId: 'invoice',
        errorCode,
      }"
      variant="error"
      @dismiss="showDiagnostics = false"
    />

    <!-- Mobile Edit / Preview switcher -->
    <div class="lg:hidden">
      <SegmentedControl
        :model-value="mobilePane"
        :options="mobilePaneOptions"
        label="Workspace view"
        compact
        @update:model-value="(val) => (mobilePane = val === 'preview' ? 'preview' : 'edit')"
      />
    </div>

    <!-- Main Workbench: Editor + Live Print Preview + Collapsible Inspector -->
    <div class="flex flex-1 flex-col gap-4 md:flex-row md:items-start">
      <div class="grid min-w-0 flex-1 gap-4 lg:grid-cols-2">
        <div :class="mobilePane === 'edit' ? 'block' : 'hidden lg:block'">
          <InvoiceEditorForm
            :draft
            :totals
            :logo-url
            :logo-info
            :disabled="exporting"
            @update:draft="updateDraft"
            @upload-logo="handleLogoUpload"
            @remove-logo="clearLogo"
            @add-item="addLineItem"
            @duplicate-item="duplicateLineItem"
            @remove-item="removeLineItem"
            @move-item="moveLineItem"
          />
        </div>

        <div :class="mobilePane === 'preview' ? 'block' : 'hidden lg:block'">
          <div class="lg:sticky lg:top-4">
            <InvoiceLivePreview :draft :totals :logo-url />
          </div>
        </div>
      </div>

      <InspectorPanel
        title="Invoice settings"
        :mobile-open="mobileInspectorOpen"
        collapsible
        @update:mobile-open="(open) => (mobileInspectorOpen = open)"
      >
        <div class="space-y-4">
          <div class="space-y-1.5">
            <span class="block text-[11px] font-medium text-ink-secondary">Page size</span>
            <SegmentedControl
              :model-value="draft.pageSize"
              :options="pageSizeOptions"
              label="Page size"
              compact
              @update:model-value="setPageSize"
            />
          </div>

          <div class="space-y-2 border-t border-border pt-3">
            <label :for="currencySelectId" class="block text-[11px] font-medium text-ink-secondary">
              Currency preset
            </label>
            <select
              :id="currencySelectId"
              :value="selectedCurrencyPreset"
              class="min-h-11 w-full rounded-md border border-border bg-canvas px-2.5 text-sm text-ink focus:border-border-strong md:min-h-8 md:text-xs"
              @change="onCurrencyPresetChange"
            >
              <option
                v-for="preset in INVOICE_CURRENCY_PRESETS"
                :key="preset.code"
                :value="preset.code"
              >
                {{ preset.label }}
              </option>
              <option value="CUSTOM">Custom</option>
            </select>

            <div class="grid grid-cols-2 gap-2">
              <SuiteInput
                :model-value="draft.currencySymbol"
                label="Symbol"
                placeholder="$"
                monospace
                @update:model-value="(val) => updateDraft({ ...draft, currencySymbol: val })"
              />
              <SuiteInput
                :model-value="draft.currencyCode"
                label="ISO code"
                placeholder="USD"
                monospace
                @update:model-value="(val) => updateDraft({ ...draft, currencyCode: val })"
              />
            </div>
          </div>

          <div class="space-y-2.5 border-t border-border pt-3">
            <div class="space-y-1.5">
              <span class="block text-[11px] font-medium text-ink-secondary">Tax mode</span>
              <SegmentedControl
                :model-value="draft.taxMode"
                :options="taxModeOptions"
                label="Tax mode"
                compact
                @update:model-value="setTaxMode"
              />
            </div>

            <SuiteInput
              :model-value="draft.taxLabel"
              label="Tax label"
              placeholder="Tax / GST / VAT"
              @update:model-value="(val) => updateDraft({ ...draft, taxLabel: val })"
            />

            <SuiteInput
              v-if="draft.taxMode === 'global'"
              :model-value="draft.globalTaxRate"
              label="Tax rate (%)"
              placeholder="0"
              monospace
              @update:model-value="(val) => updateDraft({ ...draft, globalTaxRate: val })"
            />
          </div>

          <div class="space-y-2.5 border-t border-border pt-3">
            <div class="space-y-1.5">
              <span class="block text-[11px] font-medium text-ink-secondary">Discount</span>
              <SegmentedControl
                :model-value="draft.discountType"
                :options="discountTypeOptions"
                label="Discount type"
                compact
                @update:model-value="setDiscountType"
              />
            </div>

            <SuiteInput
              v-if="draft.discountType !== 'none'"
              :model-value="draft.discountValue"
              :label="draft.discountType === 'percent' ? 'Discount (%)' : 'Discount amount'"
              placeholder="0"
              monospace
              @update:model-value="(val) => updateDraft({ ...draft, discountValue: val })"
            />
          </div>

          <div class="space-y-2.5 border-t border-border pt-3">
            <span class="block text-[11px] font-medium text-ink-secondary">
              Local template (.invoice.json)
            </span>
            <SuiteSwitch
              v-model="includeItemsInTemplate"
              label="Include line items"
              description="Off saves sender, client & payment details only"
            />
            <SuiteButton variant="outline" compact class="w-full" @click="handleSaveTemplate">
              Save .invoice.json
            </SuiteButton>
          </div>
        </div>
      </InspectorPanel>
    </div>

    <!-- Pinned Bottom ActionExportBar (1 primary export + single ghost Wipe) -->
    <div
      class="sticky bottom-0 -mx-4 border-t border-border bg-surface/95 px-4 py-3 backdrop-blur md:static md:mx-0 md:rounded-lg md:border md:bg-surface md:px-3 md:py-2.5"
    >
      <ActionExportBar
        :share-file="lastExportedFile"
        clear-label="Wipe"
        :disabled="exporting"
        @clear="wipeSession"
      >
        <SuiteButton
          variant="primary"
          shortcut="⌘S"
          :disabled="exporting"
          @click="handleDownloadPdf"
        >
          {{ exporting ? 'Generating PDF…' : 'Download PDF' }}
        </SuiteButton>
      </ActionExportBar>
    </div>

    <SuiteToast :message="toastMessage" :tone="toastTone" @dismiss="toastMessage = ''" />
  </section>
</template>
