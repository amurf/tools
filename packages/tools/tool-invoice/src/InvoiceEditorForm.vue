<script setup lang="ts">
import { computed, useId } from 'vue';
import { SegmentedControl, SuiteButton, SuiteInput, type SegmentedOption } from '@suite/ui';
import { formatCents, type InvoiceTotals } from './invoice-math.ts';
import type { InvoiceDraft, InvoiceLineItem, InvoiceMode } from './invoice-schema.ts';

const {
  draft,
  totals,
  logoUrl = '',
  logoInfo = '',
  disabled = false,
} = defineProps<{
  draft: InvoiceDraft;
  totals: InvoiceTotals;
  logoUrl?: string;
  logoInfo?: string;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  'update:draft': [next: InvoiceDraft];
  'upload-logo': [file: File];
  'remove-logo': [];
  'add-item': [];
  'duplicate-item': [index: number];
  'remove-item': [index: number];
  'move-item': [index: number, delta: -1 | 1];
}>();

const idPrefix = useId();
const logoInputId = `${idPrefix}-logo`;
const fromAddressId = `${idPrefix}-from-addr`;
const toAddressId = `${idPrefix}-to-addr`;
const paymentId = `${idPrefix}-payment`;
const notesId = `${idPrefix}-notes`;

const modeOptions: readonly SegmentedOption[] = [
  { value: 'invoice', label: 'Invoice' },
  { value: 'tax-invoice', label: 'Tax Invoice' },
  { value: 'receipt', label: 'Receipt' },
  { value: 'estimate', label: 'Estimate' },
];

const numberLabel = computed(() =>
  draft.mode === 'receipt' ? 'Receipt #' : draft.mode === 'estimate' ? 'Estimate #' : 'Invoice #',
);

const dueLabel = computed(() => (draft.mode === 'estimate' ? 'Valid until' : 'Due date'));

function updateField<K extends keyof InvoiceDraft>(key: K, value: InvoiceDraft[K]): void {
  emit('update:draft', { ...draft, [key]: value });
}

function updateMode(value: string): void {
  if (
    value === 'invoice' ||
    value === 'tax-invoice' ||
    value === 'receipt' ||
    value === 'estimate'
  ) {
    updateField('mode', value satisfies InvoiceMode);
  }
}

function updateFrom<K extends keyof InvoiceDraft['from']>(key: K, value: string): void {
  emit('update:draft', { ...draft, from: { ...draft.from, [key]: value } });
}

function updateBillTo<K extends keyof InvoiceDraft['billTo']>(key: K, value: string): void {
  emit('update:draft', { ...draft, billTo: { ...draft.billTo, [key]: value } });
}

function updateLineItem<K extends keyof InvoiceLineItem>(
  index: number,
  key: K,
  value: InvoiceLineItem[K],
): void {
  const nextItems = draft.lineItems.map((item, idx) =>
    idx === index ? { ...item, [key]: value } : item,
  );
  emit('update:draft', { ...draft, lineItems: nextItems });
}

function onTextareaInput(event: Event, apply: (value: string) => void): void {
  if (event.target instanceof HTMLTextAreaElement) {
    apply(event.target.value);
  }
}

function onLineInput(
  event: Event,
  index: number,
  key: 'description' | 'quantity' | 'unitPrice' | 'taxRate',
): void {
  if (event.target instanceof HTMLInputElement) {
    updateLineItem(index, key, event.target.value);
  }
}

function onLogoChange(event: Event): void {
  if (!(event.target instanceof HTMLInputElement)) return;
  const file = event.target.files?.[0];
  event.target.value = '';
  if (file) {
    emit('upload-logo', file);
  }
}
</script>

<template>
  <div class="space-y-4">
    <!-- Document Mode & Metadata -->
    <section class="space-y-3 rounded-lg border border-border bg-surface p-4">
      <div class="space-y-1.5">
        <span class="block text-[11px] font-medium text-ink-secondary">Document type</span>
        <SegmentedControl
          :model-value="draft.mode"
          :options="modeOptions"
          label="Document type"
          compact
          @update:model-value="updateMode"
        />
      </div>

      <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SuiteInput
          :model-value="draft.invoiceNumber"
          :label="numberLabel"
          placeholder="INV-001"
          monospace
          :disabled
          @update:model-value="(val) => updateField('invoiceNumber', val)"
        />
        <SuiteInput
          :model-value="draft.issueDate"
          label="Issue date"
          placeholder="YYYY-MM-DD"
          monospace
          :disabled
          @update:model-value="(val) => updateField('issueDate', val)"
        />
        <SuiteInput
          :model-value="draft.dueDate"
          :label="dueLabel"
          placeholder="YYYY-MM-DD"
          monospace
          :disabled
          @update:model-value="(val) => updateField('dueDate', val)"
        />
        <SuiteInput
          :model-value="draft.paymentTerms"
          label="Payment terms"
          placeholder="Net 14"
          :disabled
          @update:model-value="(val) => updateField('paymentTerms', val)"
        />
      </div>
    </section>

    <!-- From & Bill To -->
    <div class="grid gap-4 sm:grid-cols-2">
      <section class="space-y-3 rounded-lg border border-border bg-surface p-4">
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-xs font-medium text-ink">From</h2>
          <div class="flex items-center gap-2">
            <label
              :for="logoInputId"
              class="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-md border border-border bg-surface px-2.5 text-xs font-medium text-ink-secondary hover:border-border-strong hover:text-ink md:min-h-7"
            >
              {{ logoUrl ? 'Replace logo' : 'Add logo' }}
            </label>
            <input
              :id="logoInputId"
              type="file"
              accept="image/png,image/jpeg,.png,.jpg,.jpeg"
              class="sr-only"
              aria-label="Upload logo image"
              :disabled
              @change="onLogoChange"
            />
            <SuiteButton
              v-if="logoUrl"
              variant="ghost"
              compact
              :disabled
              @click="emit('remove-logo')"
            >
              Remove
            </SuiteButton>
          </div>
        </div>

        <div
          v-if="logoUrl"
          class="flex items-center justify-between gap-3 rounded-md border border-border bg-surface-subtle px-3 py-2"
        >
          <img :src="logoUrl" alt="Uploaded sender logo" class="max-h-8 w-auto object-contain" />
          <span class="font-mono text-[11px] text-ink-muted tabular-nums">
            {{ logoInfo }}
          </span>
        </div>

        <SuiteInput
          :model-value="draft.from.name"
          label="Business / sender name"
          placeholder="Northbridge Studio"
          :disabled
          @update:model-value="(val) => updateFrom('name', val)"
        />
        <div class="grid gap-3 sm:grid-cols-2">
          <SuiteInput
            :model-value="draft.from.taxId"
            label="Tax ID / ABN / EIN / VAT"
            placeholder="ABN 12 345 678 901"
            monospace
            :disabled
            @update:model-value="(val) => updateFrom('taxId', val)"
          />
          <SuiteInput
            :model-value="draft.from.email"
            label="Sender email"
            placeholder="billing@studio.example"
            :disabled
            @update:model-value="(val) => updateFrom('email', val)"
          />
        </div>
        <div class="space-y-1.5">
          <label :for="fromAddressId" class="block text-xs font-medium text-ink">
            Sender address
          </label>
          <textarea
            :id="fromAddressId"
            :value="draft.from.address"
            rows="2"
            placeholder="Street, city, postal code"
            :disabled
            class="min-h-16 w-full rounded-md border border-border bg-canvas px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-border-strong disabled:opacity-50 md:text-xs"
            @input="(e) => onTextareaInput(e, (val) => updateFrom('address', val))"
          />
        </div>
      </section>

      <section class="space-y-3 rounded-lg border border-border bg-surface p-4">
        <h2 class="text-xs font-medium text-ink">Bill to</h2>
        <SuiteInput
          :model-value="draft.billTo.name"
          label="Client name"
          placeholder="Pacific Retail Group"
          :disabled
          @update:model-value="(val) => updateBillTo('name', val)"
        />
        <SuiteInput
          :model-value="draft.billTo.reference"
          label="Reference / PO number"
          placeholder="PO-8841"
          monospace
          :disabled
          @update:model-value="(val) => updateBillTo('reference', val)"
        />
        <div class="space-y-1.5">
          <label :for="toAddressId" class="block text-xs font-medium text-ink">
            Client address
          </label>
          <textarea
            :id="toAddressId"
            :value="draft.billTo.address"
            rows="3"
            placeholder="Client street, city, postal code"
            :disabled
            class="min-h-20 w-full rounded-md border border-border bg-canvas px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-border-strong disabled:opacity-50 md:text-xs"
            @input="(e) => onTextareaInput(e, (val) => updateBillTo('address', val))"
          />
        </div>
      </section>
    </div>

    <!-- Line Items -->
    <section class="space-y-3 rounded-lg border border-border bg-surface p-4">
      <div class="flex items-center justify-between gap-2">
        <h2 class="text-xs font-medium text-ink">
          Line items
          <span class="ml-1 font-mono text-ink-muted tabular-nums"
            >({{ draft.lineItems.length }})</span
          >
        </h2>
        <SuiteButton variant="outline" compact shortcut="⌘↵" :disabled @click="emit('add-item')">
          Add line item
        </SuiteButton>
      </div>

      <div class="space-y-2.5">
        <div
          v-for="(item, index) in draft.lineItems"
          :key="item.id"
          class="space-y-2 rounded-md border border-border bg-surface-subtle p-3"
        >
          <div class="grid gap-2 sm:grid-cols-12">
            <div class="sm:col-span-6">
              <label
                :for="`${idPrefix}-desc-${item.id}`"
                class="mb-1 block text-[11px] font-medium text-ink-secondary"
              >
                Line item description
              </label>
              <input
                :id="`${idPrefix}-desc-${item.id}`"
                type="text"
                :value="item.description"
                placeholder="Design & engineering services"
                :disabled
                class="min-h-11 w-full rounded-md border border-border bg-canvas px-2.5 text-sm text-ink placeholder:text-ink-muted focus:border-border-strong md:min-h-8 md:text-xs"
                @input="(e) => onLineInput(e, index, 'description')"
              />
            </div>

            <div class="grid grid-cols-2 gap-2 sm:col-span-6 sm:grid-cols-6">
              <div :class="draft.taxMode === 'per-line' ? 'sm:col-span-2' : 'sm:col-span-2'">
                <label
                  :for="`${idPrefix}-qty-${item.id}`"
                  class="mb-1 block text-[11px] font-medium text-ink-secondary"
                >
                  Line item quantity
                </label>
                <input
                  :id="`${idPrefix}-qty-${item.id}`"
                  type="text"
                  inputmode="decimal"
                  :value="item.quantity"
                  placeholder="1"
                  :disabled
                  class="min-h-11 w-full rounded-md border border-border bg-canvas px-2.5 font-mono text-sm text-ink tabular-nums placeholder:text-ink-muted focus:border-border-strong md:min-h-8 md:text-xs"
                  @input="(e) => onLineInput(e, index, 'quantity')"
                />
              </div>

              <div :class="draft.taxMode === 'per-line' ? 'sm:col-span-2' : 'sm:col-span-4'">
                <label
                  :for="`${idPrefix}-price-${item.id}`"
                  class="mb-1 block text-[11px] font-medium text-ink-secondary"
                >
                  Line item unit price
                </label>
                <input
                  :id="`${idPrefix}-price-${item.id}`"
                  type="text"
                  inputmode="decimal"
                  :value="item.unitPrice"
                  placeholder="0.00"
                  :disabled
                  class="min-h-11 w-full rounded-md border border-border bg-canvas px-2.5 font-mono text-sm text-ink tabular-nums placeholder:text-ink-muted focus:border-border-strong md:min-h-8 md:text-xs"
                  @input="(e) => onLineInput(e, index, 'unitPrice')"
                />
              </div>

              <div v-if="draft.taxMode === 'per-line'" class="col-span-2 sm:col-span-2">
                <label
                  :for="`${idPrefix}-tax-${item.id}`"
                  class="mb-1 block text-[11px] font-medium text-ink-secondary"
                >
                  Line item tax %
                </label>
                <input
                  :id="`${idPrefix}-tax-${item.id}`"
                  type="text"
                  inputmode="decimal"
                  :value="item.taxRate"
                  placeholder="0"
                  :disabled
                  class="min-h-11 w-full rounded-md border border-border bg-canvas px-2.5 font-mono text-sm text-ink tabular-nums placeholder:text-ink-muted focus:border-border-strong md:min-h-8 md:text-xs"
                  @input="(e) => onLineInput(e, index, 'taxRate')"
                />
              </div>
            </div>
          </div>

          <div
            class="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2"
          >
            <div class="flex items-center gap-1">
              <button
                type="button"
                class="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded border border-border bg-surface px-2 text-xs text-ink-secondary hover:border-border-strong hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 md:min-h-7 md:min-w-7"
                :aria-label="`Move item ${index + 1} up`"
                :disabled="disabled || index === 0"
                @click="emit('move-item', index, -1)"
              >
                ↑
              </button>
              <button
                type="button"
                class="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded border border-border bg-surface px-2 text-xs text-ink-secondary hover:border-border-strong hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 md:min-h-7 md:min-w-7"
                :aria-label="`Move item ${index + 1} down`"
                :disabled="disabled || index === draft.lineItems.length - 1"
                @click="emit('move-item', index, 1)"
              >
                ↓
              </button>
              <button
                type="button"
                class="inline-flex min-h-11 cursor-pointer items-center justify-center rounded border border-border bg-surface px-2.5 text-xs text-ink-secondary hover:border-border-strong hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 md:min-h-7"
                :aria-label="`Duplicate item ${index + 1}`"
                :disabled
                @click="emit('duplicate-item', index)"
              >
                Duplicate
              </button>
              <button
                type="button"
                class="inline-flex min-h-11 cursor-pointer items-center justify-center rounded border border-transparent px-2.5 text-xs text-ink-secondary hover:text-danger disabled:cursor-not-allowed disabled:opacity-40 md:min-h-7"
                :aria-label="`Remove item ${index + 1}`"
                :disabled="disabled || draft.lineItems.length <= 1"
                @click="emit('remove-item', index)"
              >
                Remove
              </button>
            </div>

            <div class="font-mono text-xs font-medium text-ink tabular-nums">
              {{ formatCents(totals.lines[index]?.lineTotalCents ?? 0, draft.currencySymbol) }}
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- Payment Details & Notes -->
    <div class="grid gap-4 sm:grid-cols-2">
      <section class="space-y-1.5 rounded-lg border border-border bg-surface p-4">
        <label :for="paymentId" class="block text-xs font-medium text-ink">Payment details</label>
        <textarea
          :id="paymentId"
          :value="draft.paymentDetails"
          rows="3"
          placeholder="Bank name, BSB / Account, IBAN / BIC, or ACH routing"
          :disabled
          class="min-h-20 w-full rounded-md border border-border bg-canvas px-3 py-2 font-mono text-sm text-ink placeholder:text-ink-muted focus:border-border-strong disabled:opacity-50 md:text-xs"
          @input="(e) => onTextareaInput(e, (val) => updateField('paymentDetails', val))"
        />
      </section>

      <section class="space-y-1.5 rounded-lg border border-border bg-surface p-4">
        <label :for="notesId" class="block text-xs font-medium text-ink">Notes</label>
        <textarea
          :id="notesId"
          :value="draft.notes"
          rows="3"
          placeholder="Thank you for your business."
          :disabled
          class="min-h-20 w-full rounded-md border border-border bg-canvas px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-border-strong disabled:opacity-50 md:text-xs"
          @input="(e) => onTextareaInput(e, (val) => updateField('notes', val))"
        />
      </section>
    </div>
  </div>
</template>
