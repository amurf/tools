<script setup lang="ts">
import '@tools/ui/styles/workbench.css';
import { useId } from 'vue';
import {
  ActionExportBar,
  InspectorDisclosure,
  InspectorPanel,
  SegmentedControl,
  ToolFeedbackRegion,
  UiButton,
  UiInput,
  UiSwitch,
  UiToast,
  WorkbenchHeader,
} from '@tools/ui';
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
const wb = useInvoiceWorkbench();
const patchDraft = (p: Partial<typeof wb.draft.value>) =>
  wb.updateDraft({ ...wb.draft.value, ...p });
const CUSTOM_CURRENCY_FIELDS = [
  { key: 'currencySymbol', label: 'Symbol', placeholder: '$' },
  { key: 'currencyCode', label: 'ISO code', placeholder: 'USD' },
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
      :meta="wb.headerSummary.value"
      :shortcuts="INVOICE_SHORTCUTS"
      :shortcuts-open="wb.showShortcuts.value"
      @open-settings="wb.mobileInspectorOpen.value = true"
      @update:shortcuts-open="wb.showShortcuts.value = $event"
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
          @change="wb.onImportInputChange"
        />
        <SegmentedControl
          :model-value="wb.mobilePane.value"
          :options="INVOICE_MOBILE_PANE_OPTIONS"
          label="Workspace view"
          compact
          class="lg:hidden"
          @update:model-value="wb.mobilePane.value = $event === 'preview' ? 'preview' : 'edit'"
        />
      </template>
    </WorkbenchHeader>

    <ToolFeedbackRegion
      tool-id="invoice"
      :processing="wb.processing.value"
      status-label="Generating vector PDF locally…"
      :cancellable="false"
      :warnings="wb.guardrailResult.value.softWarnings"
      :can-proceed-with-override="wb.guardrailResult.value.canProceedWithOverride"
      :override-accepted="wb.guardrailAccepted.value"
      :error-message="wb.errorMessage.value"
      :error-code="wb.errorCode.value"
      :show-diagnostics="wb.showDiagnostics.value"
      fallback-error="Local invoice PDF export failed."
      @override="wb.guardrailAccepted.value = true"
      @dismiss-error="wb.clearError"
    />

    <div
      v-if="wb.unsupportedWinAnsiChars.value.length > 0"
      role="status"
      class="rounded-lg border border-warning/40 bg-surface px-4 py-2.5 text-xs text-warning"
    >
      Some characters ({{ wb.unsupportedWinAnsiChars.value.slice(0, 6).join(' ') }}) are outside
      standard PDF fonts and will be normalized on PDF export.
    </div>

    <div class="flex min-h-0 flex-1 flex-col gap-4 md:flex-row md:items-start">
      <div class="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
        <div class="grid min-h-0 flex-1 gap-4 lg:grid-cols-2">
          <div
            class="min-w-0"
            :class="wb.mobilePane.value === 'edit' ? 'block' : 'hidden lg:block'"
          >
            <InvoiceEditorForm
              :draft="wb.draft.value"
              :totals="wb.totals.value"
              :logo-url="wb.logoUrl.value"
              :logo-info="wb.logoInfo.value"
              :disabled="wb.processing.value"
              @update:draft="wb.updateDraft"
              @upload-logo="wb.handleLogoUpload"
              @remove-logo="wb.clearLogo"
              @add-item="wb.addLineItem"
              @duplicate-item="wb.duplicateLineItem"
              @remove-item="wb.removeLineItem"
              @move-item="wb.moveLineItem"
            />
          </div>
          <div
            class="min-w-0"
            :class="wb.mobilePane.value === 'preview' ? 'block' : 'hidden lg:block'"
          >
            <div class="lg:sticky lg:top-4">
              <InvoiceLivePreview
                :draft="wb.draft.value"
                :totals="wb.totals.value"
                :logo-url="wb.logoUrl.value"
              />
            </div>
          </div>
        </div>

        <ActionExportBar
          :share-file="wb.exportedFile.value"
          clear-label="Reset"
          :disabled="wb.processing.value"
          @clear="wb.resetSession"
        >
          <UiButton
            variant="primary"
            shortcut="⌘S"
            :disabled="wb.processing.value || wb.needsGuardrailOverride.value"
            @click="wb.handleDownloadPdf"
          >
            {{ wb.processing.value ? 'Generating PDF…' : 'Download PDF' }}
          </UiButton>
          <UiButton
            variant="outline"
            shortcut="⌘⇧S"
            :disabled="wb.processing.value"
            @click="wb.handleExportJson"
          >
            Export .invoice.json
          </UiButton>
        </ActionExportBar>
      </div>

      <InspectorPanel
        title="Invoice settings"
        :mobile-open="wb.mobileInspectorOpen.value"
        collapsible
        @update:mobile-open="wb.mobileInspectorOpen.value = $event"
      >
        <div class="space-y-1.5">
          <span class="block text-[11px] font-medium text-ink-secondary">Page size</span>
          <SegmentedControl
            :model-value="wb.draft.value.pageSize"
            :options="INVOICE_PAGE_SIZE_OPTIONS"
            label="Page size"
            @update:model-value="wb.setPageSize"
          />
        </div>

        <div class="space-y-2 border-t border-border pt-3">
          <label :for="currencySelectId" class="block text-[11px] font-medium text-ink-secondary">
            Currency preset
          </label>
          <select
            :id="currencySelectId"
            :value="wb.selectedCurrencyPreset.value"
            class="min-h-11 w-full rounded-md border border-border bg-canvas px-2.5 text-sm text-ink focus:border-border-strong md:min-h-8 md:text-xs"
            @change="wb.onCurrencyPresetChange"
          >
            <option v-for="p in INVOICE_CURRENCY_PRESETS" :key="p.code" :value="p.code">
              {{ p.label }}
            </option>
            <option value="CUSTOM">Custom</option>
          </select>
          <div v-if="wb.isCustomCurrency.value" class="grid grid-cols-2 gap-2">
            <UiInput
              v-for="f in CUSTOM_CURRENCY_FIELDS"
              :key="f.key"
              :model-value="wb.draft.value[f.key]"
              :label="f.label"
              :placeholder="f.placeholder"
              monospace
              @update:model-value="patchDraft({ [f.key]: $event })"
            />
          </div>
        </div>

        <div class="space-y-2.5 border-t border-border pt-3">
          <div class="space-y-1.5">
            <span class="block text-[11px] font-medium text-ink-secondary">Tax mode</span>
            <SegmentedControl
              :model-value="wb.draft.value.taxMode"
              :options="INVOICE_TAX_MODE_OPTIONS"
              label="Tax mode"
              @update:model-value="wb.setTaxMode"
            />
          </div>
          <UiInput
            :model-value="wb.draft.value.taxLabel"
            label="Tax label"
            placeholder="Tax / GST / VAT"
            @update:model-value="patchDraft({ taxLabel: $event })"
          />
          <UiInput
            v-if="wb.draft.value.taxMode === 'global'"
            :model-value="wb.draft.value.globalTaxRate"
            label="Tax rate (%)"
            placeholder="0"
            monospace
            @update:model-value="patchDraft({ globalTaxRate: $event })"
          />
        </div>

        <div class="space-y-2.5 border-t border-border pt-3">
          <div class="space-y-1.5">
            <span class="block text-[11px] font-medium text-ink-secondary">Discount</span>
            <SegmentedControl
              :model-value="wb.draft.value.discountType"
              :options="INVOICE_DISCOUNT_TYPE_OPTIONS"
              label="Discount type"
              @update:model-value="wb.setDiscountType"
            />
          </div>
          <UiInput
            v-if="wb.draft.value.discountType !== 'none'"
            :model-value="wb.draft.value.discountValue"
            :label="wb.draft.value.discountType === 'percent' ? 'Discount (%)' : 'Discount amount'"
            placeholder="0"
            monospace
            @update:model-value="patchDraft({ discountValue: $event })"
          />
        </div>

        <InspectorDisclosure
          label="Template export"
          :summary="wb.includeItemsInTemplate.value ? 'With items' : 'Details only'"
        >
          <UiSwitch
            v-model="wb.includeItemsInTemplate.value"
            label="Include line items"
            description="Off saves sender, client & payment details only"
          />
        </InspectorDisclosure>
      </InspectorPanel>
    </div>

    <UiToast :toast="wb.toast" />
  </section>
</template>
