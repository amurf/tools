<script setup lang="ts">
import { computed, useId } from 'vue';
import { SegmentedControl, UiButton, UiInput, UiTextarea, type SegmentedOption } from '@tools/ui';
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
const MODE_OPTIONS: readonly SegmentedOption[] = [
  { value: 'invoice', label: 'Invoice' },
  { value: 'tax-invoice', label: 'Tax Invoice' },
  { value: 'receipt', label: 'Receipt' },
  { value: 'estimate', label: 'Estimate' },
];
const DIRS = [
  { d: -1 as const, icon: '↑', word: 'up' },
  { d: 1 as const, icon: '↓', word: 'down' },
] as const;
const INPUT_CLS =
  'min-h-11 w-full rounded-md border border-border bg-canvas px-2.5 text-sm text-ink placeholder:text-ink-muted focus:border-border-strong md:min-h-8 md:text-xs';
const ACTION_BTN_CLS =
  'inline-flex min-h-11 cursor-pointer items-center justify-center rounded border border-border bg-surface text-xs text-ink-secondary hover:border-border-strong hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 md:min-h-7';

const metaFields = computed(() => [
  {
    key: 'invoiceNumber' as const,
    label:
      draft.mode === 'receipt'
        ? 'Receipt #'
        : draft.mode === 'estimate'
          ? 'Estimate #'
          : 'Invoice #',
    ph: 'INV-001',
    mono: true,
  },
  { key: 'issueDate' as const, label: 'Issue date', ph: 'YYYY-MM-DD', mono: true },
  {
    key: 'dueDate' as const,
    label: draft.mode === 'estimate' ? 'Valid until' : 'Due date',
    ph: 'YYYY-MM-DD',
    mono: true,
  },
  { key: 'paymentTerms' as const, label: 'Payment terms', ph: 'Net 14', mono: false },
]);

const lineNumericFields = computed(() => {
  const perLine = draft.taxMode === 'per-line';
  return [
    { key: 'quantity' as const, id: 'qty', label: 'Qty', ph: '1', cls: 'sm:col-span-2' },
    {
      key: 'unitPrice' as const,
      id: 'price',
      label: 'Unit price',
      ph: '0.00',
      cls: perLine ? 'sm:col-span-2' : 'sm:col-span-4',
    },
    ...(perLine
      ? [
          {
            key: 'taxRate' as const,
            id: 'tax',
            label: 'Tax %',
            ph: '0',
            cls: 'col-span-2 sm:col-span-2',
          },
        ]
      : []),
  ];
});

const patch = (p: Partial<InvoiceDraft>) => emit('update:draft', { ...draft, ...p });
const updateMode = (v: string) => {
  if (v === 'invoice' || v === 'tax-invoice' || v === 'receipt' || v === 'estimate') {
    patch({ mode: v satisfies InvoiceMode });
  }
};
const patchFrom = (p: Partial<InvoiceDraft['from']>) => patch({ from: { ...draft.from, ...p } });
const patchTo = (p: Partial<InvoiceDraft['billTo']>) =>
  patch({ billTo: { ...draft.billTo, ...p } });

function onLineInput(
  e: Event,
  idx: number,
  key: 'description' | 'quantity' | 'unitPrice' | 'taxRate',
): void {
  if (!(e.target instanceof HTMLInputElement)) return;
  const val = e.target.value;
  patch({
    lineItems: draft.lineItems.map<InvoiceLineItem>((it, i) =>
      i === idx ? { ...it, [key]: val } : it,
    ),
  });
}

function onLogoChange(e: Event): void {
  if (!(e.target instanceof HTMLInputElement)) return;
  const file = e.target.files?.[0];
  e.target.value = '';
  if (file) emit('upload-logo', file);
}
</script>

<template>
  <div class="space-y-4">
    <section class="space-y-3 rounded-lg border border-border bg-surface p-4">
      <div class="space-y-1.5">
        <span class="block text-[11px] font-medium text-ink-secondary">Document type</span>
        <SegmentedControl
          :model-value="draft.mode"
          :options="MODE_OPTIONS"
          label="Document type"
          compact
          @update:model-value="updateMode"
        />
      </div>
      <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <UiInput
          v-for="f in metaFields"
          :key="f.key"
          :model-value="draft[f.key]"
          :label="f.label"
          :placeholder="f.ph"
          :monospace="f.mono"
          :disabled
          @update:model-value="patch({ [f.key]: $event })"
        />
      </div>
    </section>

    <div class="grid gap-4 sm:grid-cols-2">
      <section class="space-y-3 rounded-lg border border-border bg-surface p-4">
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-xs font-medium text-ink">From</h2>
          <div class="flex items-center gap-2">
            <label
              :for="`${idPrefix}-logo`"
              class="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-md border border-border bg-surface px-2.5 text-xs font-medium text-ink-secondary hover:border-border-strong hover:text-ink md:min-h-7"
            >
              {{ logoUrl ? 'Replace logo' : 'Add logo' }}
            </label>
            <input
              :id="`${idPrefix}-logo`"
              type="file"
              accept="image/png,image/jpeg,.png,.jpg,.jpeg"
              class="sr-only"
              aria-label="Upload logo image"
              :disabled
              @change="onLogoChange"
            />
            <UiButton v-if="logoUrl" variant="ghost" compact :disabled @click="emit('remove-logo')"
              >Remove</UiButton
            >
          </div>
        </div>
        <div
          v-if="logoUrl"
          class="flex items-center justify-between gap-3 rounded-md border border-border bg-surface-subtle px-3 py-2"
        >
          <img :src="logoUrl" alt="Uploaded sender logo" class="max-h-8 w-auto object-contain" />
          <span class="font-mono text-[11px] text-ink-muted tabular-nums">{{ logoInfo }}</span>
        </div>
        <UiInput
          :model-value="draft.from.name"
          label="Business / sender name"
          placeholder="Northbridge Studio"
          :disabled
          @update:model-value="patchFrom({ name: $event })"
        />
        <div class="grid gap-3 sm:grid-cols-2">
          <UiInput
            :model-value="draft.from.taxId"
            label="Tax ID / ABN / EIN / VAT"
            placeholder="ABN 12 345 678 901"
            monospace
            :disabled
            @update:model-value="patchFrom({ taxId: $event })"
          />
          <UiInput
            :model-value="draft.from.email"
            label="Sender email"
            placeholder="billing@studio.example"
            :disabled
            @update:model-value="patchFrom({ email: $event })"
          />
        </div>
        <UiTextarea
          :model-value="draft.from.address"
          label="Sender address"
          :rows="2"
          placeholder="Street, city, postal code"
          :disabled
          @update:model-value="patchFrom({ address: $event })"
        />
      </section>

      <section class="space-y-3 rounded-lg border border-border bg-surface p-4">
        <h2 class="text-xs font-medium text-ink">Bill to</h2>
        <UiInput
          :model-value="draft.billTo.name"
          label="Client name"
          placeholder="Pacific Retail Group"
          :disabled
          @update:model-value="patchTo({ name: $event })"
        />
        <UiInput
          :model-value="draft.billTo.reference"
          label="Reference / PO number"
          placeholder="PO-8841"
          monospace
          :disabled
          @update:model-value="patchTo({ reference: $event })"
        />
        <UiTextarea
          :model-value="draft.billTo.address"
          label="Client address"
          :rows="3"
          placeholder="Client street, city, postal code"
          :disabled
          @update:model-value="patchTo({ address: $event })"
        />
      </section>
    </div>

    <section class="space-y-3 rounded-lg border border-border bg-surface p-4">
      <div class="flex items-center justify-between gap-2">
        <h2 class="text-xs font-medium text-ink">
          Line items
          <span class="ml-1 font-mono text-ink-muted tabular-nums"
            >({{ draft.lineItems.length }})</span
          >
        </h2>
        <UiButton variant="outline" compact shortcut="⌘↵" :disabled @click="emit('add-item')">
          Add line item
        </UiButton>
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
                Description
              </label>
              <input
                :id="`${idPrefix}-desc-${item.id}`"
                type="text"
                :value="item.description"
                placeholder="Design & engineering services"
                :disabled
                :class="INPUT_CLS"
                @input="onLineInput($event, index, 'description')"
              />
            </div>

            <div class="grid grid-cols-2 gap-2 sm:col-span-6 sm:grid-cols-6">
              <div v-for="nf in lineNumericFields" :key="nf.key" :class="nf.cls">
                <label
                  :for="`${idPrefix}-${nf.id}-${item.id}`"
                  class="mb-1 block text-[11px] font-medium text-ink-secondary"
                >
                  {{ nf.label }}
                </label>
                <input
                  :id="`${idPrefix}-${nf.id}-${item.id}`"
                  type="text"
                  inputmode="decimal"
                  :value="item[nf.key]"
                  :placeholder="nf.ph"
                  :disabled
                  :class="[INPUT_CLS, 'font-mono tabular-nums']"
                  @input="onLineInput($event, index, nf.key)"
                />
              </div>
            </div>
          </div>

          <div
            class="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2"
          >
            <div class="flex items-center gap-1">
              <button
                v-for="dir in DIRS"
                :key="dir.word"
                type="button"
                :class="[ACTION_BTN_CLS, 'min-w-11 px-2 md:min-w-7']"
                :aria-label="`Move item ${index + 1} ${dir.word}`"
                :disabled="
                  disabled || (dir.d === -1 ? index === 0 : index === draft.lineItems.length - 1)
                "
                @click="emit('move-item', index, dir.d)"
              >
                {{ dir.icon }}
              </button>
              <button
                type="button"
                :class="[ACTION_BTN_CLS, 'px-2.5']"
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

    <div class="grid gap-4 sm:grid-cols-2">
      <section class="rounded-lg border border-border bg-surface p-4">
        <UiTextarea
          :model-value="draft.paymentDetails"
          label="Payment details"
          :rows="3"
          monospace
          placeholder="Bank name, BSB / Account, IBAN / BIC, or ACH routing"
          :disabled
          @update:model-value="patch({ paymentDetails: $event })"
        />
      </section>
      <section class="rounded-lg border border-border bg-surface p-4">
        <UiTextarea
          :model-value="draft.notes"
          label="Notes"
          :rows="3"
          placeholder="Thank you for your business."
          :disabled
          @update:model-value="patch({ notes: $event })"
        />
      </section>
    </div>
  </div>
</template>
