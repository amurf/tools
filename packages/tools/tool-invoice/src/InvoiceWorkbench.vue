<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { useId } from 'vue';
import {
  ActionExportBar,
  DiagnosticsBanner,
  InspectorPanel,
  ProcessingGuardrailStrip,
  SegmentedControl,
  ShortcutsPopover,
  SuiteButton,
  SuiteInput,
  SuiteSwitch,
  SuiteToast,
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
  lastExportedFile,
  errorMessage,
  errorCode,
  showDiagnostics,
  toastMessage,
  toastTone,
  totals,
  unsupportedWinAnsiChars,
  guardrailResult,
  headerSummary,
  logoInfo,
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
  handleSaveTemplate,
  onImportInputChange,
  onWorkbenchDrop,
  wipeSession,
} = useInvoiceWorkbench();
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
          :shortcuts="INVOICE_SHORTCUTS"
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
        message: 'Local invoice PDF export failed.',
      }"
      variant="error"
      @dismiss="showDiagnostics = false"
    />

    <!-- Mobile Edit / Preview switcher -->
    <div class="lg:hidden">
      <SegmentedControl
        :model-value="mobilePane"
        :options="INVOICE_MOBILE_PANE_OPTIONS"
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
              :options="INVOICE_PAGE_SIZE_OPTIONS"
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
                :options="INVOICE_TAX_MODE_OPTIONS"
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
                :options="INVOICE_DISCOUNT_TYPE_OPTIONS"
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
