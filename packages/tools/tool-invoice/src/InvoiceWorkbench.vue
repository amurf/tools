<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { useId } from 'vue';
import {
  ActionExportBar,
  DiagnosticsBanner,
  InspectorDisclosure,
  InspectorPanel,
  ProcessingGuardrailStrip,
  SegmentedControl,
  SuiteButton,
  SuiteInput,
  SuiteSwitch,
  SuiteToast,
  WorkbenchHeader,
} from '@suite/ui';
import InvoiceEditorForm from './InvoiceEditorForm.vue';
import InvoiceLivePreview from './InvoiceLivePreview.vue';
import { INVOICE_CURRENCY_PRESETS } from './invoice-schema.ts';
import {
  INVOICE_DISCOUNT_TYPE_OPTIONS,
  INVOICE_MOBILE_PANE_OPTIONS,
  INVOICE_PAGE_SIZE_OPTIONS,
  INVOICE_SHORTCUTS,
  INVOICE_TAX_MODE_OPTIONS,
  useInvoiceWorkbench,
} from './useInvoiceWorkbench.ts';

const importInputId = useId();
const currencySelectId = useId();

const {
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
} = useInvoiceWorkbench();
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
      :meta="headerSummary"
      :shortcuts="INVOICE_SHORTCUTS"
      :shortcuts-open="showShortcuts"
      @open-settings="mobileInspectorOpen = true"
      @update:shortcuts-open="showShortcuts = $event"
    >
      <template #actions>
        <label
          :for="importInputId"
          class="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-md border border-border bg-surface px-2.5 text-xs font-medium text-ink-secondary hover:border-border-strong hover:text-ink md:min-h-7"
        >
          Import<span class="hidden sm:inline">&nbsp;.invoice.json</span>
        </label>
        <input
          :id="importInputId"
          type="file"
          accept=".json,application/json"
          class="sr-only"
          aria-label="Import .invoice.json"
          @change="onImportInputChange"
        />

        <SegmentedControl
          :model-value="mobilePane"
          :options="INVOICE_MOBILE_PANE_OPTIONS"
          label="Workspace view"
          compact
          class="lg:hidden"
          @update:model-value="(val) => (mobilePane = val === 'preview' ? 'preview' : 'edit')"
        />
      </template>
    </WorkbenchHeader>

    <!-- Guardrails, errors & WinAnsi glyph warning -->
    <ProcessingGuardrailStrip
      :active="exporting"
      status-label="Generating vector PDF locally…"
      :cancellable="false"
      :warnings="guardrailResult.softWarnings"
      :can-proceed-with-override="guardrailResult.canProceedWithOverride"
      :override-accepted="guardrailAccepted"
      @override="guardrailAccepted = true"
    />

    <DiagnosticsBanner
      v-if="showDiagnostics"
      heading="Export error"
      :description="errorMessage || 'Local invoice PDF export failed.'"
      :input="{
        toolId: 'invoice',
        errorCode,
        message: 'Local invoice PDF export failed.',
      }"
      variant="error"
      @dismiss="
        showDiagnostics = false;
        errorMessage = '';
      "
    />

    <div
      v-else-if="errorMessage"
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

    <!-- Main Workbench: Editor + Live Print Preview + Self-Framed Action Bar | Collapsible Inspector -->
    <div class="flex min-h-0 flex-1 flex-col gap-4 md:flex-row md:items-start">
      <div class="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
        <div class="grid min-h-0 flex-1 gap-4 lg:grid-cols-2">
          <div class="min-w-0" :class="mobilePane === 'edit' ? 'block' : 'hidden lg:block'">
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

          <div class="min-w-0" :class="mobilePane === 'preview' ? 'block' : 'hidden lg:block'">
            <div class="lg:sticky lg:top-4">
              <InvoiceLivePreview :draft :totals :logo-url />
            </div>
          </div>
        </div>

        <ActionExportBar
          :share-file="lastExportedFile"
          clear-label="Reset"
          :disabled="exporting"
          @clear="resetSession"
        >
          <SuiteButton
            variant="primary"
            shortcut="⌘S"
            :disabled="exporting || needsGuardrailOverride"
            @click="handleDownloadPdf"
          >
            {{ exporting ? 'Generating PDF…' : 'Download PDF' }}
          </SuiteButton>
          <SuiteButton
            variant="outline"
            shortcut="⌘⇧S"
            :disabled="exporting"
            @click="handleExportJson"
          >
            Export .invoice.json
          </SuiteButton>
        </ActionExportBar>
      </div>

      <InspectorPanel
        title="Invoice settings"
        :mobile-open="mobileInspectorOpen"
        collapsible
        @update:mobile-open="(open) => (mobileInspectorOpen = open)"
      >
        <div class="space-y-1.5">
          <span class="block text-[11px] font-medium text-ink-secondary">Page size</span>
          <SegmentedControl
            :model-value="draft.pageSize"
            :options="INVOICE_PAGE_SIZE_OPTIONS"
            label="Page size"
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

          <div v-if="isCustomCurrency" class="grid grid-cols-2 gap-2">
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
              :options="INVOICE_TAX_MODE_OPTIONS"
              label="Tax mode"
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
              :options="INVOICE_DISCOUNT_TYPE_OPTIONS"
              label="Discount type"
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

        <InspectorDisclosure
          label="Template export"
          :summary="includeItemsInTemplate ? 'With items' : 'Details only'"
        >
          <SuiteSwitch
            v-model="includeItemsInTemplate"
            label="Include line items"
            description="Off saves sender, client & payment details only"
          />
        </InspectorDisclosure>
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
