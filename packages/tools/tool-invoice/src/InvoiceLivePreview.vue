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
</script>

<template>
  <section aria-label="Live print preview" class="space-y-2">
    <div class="flex items-center justify-between gap-2 text-xs text-ink-muted">
      <span>Live print preview</span>
      <span class="font-mono tabular-nums">{{ pageBadge }}</span>
    </div>

    <div
      class="flex flex-col justify-between rounded-lg border border-border bg-surface p-5 text-ink sm:p-6"
      :class="draft.pageSize === 'letter' ? 'min-h-[34rem]' : 'min-h-[36rem]'"
    >
      <div class="space-y-5">
        <!-- Header -->
        <div class="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
          <div class="min-w-0 flex-1 space-y-1">
            <img
              v-if="logoUrl"
              :src="logoUrl"
              alt="Invoice logo preview"
              class="mb-2 max-h-10 w-auto object-contain"
            />
            <div class="text-sm font-semibold text-ink">
              {{ draft.from.name.trim() || 'Your Business Name' }}
            </div>
            <div v-if="draft.from.taxId.trim()" class="font-mono text-[11px] text-ink-muted">
              {{ draft.from.taxId }}
            </div>
            <div
              v-if="draft.from.address.trim()"
              class="whitespace-pre-line text-xs leading-relaxed text-ink-secondary"
            >
              {{ draft.from.address }}
            </div>
            <div v-if="draft.from.email.trim()" class="text-xs text-ink-muted">
              {{ draft.from.email }}
            </div>
          </div>

          <div class="shrink-0 space-y-1.5 text-right">
            <div class="text-lg font-semibold tracking-tight text-ink">
              {{ modeHeading }}
            </div>
            <div v-if="draft.mode === 'receipt'">
              <span
                class="inline-flex items-center rounded bg-accent px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-accent-ink"
              >
                PAID
              </span>
            </div>
            <dl class="space-y-0.5 text-xs">
              <div v-if="draft.invoiceNumber.trim()" class="flex justify-end gap-2">
                <dt class="text-ink-muted">{{ numberHeading }}:</dt>
                <dd class="font-mono font-medium text-ink tabular-nums">
                  {{ draft.invoiceNumber }}
                </dd>
              </div>
              <div v-if="draft.issueDate.trim()" class="flex justify-end gap-2">
                <dt class="text-ink-muted">Issue date:</dt>
                <dd class="font-mono text-ink tabular-nums">{{ draft.issueDate }}</dd>
              </div>
              <div v-if="draft.dueDate.trim()" class="flex justify-end gap-2">
                <dt class="text-ink-muted">{{ dueHeading }}:</dt>
                <dd class="font-mono text-ink tabular-nums">{{ draft.dueDate }}</dd>
              </div>
              <div v-if="draft.paymentTerms.trim()" class="flex justify-end gap-2">
                <dt class="text-ink-muted">Terms:</dt>
                <dd class="text-ink">{{ draft.paymentTerms }}</dd>
              </div>
              <div v-if="draft.currencyCode.trim()" class="flex justify-end gap-2">
                <dt class="text-ink-muted">Currency:</dt>
                <dd class="font-mono text-ink">{{ draft.currencyCode }}</dd>
              </div>
            </dl>
          </div>
        </div>

        <!-- Bill To -->
        <div
          v-if="
            draft.billTo.name.trim() || draft.billTo.address.trim() || draft.billTo.reference.trim()
          "
          class="space-y-0.5"
        >
          <div class="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            Bill To
          </div>
          <div v-if="draft.billTo.name.trim()" class="text-xs font-semibold text-ink">
            {{ draft.billTo.name }}
          </div>
          <div
            v-if="draft.billTo.address.trim()"
            class="whitespace-pre-line text-xs leading-relaxed text-ink-secondary"
          >
            {{ draft.billTo.address }}
          </div>
          <div v-if="draft.billTo.reference.trim()" class="font-mono text-[11px] text-ink-muted">
            Ref / PO: {{ draft.billTo.reference }}
          </div>
        </div>

        <!-- Line Items Table -->
        <div class="overflow-x-auto">
          <table class="w-full border-collapse text-xs">
            <thead>
              <tr class="border-y border-border bg-surface-subtle text-[11px] text-ink-secondary">
                <th class="px-2 py-1.5 text-left font-medium">Description</th>
                <th class="px-2 py-1.5 text-right font-medium">Qty</th>
                <th class="px-2 py-1.5 text-right font-medium">Unit Price</th>
                <th v-if="draft.taxMode === 'per-line'" class="px-2 py-1.5 text-right font-medium">
                  Tax %
                </th>
                <th class="px-2 py-1.5 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-border">
              <tr v-for="(item, index) in draft.lineItems" :key="item.id">
                <td class="px-2 py-2 align-top text-ink">
                  {{ item.description.trim() || 'Line item' }}
                </td>
                <td
                  class="px-2 py-2 text-right align-top font-mono text-ink-secondary tabular-nums"
                >
                  {{ item.quantity.trim() || '0' }}
                </td>
                <td
                  class="px-2 py-2 text-right align-top font-mono text-ink-secondary tabular-nums"
                >
                  {{ formatCents(totals.lines[index]?.unitPriceCents ?? 0, draft.currencySymbol) }}
                </td>
                <td
                  v-if="draft.taxMode === 'per-line'"
                  class="px-2 py-2 text-right align-top font-mono text-ink-secondary tabular-nums"
                >
                  {{ item.taxRate.trim() || '0' }}%
                </td>
                <td
                  class="px-2 py-2 text-right align-top font-mono font-medium text-ink tabular-nums"
                >
                  {{ formatCents(totals.lines[index]?.lineTotalCents ?? 0, draft.currencySymbol) }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- Summary Totals -->
        <div class="flex justify-end">
          <dl class="w-full max-w-xs space-y-1.5 text-xs">
            <div class="flex items-center justify-between gap-4">
              <dt class="text-ink-secondary">Subtotal</dt>
              <dd class="font-mono text-ink tabular-nums">
                {{ formatCents(totals.subtotalCents, draft.currencySymbol) }}
              </dd>
            </div>

            <div v-if="totals.discountCents > 0" class="flex items-center justify-between gap-4">
              <dt class="text-ink-secondary">
                Discount
                <span v-if="draft.discountType === 'percent' && draft.discountValue.trim()">
                  ({{ draft.discountValue }}%)
                </span>
              </dt>
              <dd class="font-mono text-ink tabular-nums">
                {{ formatCents(-totals.discountCents, draft.currencySymbol) }}
              </dd>
            </div>

            <div v-if="showTaxRow" class="flex items-center justify-between gap-4">
              <dt class="text-ink-secondary">
                {{ draft.taxLabel.trim() || 'Tax' }}
                <span v-if="draft.taxMode === 'global' && draft.globalTaxRate.trim()">
                  ({{ draft.globalTaxRate }}%)
                </span>
              </dt>
              <dd class="font-mono text-ink tabular-nums">
                {{ formatCents(totals.taxCents, draft.currencySymbol) }}
              </dd>
            </div>

            <div class="flex items-center justify-between gap-4 border-t border-border-strong pt-2">
              <dt class="font-semibold text-ink">{{ totalHeading }}</dt>
              <dd class="font-mono text-sm font-semibold text-ink tabular-nums">
                {{ formatCents(totals.totalCents, draft.currencySymbol) }}
              </dd>
            </div>
          </dl>
        </div>
      </div>

      <!-- Footer Blocks -->
      <div
        v-if="draft.paymentDetails.trim() || draft.notes.trim()"
        class="mt-6 space-y-3 border-t border-border pt-4"
      >
        <div v-if="draft.paymentDetails.trim()" class="space-y-0.5">
          <div class="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            Payment Details
          </div>
          <p class="whitespace-pre-line font-mono text-[11px] leading-relaxed text-ink-secondary">
            {{ draft.paymentDetails }}
          </p>
        </div>
        <div v-if="draft.notes.trim()" class="space-y-0.5">
          <div class="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">Notes</div>
          <p class="whitespace-pre-line text-xs leading-relaxed text-ink-secondary">
            {{ draft.notes }}
          </p>
        </div>
      </div>
    </div>
  </section>
</template>
