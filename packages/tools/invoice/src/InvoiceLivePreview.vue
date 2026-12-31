<script setup lang="ts">
import { computed } from 'vue';
import { formatCents, type InvoiceTotals } from './invoice-math.ts';
import { INVOICE_MODE_LABELS, INVOICE_MODE_META, type InvoiceDraft } from './invoice-schema.ts';

const {
  draft,
  totals,
  logoUrl = '',
} = defineProps<{ draft: InvoiceDraft; totals: InvoiceTotals; logoUrl?: string }>();

const modeHeading = computed(() => INVOICE_MODE_LABELS[draft.mode].toUpperCase());
const totalHeading = computed(() => (draft.mode === 'receipt' ? 'Amount Paid' : 'Total'));

const fromLines = computed(() =>
  [
    { text: draft.from.taxId, cls: 'font-mono text-[11px] text-zinc-500' },
    { text: draft.from.address, cls: 'whitespace-pre-line text-xs leading-relaxed text-zinc-600' },
    { text: draft.from.email, cls: 'text-xs text-zinc-500' },
  ].filter((l) => l.text.trim()),
);

const billToLines = computed(() =>
  [
    { text: draft.billTo.name, cls: 'text-xs font-semibold text-zinc-950' },
    {
      text: draft.billTo.address,
      cls: 'whitespace-pre-line text-xs leading-relaxed text-zinc-600',
    },
    {
      text: draft.billTo.reference.trim() ? `Ref / PO: ${draft.billTo.reference}` : '',
      cls: 'font-mono text-[11px] text-zinc-500',
    },
  ].filter((l) => l.text.trim()),
);

const metaRows = computed(() => {
  const meta = INVOICE_MODE_META[draft.mode];
  return [
    {
      label: meta.numberLabel,
      value: draft.invoiceNumber,
      cls: 'font-mono font-medium text-zinc-950 tabular-nums',
    },
    { label: 'Issue date', value: draft.issueDate, cls: 'font-mono text-zinc-900 tabular-nums' },
    ...(meta.hasDueDateAndTerms
      ? [
          {
            label: meta.dueDateLabel,
            value: draft.dueDate,
            cls: 'font-mono text-zinc-900 tabular-nums',
          },
          { label: 'Terms', value: draft.paymentTerms, cls: 'text-zinc-900' },
        ]
      : []),
    { label: 'Currency', value: draft.currencyCode, cls: 'font-mono text-zinc-900' },
  ].filter((r) => r.value.trim());
});

const summaryRows = computed(() => {
  const sym = draft.currencySymbol;
  const rows = [{ label: 'Subtotal', suffix: '', value: formatCents(totals.subtotalCents, sym) }];
  if (totals.discountCents > 0) {
    rows.push({
      label: 'Discount',
      suffix:
        draft.discountType === 'percent' && draft.discountValue.trim()
          ? `(${draft.discountValue}%)`
          : '',
      value: formatCents(-totals.discountCents, sym),
    });
  }
  const showTax =
    totals.taxCents > 0 ||
    (draft.taxMode === 'global' &&
      draft.globalTaxRate.trim() !== '' &&
      draft.globalTaxRate.trim() !== '0');
  if (showTax) {
    rows.push({
      label: draft.taxLabel.trim() || 'Tax',
      suffix:
        draft.taxMode === 'global' && draft.globalTaxRate.trim() ? `(${draft.globalTaxRate}%)` : '',
      value: formatCents(totals.taxCents, sym),
    });
  }
  return rows;
});

const footerBlocks = computed(() =>
  [
    {
      title: 'Payment Details',
      text: draft.paymentDetails,
      cls: 'whitespace-pre-line font-mono text-[11px] leading-relaxed text-zinc-600',
    },
    {
      title: 'Notes',
      text: draft.notes,
      cls: 'whitespace-pre-line text-xs leading-relaxed text-zinc-600',
    },
  ].filter((b) => b.text.trim()),
);
</script>

<template>
  <section
    aria-label="Live print preview"
    class="flex min-h-0 flex-col rounded-lg border border-border bg-surface"
  >
    <div class="flex items-center justify-between gap-2 border-b border-border px-3.5 py-2 text-xs">
      <span class="font-medium text-ink">Print preview</span>
      <span class="font-mono text-[11px] text-ink-muted tabular-nums">
        {{ draft.pageSize === 'letter' ? 'US Letter' : 'A4' }}
      </span>
    </div>

    <div class="flex-1 overflow-y-auto bg-surface-subtle p-3 sm:p-4">
      <article
        aria-label="Invoice preview sheet"
        class="mx-auto flex w-full max-w-[560px] flex-col justify-between rounded border border-border bg-paper p-5 text-zinc-900 shadow-xs sm:p-6"
        :class="draft.pageSize === 'letter' ? 'aspect-[8.5/11]' : 'aspect-[210/297]'"
      >
        <div class="space-y-5">
          <div
            class="flex flex-wrap items-start justify-between gap-4 border-b border-zinc-200 pb-4"
          >
            <div class="min-w-0 flex-1 space-y-1">
              <img
                v-if="logoUrl"
                :src="logoUrl"
                alt="Invoice logo preview"
                class="mb-2 max-h-10 w-auto object-contain"
              />
              <div class="text-sm font-semibold text-zinc-950">
                {{ draft.from.name.trim() || 'Your Business Name' }}
              </div>
              <div v-for="(l, i) in fromLines" :key="i" :class="l.cls">{{ l.text }}</div>
            </div>

            <div class="shrink-0 space-y-1.5 text-right">
              <div class="text-lg font-semibold tracking-tight text-zinc-950">
                {{ modeHeading }}
              </div>
              <div v-if="draft.mode === 'receipt'">
                <span
                  class="inline-flex items-center rounded bg-zinc-900 px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-white"
                >
                  PAID
                </span>
              </div>
              <dl class="space-y-0.5 text-xs">
                <div v-for="row in metaRows" :key="row.label" class="flex justify-end gap-2">
                  <dt class="text-zinc-500">{{ row.label }}:</dt>
                  <dd :class="row.cls">{{ row.value }}</dd>
                </div>
              </dl>
            </div>
          </div>

          <div v-if="billToLines.length > 0" class="space-y-0.5">
            <div class="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Bill To
            </div>
            <div v-for="(l, i) in billToLines" :key="i" :class="l.cls">{{ l.text }}</div>
          </div>

          <div class="overflow-x-auto">
            <table class="w-full border-collapse text-xs">
              <thead>
                <tr class="border-y border-zinc-200 bg-zinc-100 text-[11px] text-zinc-600">
                  <th class="px-2 py-1.5 text-left font-medium">Description</th>
                  <th class="px-2 py-1.5 text-right font-medium">Qty</th>
                  <th class="px-2 py-1.5 text-right font-medium">Unit Price</th>
                  <th
                    v-if="draft.taxMode === 'per-line'"
                    class="px-2 py-1.5 text-right font-medium"
                  >
                    Tax %
                  </th>
                  <th class="px-2 py-1.5 text-right font-medium">Amount</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-zinc-200">
                <tr v-for="(item, index) in draft.lineItems" :key="item.id">
                  <td class="px-2 py-2 align-top text-zinc-900">
                    {{ item.description.trim() || 'Line item' }}
                  </td>
                  <td class="px-2 py-2 text-right align-top font-mono text-zinc-600 tabular-nums">
                    {{ item.quantity.trim() || '0' }}
                  </td>
                  <td class="px-2 py-2 text-right align-top font-mono text-zinc-600 tabular-nums">
                    {{
                      formatCents(totals.lines[index]?.unitPriceCents ?? 0, draft.currencySymbol)
                    }}
                  </td>
                  <td
                    v-if="draft.taxMode === 'per-line'"
                    class="px-2 py-2 text-right align-top font-mono text-zinc-600 tabular-nums"
                  >
                    {{ item.taxRate.trim() || '0' }}%
                  </td>
                  <td
                    class="px-2 py-2 text-right align-top font-mono font-medium text-zinc-950 tabular-nums"
                  >
                    {{
                      formatCents(totals.lines[index]?.lineTotalCents ?? 0, draft.currencySymbol)
                    }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div class="flex justify-end">
            <dl class="w-full max-w-xs space-y-1.5 text-xs">
              <div
                v-for="row in summaryRows"
                :key="row.label"
                class="flex items-center justify-between gap-4"
              >
                <dt class="text-zinc-600">
                  {{ row.label }}
                  <span v-if="row.suffix" class="tabular-nums">{{ row.suffix }}</span>
                </dt>
                <dd class="font-mono text-zinc-900 tabular-nums">{{ row.value }}</dd>
              </div>
              <div class="flex items-center justify-between gap-4 border-t border-zinc-900 pt-2">
                <dt class="font-semibold text-zinc-950">{{ totalHeading }}</dt>
                <dd class="font-mono text-sm font-semibold text-zinc-950 tabular-nums">
                  {{ formatCents(totals.totalCents, draft.currencySymbol) }}
                </dd>
              </div>
            </dl>
          </div>
        </div>

        <div v-if="footerBlocks.length > 0" class="mt-6 space-y-3 border-t border-zinc-200 pt-4">
          <div v-for="b in footerBlocks" :key="b.title" class="space-y-0.5">
            <div class="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              {{ b.title }}
            </div>
            <p :class="b.cls">{{ b.text }}</p>
          </div>
        </div>
      </article>
    </div>
  </section>
</template>
