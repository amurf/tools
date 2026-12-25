<script setup lang="ts">
import { computed } from 'vue';
import { formatCents, type InvoiceTotals } from './invoice-math.ts';
import { INVOICE_MODE_LABELS, type InvoiceDraft } from './invoice-schema.ts';

const {
  draft,
  totals,
  logoUrl = '',
} = defineProps<{
  draft: InvoiceDraft;
  totals: InvoiceTotals;
  logoUrl?: string;
}>();

const modeHeading = computed(() => INVOICE_MODE_LABELS[draft.mode].toUpperCase());
const numberHeading = computed(() =>
  draft.mode === 'receipt' ? 'Receipt #' : draft.mode === 'estimate' ? 'Estimate #' : 'Invoice #',
);
const dueHeading = computed(() => (draft.mode === 'estimate' ? 'Valid until' : 'Due date'));
const totalHeading = computed(() => (draft.mode === 'receipt' ? 'Amount Paid' : 'Total'));

const showTaxRow = computed(
  () =>
    totals.taxCents > 0 ||
    (draft.taxMode === 'global' &&
      draft.globalTaxRate.trim().length > 0 &&
      draft.globalTaxRate.trim() !== '0'),
);

const pageBadge = computed(() => (draft.pageSize === 'letter' ? 'US Letter' : 'A4'));
const sheetAspectClass = computed(() =>
  draft.pageSize === 'letter' ? 'aspect-[8.5/11]' : 'aspect-[210/297]',
);
</script>

<template>
  <section
    aria-label="Live print preview"
    class="flex min-h-0 flex-col rounded-lg border border-border bg-surface"
  >
    <div class="flex items-center justify-between gap-2 border-b border-border px-3.5 py-2 text-xs">
      <span class="font-medium text-ink">Print preview</span>
      <span class="font-mono text-[11px] text-ink-muted tabular-nums">{{ pageBadge }}</span>
    </div>

    <div class="flex-1 overflow-y-auto bg-surface-subtle p-3 sm:p-4">
      <article
        aria-label="Invoice preview sheet"
        class="mx-auto flex w-full max-w-[560px] flex-col justify-between rounded border border-border bg-paper p-5 text-zinc-900 shadow-xs sm:p-6"
        :class="sheetAspectClass"
      >
        <div class="space-y-5">
          <!-- Header -->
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
              <div v-if="draft.from.taxId.trim()" class="font-mono text-[11px] text-zinc-500">
                {{ draft.from.taxId }}
              </div>
              <div
                v-if="draft.from.address.trim()"
                class="whitespace-pre-line text-xs leading-relaxed text-zinc-600"
              >
                {{ draft.from.address }}
              </div>
              <div v-if="draft.from.email.trim()" class="text-xs text-zinc-500">
                {{ draft.from.email }}
              </div>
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
                <div v-if="draft.invoiceNumber.trim()" class="flex justify-end gap-2">
                  <dt class="text-zinc-500">{{ numberHeading }}:</dt>
                  <dd class="font-mono font-medium text-zinc-950 tabular-nums">
                    {{ draft.invoiceNumber }}
                  </dd>
                </div>
                <div v-if="draft.issueDate.trim()" class="flex justify-end gap-2">
                  <dt class="text-zinc-500">Issue date:</dt>
                  <dd class="font-mono text-zinc-900 tabular-nums">{{ draft.issueDate }}</dd>
                </div>
                <div v-if="draft.dueDate.trim()" class="flex justify-end gap-2">
                  <dt class="text-zinc-500">{{ dueHeading }}:</dt>
                  <dd class="font-mono text-zinc-900 tabular-nums">{{ draft.dueDate }}</dd>
                </div>
                <div v-if="draft.paymentTerms.trim()" class="flex justify-end gap-2">
                  <dt class="text-zinc-500">Terms:</dt>
                  <dd class="text-zinc-900">{{ draft.paymentTerms }}</dd>
                </div>
                <div v-if="draft.currencyCode.trim()" class="flex justify-end gap-2">
                  <dt class="text-zinc-500">Currency:</dt>
                  <dd class="font-mono text-zinc-900">{{ draft.currencyCode }}</dd>
                </div>
              </dl>
            </div>
          </div>

          <!-- Bill To -->
          <div
            v-if="
              draft.billTo.name.trim() ||
              draft.billTo.address.trim() ||
              draft.billTo.reference.trim()
            "
            class="space-y-0.5"
          >
            <div class="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Bill To
            </div>
            <div v-if="draft.billTo.name.trim()" class="text-xs font-semibold text-zinc-950">
              {{ draft.billTo.name }}
            </div>
            <div
              v-if="draft.billTo.address.trim()"
              class="whitespace-pre-line text-xs leading-relaxed text-zinc-600"
            >
              {{ draft.billTo.address }}
            </div>
            <div v-if="draft.billTo.reference.trim()" class="font-mono text-[11px] text-zinc-500">
              Ref / PO: {{ draft.billTo.reference }}
            </div>
          </div>

          <!-- Line Items Table -->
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

          <!-- Summary Totals -->
          <div class="flex justify-end">
            <dl class="w-full max-w-xs space-y-1.5 text-xs">
              <div class="flex items-center justify-between gap-4">
                <dt class="text-zinc-600">Subtotal</dt>
                <dd class="font-mono text-zinc-900 tabular-nums">
                  {{ formatCents(totals.subtotalCents, draft.currencySymbol) }}
                </dd>
              </div>

              <div v-if="totals.discountCents > 0" class="flex items-center justify-between gap-4">
                <dt class="text-zinc-600">
                  Discount
                  <span
                    v-if="draft.discountType === 'percent' && draft.discountValue.trim()"
                    class="tabular-nums"
                  >
                    ({{ draft.discountValue }}%)
                  </span>
                </dt>
                <dd class="font-mono text-zinc-900 tabular-nums">
                  {{ formatCents(-totals.discountCents, draft.currencySymbol) }}
                </dd>
              </div>

              <div v-if="showTaxRow" class="flex items-center justify-between gap-4">
                <dt class="text-zinc-600">
                  {{ draft.taxLabel.trim() || 'Tax' }}
                  <span
                    v-if="draft.taxMode === 'global' && draft.globalTaxRate.trim()"
                    class="tabular-nums"
                  >
                    ({{ draft.globalTaxRate }}%)
                  </span>
                </dt>
                <dd class="font-mono text-zinc-900 tabular-nums">
                  {{ formatCents(totals.taxCents, draft.currencySymbol) }}
                </dd>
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

        <!-- Footer Blocks -->
        <div
          v-if="draft.paymentDetails.trim() || draft.notes.trim()"
          class="mt-6 space-y-3 border-t border-zinc-200 pt-4"
        >
          <div v-if="draft.paymentDetails.trim()" class="space-y-0.5">
            <div class="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Payment Details
            </div>
            <p class="whitespace-pre-line font-mono text-[11px] leading-relaxed text-zinc-600">
              {{ draft.paymentDetails }}
            </p>
          </div>
          <div v-if="draft.notes.trim()" class="space-y-0.5">
            <div class="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Notes
            </div>
            <p class="whitespace-pre-line text-xs leading-relaxed text-zinc-600">
              {{ draft.notes }}
            </p>
          </div>
        </div>
      </article>
    </div>
  </section>
</template>
